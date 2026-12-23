// A folder's branch out of a built plant, as its own plant (the "one coral"
// cut-out). Nothing is re-laid out: the branch and its descendants are copied
// and turned rigidly about the branch's own origin so its base points along the
// anchor orientation. Bounds are recomputed by the place pass's rule.
import { fillRun } from "./lief-run.ts";
import { branchOrigin } from "./wood-offset.ts";
import type { Plant as LibraryPlant } from "./types.ts";
import type { Block, BlockId, Branch, BranchId, Bounds, HierarchyId, Plant, SpacerBlock, Vec2 } from "../types.ts";

/** A built plant's lookups for cutting, made once per plant (one O(plant)
 *  pass) so a cut, a folder lookup or a depth count walks only the subtree.
 *  Ordinals are positions in `plant.blocks` / `plant.branches`. */
export interface CutIndex {
  plant: Plant;
  blockById: Map<BlockId, Block>;
  branchById: Map<BranchId, Branch>;
  branchOrdinal: Map<BranchId, number>;
  childrenByBranch: Map<BranchId, BranchId[]>;
  /** Each branch's blocks (by `branchId`), as ascending block ordinals. */
  blocksByBranch: Map<BranchId, number[]>;
  /** A folder's hierarchy id → the branch whose meristem holds it. */
  folderToBranch: Map<HierarchyId, BranchId>;
}

export function makeCutIndex(plant: Plant): CutIndex {
  const blockById = new Map<BlockId, Block>();
  const blocksByBranch = new Map<BranchId, number[]>();
  const folderToBranch = new Map<HierarchyId, BranchId>();
  let stemMeristem: Block | undefined;
  plant.blocks.forEach((b, i) => {
    blockById.set(b.id, b);
    let list = blocksByBranch.get(b.branchId);
    if (!list) blocksByBranch.set(b.branchId, (list = []));
    list.push(i);
    if (b.kind === "meristem") {
      if (!folderToBranch.has(b.hierarchyId)) folderToBranch.set(b.hierarchyId, b.branchId);
      if (!stemMeristem && b.branchId === plant.stemBranchId) stemMeristem = b;
    }
  });
  const branchById = new Map<BranchId, Branch>();
  const branchOrdinal = new Map<BranchId, number>();
  const childrenByBranch = new Map<BranchId, BranchId[]>();
  plant.branches.forEach((br, i) => {
    branchById.set(br.id, br);
    branchOrdinal.set(br.id, i);
    if (br.parentBranchId === null) return;
    let kids = childrenByBranch.get(br.parentBranchId);
    if (!kids) childrenByBranch.set(br.parentBranchId, (kids = []));
    kids.push(br.id);
  });
  // The stem's own meristem names the stem (the base folder's id).
  if (stemMeristem?.kind === "meristem" && branchById.has(plant.stemBranchId)) {
    folderToBranch.set(stemMeristem.hierarchyId, plant.stemBranchId);
  }
  return { plant, blockById, branchById, branchOrdinal, childrenByBranch, blocksByBranch, folderToBranch };
}

/** `index` when it was made for `plant`, else a fresh one. */
const indexFor = (plant: Plant, index?: CutIndex): CutIndex =>
  index && index.plant === plant ? index : makeCutIndex(plant);

/** The branch whose meristem holds `folderId` ("" or the root's id → the stem). */
export function branchOfFolder(plant: Plant, folderId: HierarchyId, index?: CutIndex): BranchId | null {
  if (folderId === "") return plant.stemBranchId;
  return indexFor(plant, index).folderToBranch.get(folderId) ?? null;
}

/** The branch and its descendants, in `plant.branches` order. */
function subtreeBranches(idx: CutIndex, branchId: BranchId): Branch[] {
  if (!idx.branchById.has(branchId)) return [];
  const ids: BranchId[] = [branchId];
  for (let i = 0; i < ids.length; i++) for (const k of idx.childrenByBranch.get(ids[i]!) ?? []) ids.push(k);
  ids.sort((a, b) => idx.branchOrdinal.get(a)! - idx.branchOrdinal.get(b)!);
  return ids.map((id) => idx.branchById.get(id)!);
}

