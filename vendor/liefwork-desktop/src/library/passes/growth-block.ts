import type {
  Block, BlockId, BranchId, EngineConfig, GrowthEvent, GrowthBlock, HierarchyInput,
  HierarchyNode, SpacerBlock,
} from "../types.ts";
import type { StructureOutput } from "./structure.ts";
import { extent } from "../../math/projection.ts";
import { advance, isLiefRun, runSideAt } from "../lief-run.ts";
import { liefOffset } from "../wood-offset.ts";

export interface GrowthBlockOutput extends StructureOutput {
  events: GrowthEvent[];
}

function deriveEventLog(input: HierarchyInput): GrowthEvent[] {
  const events: GrowthEvent[] = [];
  let counter = 0;
  const walk = (node: HierarchyNode): void => {
    const hasChildren = (node.children?.length ?? 0) > 0;
    if (!hasChildren) {
      events.push({
        eventId: `ev_${counter++}`,
        liefId: node.id,
        createdAt: node.createdAt ?? new Date(0 + counter).toISOString(),
      });
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(input.root);
  events.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return events;
}

export function growthBlockPass(
  s: StructureOutput,
  config: EngineConfig,
  input?: HierarchyInput,
  explicitEvents?: GrowthEvent[],
): GrowthBlockOutput {
  const events =
    explicitEvents ?? (input ? deriveEventLog(input) : []);
  const buffer = config.clearance.branchBuffer;
  const epsRatio = config.clearance.expansionEpsilonRatio;

  const blockById = new Map<BlockId, Block>(s.blocks.map((b) => [b.id, b]));
  const branchById = new Map(s.branches.map((b) => [b.id, b]));

  const shortSideForDepth = (depth: number): number => {
    const { baseSize, childScale, phiOrder } = config.sizing;
    return baseSize * Math.pow(childScale, depth * phiOrder);
  };

  // For each block, compute its center arc on its home chain.
  // INITIALLY computed with all GBs at 0; UPDATED per-chain as BNs are
  // processed bottom-up. By the time an outer BN's demand is computed,
  // the arcs for all chains in its subtree reflect deeper BNs' GB
  // inflations — descendants project at their true post-inflation
  // positions, eliminating the staleness bug that under-reserved
  // outer-BN GBs by 3-5× under extreme angle settings.
  const arcOnHomeChain = new Map<BlockId, number>();
  // Wood on: each lief run's cursor just before its last file, recorded by
  // advance() on every walk that sets arcOnHomeChain (so the two never disagree);
  // the last stand-in's arc then costs O(1) per sync (invariant 6).
  const woodOn = config.wood?.enabled === true;
  const runBeforeLast = woodOn ? new Map<BlockId, number>() : undefined;
  for (const br of s.branches) {
    let cursor = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (!blk) continue;
      arcOnHomeChain.set(blockId, cursor + blk.shortSide / 2);
      cursor = advance(cursor, blk, runBeforeLast);
    }
  }

  // For each BN, its center arc on its parent chain (for intermediate
  // chain segments in the multi-segment walk). Initially computed with all
  // GBs at 0; updated per-chain alongside arcOnHomeChain as BNs are processed.
  const arcOfBnOnParentChain = new Map<BlockId, number>();
  for (const br of s.branches) {
    let cursor = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (!blk) continue;
      if (blk.kind === "branchNode") {
        arcOfBnOnParentChain.set(blk.id, cursor + blk.shortSide / 2);
      }
      cursor = advance(cursor, blk);
    }
  }

  // Pre-build BN id → {fwdGB, bwdGB} index so the main loop can hoist
  // O(allBlocks) lookup to O(1).
  const fwdGBByBn = new Map<BlockId, GrowthBlock>();
  const bwdGBByBn = new Map<BlockId, GrowthBlock>();
  for (const blk of s.blocks) {
    if (blk.kind !== "growthBlock") continue;
    if (blk.subtype === "fwd-tangent") fwdGBByBn.set(blk.ownerBlockId, blk);
    else if (blk.subtype === "bwd-tangent") bwdGBByBn.set(blk.ownerBlockId, blk);
  }

  // Recompute arcOnHomeChain and arcOfBnOnParentChain for every block on a
  // given chain. Called after a BN's GBs are set so that subsequent (shallower)
  // BNs see the inflated positions when computing their own demand.
  const recomputeChainArcs = (chainId: BranchId): void => {
    const br = branchById.get(chainId);
    if (!br) return;
    let cursor = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (!blk) continue;
      arcOnHomeChain.set(blockId, cursor + blk.shortSide / 2);
      if (blk.kind === "branchNode") {
        arcOfBnOnParentChain.set(blk.id, cursor + blk.shortSide / 2);
      }
      cursor = advance(cursor, blk, runBeforeLast);
    }
  };

  // Sort BranchNode blocks by depth descending — deepest first. When an outer
  // BN runs, every inner BN's GBs are already set and the arc maps reflect their
  // inflations, so the outer BN's demand calculation captures the true
  // cumulative reach of its subtree.
  const bnsByDepthDesc = s.blocks
    .filter((b): b is typeof b & { kind: "branchNode" } => b.kind === "branchNode")
    .map((bn) => {
      const parentBranch = branchById.get(bn.branchId);
      return { bn, depth: parentBranch?.depth ?? 0 };
    })
    .sort((a, b) => b.depth - a.depth)
    .map((x) => x.bn);

  // ── Index-based, allocation-free main loop (no chain re-walks) ──────────────────
  // For each BN, compute fwd/bwd demand from its subtree.
  //
  // BIT-EXACTNESS INVARIANTS (the fast path below silently depends on these;
  // break one and the golden fingerprints drift):
  //  1. A BN's backward GB sits at blockIds index (bn.index - 1).
  //  2. targetBN.index equals the BN's position in its parent chain's blockIds.
  //  3. BNs on one chain are processed in ascending index order (stable sort by
  //     depth + DFS push order), so each chain's prefix cursor only moves forward.
  //  4. A child branch's depth equals its parent's depth + 1, so every chain a
  //     level's BNs read (children at depth+1) was recomputed by the flush at the
  //     previous level change — the deferred per-level flush is therefore valid.
  //  5. Summation order: the dx/dy/alpha sums run top-down (child chain first,
  //     home chain last) exactly as multiSegmentLocalFrame did, and the arc
  //     prefix is summed left-to-right as recomputeChainArcs does.
  //  6. A lief run is never content; its endpoint files are. Arc sums go through
  //     advance() (one spacer, one lief at a time) so a count-only build adds the
  //     same floats in the same order as the full build. Wood on: interior liefs
  //     alternate sides, so their offsets can out-reach the endpoints; the run's
  //     FIRST and LAST interior liefs then stand in as content (each side's files
  //     are monotone in arc, so files 0, 1, n−2, n−1 bound every file's demand),
  //     their arcs summed exactly as fillRun does.
  const nBr = s.branches.length;
  const brIdx = new Map<string, number>();
  s.branches.forEach((b, i) => brIdx.set(b.id, i));
  const parentIdx = new Int32Array(nBr).fill(-1);
  const dep = new Float64Array(nBr);
  for (let i = 0; i < nBr; i++) {
    const b = s.branches[i]!;
    dep[i] = b.departureAngle;
    if (b.parentBranchId !== null) parentIdx[i] = brIdx.get(b.parentBranchId)!;
  }
  // parentBnArc[i] = arcOfBnOnParentChain(branch i's parent BN) — kept in sync below.
  const parentBnArc = new Float64Array(nBr);
  const syncParentBnArc = (i: number): void => {
    const pb = s.branches[i]!.parentBranchNodeId;
    parentBnArc[i] = pb ? (arcOfBnOnParentChain.get(pb) ?? 0) : 0;
  };
  for (let i = 0; i < nBr; i++) syncParentBnArc(i);
  // Preorder of branches + contiguous content-block ranges per subtree.
  const content: Block[] = [];
  const contentHome: number[] = [];
  // Wood on: 1 / 2 = this entry is its lief run's first / last interior lief
  // (invariant 6); 0 = an ordinary content block. Always 0 with wood off.
  const contentRunEnd: number[] = [];
  const subStart = new Int32Array(nBr), subEnd = new Int32Array(nBr), ownEnd = new Int32Array(nBr);
  const kidsIdx: number[][] = Array.from({ length: nBr }, () => []);
  for (let i = 0; i < nBr; i++) if (parentIdx[i]! >= 0) kidsIdx[parentIdx[i]!]!.push(i);
  const stemIdx = brIdx.get(s.stemBranchId)!;
  // iterative DFS (post-order end marks)
  const st: Array<[number, number]> = [[stemIdx, 0]];
  while (st.length) {
    const top = st[st.length - 1]!;
    const [bi, k] = top;
    if (k === 0) {
      subStart[bi] = content.length;
      for (const id of s.branches[bi]!.blockIds) {
        const blk = blockById.get(id);
        if (!blk || blk.kind === "growthBlock") continue;
        if (!isLiefRun(blk)) { content.push(blk); contentHome.push(bi); contentRunEnd.push(0); }
        else if (woodOn && (blk as SpacerBlock).runWoodHalf !== undefined) {
          content.push(blk); contentHome.push(bi); contentRunEnd.push(1);
          if ((blk as SpacerBlock).runCount! > 1) { content.push(blk); contentHome.push(bi); contentRunEnd.push(2); }
        }
      }
      ownEnd[bi] = content.length;
    }
    if (k < kidsIdx[bi]!.length) { top[1] = k + 1; st.push([kidsIdx[bi]![k]!, 0]); }
    else { subEnd[bi] = content.length; st.pop(); }
  }
  const pathBuf = new Int32Array(nBr + 1);
  const contentArc = new Float64Array(content.length);
  // A run's first / last interior lief arc, summed as fillRun does: from the
  // run's cursor (its arcOnHomeChain, shortSide 0) — or, for the last file, the
  // cursor advance() recorded after the first runCount − 1 spacer+lief pairs —
  // then the file's spacer and half its lief.
  const runEndArc = (run: SpacerBlock, end: number): number => {
    const sp = run.runSpacerSize!, l = run.runLiefSize!;
    let cur = (end === 2 ? runBeforeLast!.get(run.id) : arcOnHomeChain.get(run.id)) ?? 0;
    cur += sp;
    return cur + l / 2;
  };
  const syncContentArc = (bi: number): void => {
    for (let c = subStart[bi]!; c < ownEnd[bi]!; c++) {
      const re = contentRunEnd[c]!;
      contentArc[c] = re !== 0 ? runEndArc(content[c] as SpacerBlock, re) : arcOnHomeChain.get(content[c]!.id) ?? 0;
    }
  };
  for (let i = 0; i < nBr; i++) syncContentArc(i);
  // Wood (woodblocks spec, "Room for the wood"): each content block's local
  // wood half-width. Fixed before this pass (the wood pass reads only sizes and
  // structure). Off: every expression below takes its old, exact branch.
  const contentWoodHalf = new Float64Array(content.length);
  if (woodOn) for (let c = 0; c < content.length; c++) contentWoodHalf[c] = content[c]!.woodHalf ?? 0;
  // Wood on: each branch sits on its parent's wood surface (branchOrigin), its
  // parent branch node's half-width out, square to the parent, on its side.
  // Signed by the side it leaves toward (sign of sin departureAngle; 0 = none).
  const seatHalf = new Float64Array(nBr);
  if (woodOn) for (let i = 0; i < nBr; i++) {
    const pb = s.branches[i]!.parentBranchNodeId;
    seatHalf[i] = pb ? (blockById.get(pb)?.woodHalf ?? 0) * Math.sign(Math.sin(dep[i]!)) : 0;
  }
  // NOTE: max() is order-independent, so iterating in preorder is exact.

  // Per-chain incremental prefix cursor (blocks < pos are final on that chain).
  const curPos = new Int32Array(nBr), curSum = new Float64Array(nBr);
  const levelDirty = new Set<number>();
  let curLevel = -1;
  const flushLevel = (): void => {
    for (const ci of levelDirty) {
      recomputeChainArcs(s.branches[ci]!.id);
      for (const k of kidsIdx[ci]!) syncParentBnArc(k);
      syncContentArc(ci);
    }
    levelDirty.clear();
  };

  // A frond's lead-in: each real branch's first pseudo-branch fork (by index).
  const leadIn = config.frond?.enabled ? (config.frond.leadIn ?? 0) : 0;
  const frondLeadBn = new Set<BlockId>();
  if (leadIn > 0) {
    for (const br of s.branches) {
      if (br.frond) continue;
      for (const id of br.blockIds) {
        const k = blockById.get(id);
        if (k?.kind === "branchNode" && branchById.get(k.childBranchId)?.frond) { frondLeadBn.add(k.id); break; }
      }
    }
  }

  for (const targetBN of bnsByDepthDesc) {
    const childBranchId = targetBN.childBranchId;
    if (!childBranchId) continue;
    const childBranch = branchById.get(childBranchId);
    if (!childBranch) continue;
    const parentBranchOfBN = branchById.get(targetBN.branchId)!;
    if (parentBranchOfBN.depth !== curLevel) { flushLevel(); curLevel = parentBranchOfBN.depth; }
    const pIdx = brIdx.get(targetBN.branchId)!;
    const cIdx = brIdx.get(childBranchId)!;
    // Share taper (sizing.compressStrength): ε rides the parent chain's
    // σ-scaled S, like every other size on it. Absent when off: untapered float.
    const epsilon = s.compressScale
      ? epsRatio * (shortSideForDepth(parentBranchOfBN.depth) * s.compressScale.get(parentBranchOfBN.id)!)
      : epsRatio * shortSideForDepth(parentBranchOfBN.depth);

    // JUNCTION-LINE clearance (13 July 2026, Contact × root-stem): the
    // obstacle at this parent chain's ORIGIN is the grandparent chain it
    // departed from, running obliquely through the origin at angle -theta
    // in this frame. The plain (bwdHalf - dx) term below only guards a
    // line PERPENDICULAR to the parent chain; a descendant reaching |dy|
    // toward the grandparent's continuation needs backward room
    // ~ |dy|·cot(theta) MORE — a term that grows with the subtree's
    // length, which is exactly the growth the old demand under-tracked
    // (it responded at the tangent slope only, so growing branches crept
    // across far ancestors). NOTE this is NOT the proven-dead raw-|dy|
    // magnitude of 2026-04-26: |dy| enters only against this BN's own
    // junction line, scaled by cot(theta), and self-gates to zero for
    // descendants on the safe side — far ancestors still see footprints.
    // Near-parallel departures (|sin| ≤ 0.1) skip it: a tangent
    // translation cannot clear a near-parallel line (the demand would
    // diverge); footprint terms still apply there.
    const junctionTheta = parentBranchOfBN.departureAngle;
    const junctionSin = Math.abs(Math.sin(junctionTheta));
    const junctionActive = parentBranchOfBN.parentBranchId !== null && junctionSin > 0.1;
    const junctionCos = Math.cos(junctionTheta) * Math.sign(Math.sin(junctionTheta));

    // Arc already guaranteed before this BN on its parent chain (earlier
    // siblings' spans; final by now — deeper BNs and same-chain earlier
    // siblings are already processed, and later siblings' blocks sit after
    // this BN). The junction obstacle is fixed at the chain ORIGIN, so this
    // prefix already provides that much clearance — subtract it from the
    // junction demand or successive siblings stack the full origin
    // requirement each (the 13 July vault-scale +33% over-reservation).
    //
    // Incremental prefix: advance this chain's cursor to (bwd GB index) j-1.
    const ids = parentBranchOfBN.blockIds;
    const j = targetBN.index;
    let pos = curPos[pIdx]!, sum = curSum[pIdx]!;
    if (pos > j - 1) throw new Error("growth-block: prefix cursor moved backwards — ordering invariant broken");
    while (pos < j - 1) { sum = advance(sum, blockById.get(ids[pos]!)!); pos++; }
    curPos[pIdx] = pos; curSum[pIdx] = sum;
    const bwdNow = blockById.get(ids[j - 1]!)!.shortSide; // 0 until set below
    // Must equal recomputeChainArcs' arc for this BN bit-for-bit: its left-to-right
    // cursor adds each earlier block's shortSide, then this BN's half-width, so
    // the grouping (sum + bwdNow) + half is load-bearing — do not reassociate.
    const bnArc = (sum + bwdNow) + targetBN.shortSide / 2;
    const junctionPrefix = Math.max(0, bnArc - targetBN.shortSide / 2);

    let fwdDemand = 0;
    let bwdDemand = 0;
    for (let ci = subStart[cIdx]!; ci < subEnd[cIdx]!; ci++) {
      const b = content[ci]!;
      // CONTENT blocks only (the flat `content` array excludes growth blocks).
      // Growth blocks are empty reservations: every
      // content block already sits at post-GB arcs (a GB's span is baked
      // into the positions of everything after it), so counting the GB
      // itself — its center position AND its often-huge footprint
      // (extent of a multi-thousand-unit shortSide) — double-counts
      // emptiness. Bottom-up processing then compounds it per generation:
      // each ancestor reserves room for its descendants' reservations
      // ("internal detail leaking to the root" — the 13 July vault coral
      // carried a ~4× phantom expansion from exactly this, with zero
      // crossings to justify it). Chains end in a content meristem, so
      // drawn tips stay covered; only the small trailing meristem-out GB
      // is uncounted, absorbed by footprint margins.
      //
      // Path from targetBN's child chain down to b's home chain: pathBuf holds
      // [home ... child]; for each non-home chain arc = arc of the NEXT chain's
      // parent BN on it (parentBnArc), for the home chain arc = b's
      // arcOnHomeChain (contentArc). Each chain's departureAngle is relative to
      // its parent chain's tangent; the BN's local x-axis aligns with the PARENT
      // chain tangent, so the child chain's angle is the first segment's.
      let L = 0;
      let cur = contentHome[ci]!;
      while (cur !== cIdx) { pathBuf[L++] = cur; cur = parentIdx[cur]!; }
      pathBuf[L++] = cIdx; // pathBuf reversed: [home ... child]
      let cumulativeAngle = 0, dx = 0, dy = 0;
      // Wood on: dx, dy before the home chain's own arc term, and that term's
      // direction (the junction term below, kept monotone in the arc).
      let dx0 = 0, dy0 = 0, homeCos = 0, homeSin = 0, prevCos = 1, prevSin = 0;
      for (let k = L - 1; k >= 0; k--) {
        const bi = pathBuf[k]!;
        const arc = k === 0 ? contentArc[ci]! : parentBnArc[pathBuf[k - 1]!]!;
        if (woodOn) {
          // The chain starts on its parent's surface (seatOffset, in this frame):
          // the parent's direction turned a quarter toward the child's side.
          const h = seatHalf[bi]!;
          if (h !== 0) { dx -= h * prevSin; dy += h * prevCos; }
        }
        cumulativeAngle += dep[bi]!;
        const cc = Math.cos(cumulativeAngle), sc = Math.sin(cumulativeAngle);
        if (k === 0) { dx0 = dx; dy0 = dy; homeCos = cc; homeSin = sc; }
        dx += arc * cc;
        dy += arc * sc;
        prevCos = cc; prevSin = sc;
      }
      let alpha = 0;
      for (let k = L - 1; k >= 0; k--) alpha += dep[pathBuf[k]!]!;
      // A lief sits off its centreline by its wood (the place pass's offset,
      // here in this BN's frame, where the home chain's tangent is alpha).
      // A run stand-in (invariant 6) is a lief of the run's lief size.
      const re = contentRunEnd[ci]!;
      const run = re !== 0 ? (b as SpacerBlock) : undefined;
      const bS = run ? run.runLiefSize! : b.shortSide;
      const h = contentWoodHalf[ci]!;
      if (woodOn && (run || b.kind === "lief")) {
        const side = run ? runSideAt(run, re === 1 ? 0 : run.runCount! - 1) : (b as { side: "left" | "right" }).side;
        const o = liefOffset(alpha, side, h);
        dx += o.x;
        dy += o.y;
        dx0 += o.x;
        dy0 += o.y;
      }
      // FORWARD demand only needs the descendant's TANGENT half-footprint: it
      // claims room ahead of this BN for the next sibling on the parent chain,
      // a purely along-chain concern. (Original spread = extent(S,α)/2.)
      // Wood on: the block's footprint is at least its wood's — S along its
      // own tangent by 2h across it — so thick limbs push the GBs out.
      const tangentHalf = woodOn
        ? Math.max(extent(bS, alpha), bS * Math.abs(Math.cos(alpha)) + 2 * h * Math.abs(Math.sin(alpha))) / 2
        : extent(bS, alpha) / 2;
      // BACKWARD demand also reserves the descendant's PERPENDICULAR half-extent
      // (`extent(S, α+90°)/2`). The backward ring TRANSLATES this BN's subtree
      // along the parent chain (place-pass cursor-split); reserving the
      // perpendicular footprint here is what shifts a deeply-nested branch off a
      // FAR ancestor's chain it would otherwise fold back across (favicons ×
      // Marketing — the in-between grandparent finally has a term to grow on).
      //
      // Two deliberate choices keep this tight:
      //  • FOOTPRINT (size), not POSITION (`dy`): the 2026-04-26 attempt added
      //    |dy| and over-stretched 5–186× because a deep lief's perpendicular
      //    *position* is huge at far ancestors. Its *footprint* shrinks with
      //    depth, so far ancestors barely move (they see the lief as tiny).
      //  • BACKWARD only: adding it forward too just pushed the next sibling out
      //    (over-spacing) without aiding clearance. Real corals: every fold-back
      //    crossing clears at ~1.2–1.3× stretch (vs ~1.5× when applied both ways).
      const perp = alpha + Math.PI / 2;
      const bwdHalf = woodOn
        ? tangentHalf + Math.max(extent(bS, perp), bS * Math.abs(Math.cos(perp)) + 2 * h * Math.abs(Math.sin(perp))) / 2
        : tangentHalf + extent(bS, alpha + Math.PI / 2) / 2;
      const fwdContribution = Math.max(0, dx + tangentHalf);
      let bwdContribution = Math.max(0, bwdHalf - dx);
      // Keep b on the near side of the junction line: in this frame the
      // constraint is (arc + dx)·|sinθ| + dy·cosθ·sgn(sinθ) ≥ bwdHalf,
      // and the bwd GB width w guarantees arc ≥ w, so demand
      // w ≥ (bwdHalf − dy·cosθ·sgn)/|sinθ| − dx is sufficient (anything
      // else on the chain before the GB only adds clearance).
      // NEAR SPAN only (≤ 3 chain segments): the straight-chain (dx,dy)
      // estimate degrades into wild conservatism across many generations
      // (the 2026-04-26 raw-|dy| lesson in another guise); every observed
      // fold-back class — Contact × root, favicons × Marketing, all five
      // 13-July project-coral crossings — clears within 3 segments of its
      // clearing BN. Farther spans stay covered by the footprint terms
      // above. (Content-only is enforced for ALL terms by the content-only
      // block array.)
      if (junctionActive && L <= 3) {
        // Wood on: the same quantity, grouped as (constant) − arc·K so it is
        // monotone in the content's arc, exactly, in floats: a lief run's
        // stand-ins (invariant 6) then bound its interior files bit-for-bit.
        const junctionNeed = woodOn
          ? (bwdHalf - dy0 * junctionCos) / junctionSin - dx0 - junctionPrefix
            - contentArc[ci]! * ((homeSin * junctionCos) / junctionSin + homeCos)
          : (bwdHalf - dy * junctionCos) / junctionSin - dx - junctionPrefix;
        if (junctionNeed > bwdContribution) bwdContribution = junctionNeed;
      }
      if (fwdContribution > fwdDemand) fwdDemand = fwdContribution;
      if (bwdContribution > bwdDemand) bwdDemand = bwdContribution;
    }

    // A pseudo-branch fork takes the frond's own buffer (frond.buffer).
    const buf = childBranch.frond && config.frond?.enabled ? (config.frond.buffer ?? buffer) : buffer;
    const fwdWidth = Math.max(epsilon, fwdDemand * buf);
    let bwdWidth = Math.max(epsilon, bwdDemand * buf);
    if (frondLeadBn.has(targetBN.id)) {
      // The lead-in: leadIn × the frond's base pseudo-branch length (the
      // longest in the pyramid, so it grows with the frond); its own GBs are
      // final by now (deeper BNs first).
      let arc = 0;
      for (const id of childBranch.blockIds) { const k = blockById.get(id); if (k) arc = advance(arc, k); }
      bwdWidth += leadIn * arc;
    }
    // Set this BN's fwd-tangent and bwd-tangent Growth Blocks via index lookup.
    const fwdGB = fwdGBByBn.get(targetBN.id);
    const bwdGB = bwdGBByBn.get(targetBN.id);
    if (fwdGB) fwdGB.shortSide = fwdWidth;
    if (bwdGB) bwdGB.shortSide = bwdWidth;
    // After GBs are set, the parent chain's arcs must be recomputed so shallower
    // BNs see the inflated positions — deferred to the per-level flush (the
    // prefix cursor covers same-chain reads in the meantime).
    levelDirty.add(pIdx);
  }
  flushLevel();

  // arcLength becomes stale after fwd/bwd shortSides change. Recompute.
  for (const br of s.branches) {
    let arc = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (blk) arc = advance(arc, blk);
    }
    br.arcLength = arc;
    if (br.curve) br.curve.arcLength = arc;
  }

  return { ...s, events };
}