export function cutSubtree(
  plant: Plant,
  branchId: BranchId,
  opts: { maxDepth?: number; orientation?: number; position?: Vec2 } = {},
  index?: CutIndex,
): Plant {
  const idx = indexFor(plant, index);
  const cutSrc = idx.branchById.get(branchId);
  if (!cutSrc) throw new Error(`cutSubtree: no branch ${branchId}`);

  const pivot = branchOrigin(cutSrc, idx.blockById, plant.anchor.position);
  const delta = (opts.orientation ?? plant.anchor.orientationAngle) - cutSrc.curve.originAngle;
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  // Turned about the pivot, then moved so the pivot lands on `position`
  // (default: where it is). A host that re-cuts after a rebuild places every
  // cut at one point, so a change outside the branch never moves it.
  const at = opts.position ?? pivot;
  const turn = (p: Vec2): Vec2 => {
    const dx = p.x - pivot.x;
    const dy = p.y - pivot.y;
    return { x: at.x + dx * cos - dy * sin, y: at.y + dx * sin + dy * cos };
  };

  const baseDepth = cutSrc.depth;
  const kept = subtreeBranches(idx, branchId).filter(
    (b) => opts.maxDepth === undefined || b.depth - baseDepth <= opts.maxDepth,
  );
  const keptIds = new Set(kept.map((b) => b.id));

  // The kept branches' blocks, in `plant.blocks` order.
  const ordinals: number[] = [];
  for (const br of kept) for (const i of idx.blocksByBranch.get(br.id) ?? []) ordinals.push(i);
  ordinals.sort((a, b) => a - b);
  const blocks: Block[] = [];
  for (const i of ordinals) {
    const b = plant.blocks[i]!;
    if (b.kind === "branchNode" && !keptIds.has(b.childBranchId)) continue;
    blocks.push({ ...b, position: turn(b.position), tangent: b.tangent + delta, rotation: b.rotation + delta });
  }
  const keptBlockIds = new Set<BlockId>(blocks.map((b) => b.id));

  const branches: Branch[] = kept.map((b) => {
    const c: Branch = {
      ...b,
      depth: b.depth - baseDepth,
      blockIds: b.blockIds.filter((id) => keptBlockIds.has(id)),
      curve: { ...b.curve, originAngle: b.curve.originAngle + delta },
      bounds: { min: { ...b.bounds.min }, max: { ...b.bounds.max } },
    };
    if (b.localBounds) c.localBounds = { min: { ...b.localBounds.min }, max: { ...b.localBounds.max } };
    if (b.id === branchId) {
      c.parentBranchId = null;
      c.parentBranchNodeId = null;
    }
    return c;
  });

  const anchor = { position: { x: at.x, y: at.y }, orientationAngle: plant.anchor.orientationAngle };
  const keptLiefIds = new Set<HierarchyId>();
  for (const b of blocks) if (b.kind === "lief" || b.kind === "meristem") keptLiefIds.add(b.hierarchyId);

  const out: Plant = {
    ...plant,
    id: `${plant.id}#${branchId}`,
    metadata: { ...plant.metadata, counts: { events: 0, blocks: blocks.length, branches: branches.length } },
    anchor,
    stemBranchId: branchId,
    branches,
    blocks,
    events: plant.events.filter((e) => keptLiefIds.has(e.liefId)),
    // The library build emits no rings (renderer-side data); absent → empty.
    rings: (plant.rings ?? []).filter((r) => keptBlockIds.has(r.blockId)),
    bounds: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } },
  };
  out.metadata.counts.events = out.events.length;
  if (plant.stencils) {
    const used = new Set<string>();
    for (const b of blocks) if ("stencilId" in b && b.stencilId) used.add(b.stencilId);
    const defs: typeof plant.stencils.defs = {};
    for (const id of Object.keys(plant.stencils.defs)) if (used.has(id)) defs[id] = plant.stencils.defs[id]!;
    out.stencils = { ...plant.stencils, defs };
  }

  recomputeBounds(out);
  return out;
}

/** The place pass's bounds rule, on already-placed blocks. */
function recomputeBounds(plant: Plant): void {
  const blockById = new Map(plant.blocks.map((b) => [b.id, b]));
  const runIdx = { branchById: new Map(plant.branches.map((b) => [b.id, b])), blockById };
  const min: Vec2 = { x: Infinity, y: Infinity };
  const max: Vec2 = { x: -Infinity, y: -Infinity };
  const grow = (lo: Vec2, hi: Vec2, p: Vec2, pad: number): void => {
    if (p.x - pad < lo.x) lo.x = p.x - pad;
    if (p.y - pad < lo.y) lo.y = p.y - pad;
    if (p.x + pad > hi.x) hi.x = p.x + pad;
    if (p.y + pad > hi.y) hi.y = p.y + pad;
  };

  for (const br of plant.branches) {
    const origin = branchOrigin(br, blockById, plant.anchor.position);
    const lo: Vec2 = { x: Infinity, y: Infinity };
    const hi: Vec2 = { x: -Infinity, y: -Infinity };
    for (const id of br.blockIds) {
      const blk = blockById.get(id)!;
      if (blk.kind === "spacer" && blk.role === "liefRun") {
        // Wood on: the run's extreme interior files can reach past the end
        // files' boxes; the first and last bound them all (as the place pass).
        // A curved stem (the frond curve) bows its files off the line between
        // the end files: every file and spacer is tracked (as the place pass).
        const woodHalf = blk.runWoodHalf;
        if (br.curve.type !== "straight") {
          for (const fb of fillRun(plant as unknown as LibraryPlant, blk as SpacerBlock, runIdx)) {
            grow(min, max, fb.position, 0);
            grow(lo, hi, fb.position, fb.kind === "lief" && woodHalf !== undefined ? Math.max(fb.shortSide, woodHalf) : fb.shortSide);
          }
        } else if (woodHalf !== undefined) {
          const run = blk as SpacerBlock;
          const lp = plant as unknown as LibraryPlant;
          const n = run.runCount!;
          const ends = [
            ...fillRun(lp, run, runIdx, { k0: 0, k1: 1 }),
            ...fillRun(lp, run, runIdx, { k0: n - 1, k1: n }),
          ];
          for (const fb of ends) {
            if (fb.kind !== "lief") continue;
            grow(min, max, fb.position, 0);
            grow(lo, hi, fb.position, Math.max(fb.shortSide, woodHalf));
          }
        }
        continue;
      }
      grow(min, max, blk.position, 0);
      grow(lo, hi, blk.position, blk.woodHalf === undefined ? blk.shortSide : Math.max(blk.shortSide, blk.woodHalf));
    }
    br.bounds = Number.isFinite(lo.x)
      ? { min: lo, max: hi }
      : { min: { ...origin }, max: { ...origin } };
    br.localBounds = { min: { ...br.bounds.min }, max: { ...br.bounds.max } };
  }

  const childrenOf = new Map<string, Branch[]>();
  for (const b of plant.branches) {
    if (b.parentBranchId === null) continue;
    const arr = childrenOf.get(b.parentBranchId) ?? [];
    arr.push(b);
    childrenOf.set(b.parentBranchId, arr);
  }
  for (const br of [...plant.branches].sort((a, b) => b.depth - a.depth)) {
    for (const k of childrenOf.get(br.id) ?? []) {
      br.bounds.min.x = Math.min(br.bounds.min.x, k.bounds.min.x);
      br.bounds.min.y = Math.min(br.bounds.min.y, k.bounds.min.y);
      br.bounds.max.x = Math.max(br.bounds.max.x, k.bounds.max.x);
      br.bounds.max.y = Math.max(br.bounds.max.y, k.bounds.max.y);
    }
  }

  plant.bounds = (Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } }) as Bounds;
}

/** Relative depths (0-based from the cut branch) at which the cumulative block
 *  count first reaches ×`factor` the previous step's; starts at 0, always ends
 *  with the max depth. With `maxBlocks`, a step in between that would hold
 *  more blocks than that is left out (a caller that shows each step pays for
 *  every block of it: the big ones are skipped, the whole comes last). */
export function depthSteps(plant: Plant, branchId: BranchId, factor: number, index?: CutIndex, maxBlocks = Infinity): number[] {
  const idx = indexFor(plant, index);
  const sub = subtreeBranches(idx, branchId);
  const base = sub[0] ? idx.branchById.get(branchId)!.depth : 0;
  const perDepth: number[] = [];
  for (const b of sub) {
    const d = b.depth - base;
    perDepth[d] = (perDepth[d] ?? 0) + b.blockIds.length;
  }
  const cum: number[] = [];
  let total = 0;
  for (let d = 0; d < perDepth.length; d++) {
    total += perDepth[d] ?? 0;
    cum[d] = total;
  }
  const maxDepth = Math.max(0, cum.length - 1);
  const steps = [0];
  let prev = cum[0] ?? 0;
  for (let d = 1; d <= maxDepth; d++) {
    if (cum[d]! >= prev * factor) {
      steps.push(d);
      prev = cum[d]!;
    }
  }
  if (steps[steps.length - 1] !== maxDepth) steps.push(maxDepth);
  return steps.filter((d, i) => i === 0 || i === steps.length - 1 || cum[d]! <= maxBlocks);
}
