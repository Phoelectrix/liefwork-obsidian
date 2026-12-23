import type {
  Anchor, Block, BlockId, Branch, BranchId, BranchNodeBlock, EngineConfig,
  GrowthBlock, GrowthBlockSubtype, HierarchyId, HierarchyInput, HierarchyNode,
  LiefBlock, MeristemBlock, PerBranchOverride, SortKey, FileSortKey,
} from "../types.ts";
import { runsReservable } from "../lief-run.ts";

export interface StructureOutput {
  anchor: Anchor;
  stemBranchId: BranchId;
  branches: Branch[];
  blocks: Block[];
  effectiveConfig: Map<BranchId, EngineConfig>;
  liefHome: Map<HierarchyId, BranchId>;
  ancestorBranchNodes: Map<BranchId, BlockId[]>;
  ancestorBranches: Map<BranchId, BranchId[]>;
  /** Share taper (`sizing.compressStrength` > 0 only; absent when off): each
   *  branch's short-side scale σ ∈ (0, 1] (see `shareFactor`). Every pass that
   *  derives S from depth multiplies by it. */
  compressScale?: Map<BranchId, number>;
  /** Subtree size W per branch (`subtreeSize`), recorded alongside
   *  `compressScale` — present exactly when it is. */
  subtreeSizes?: Map<BranchId, number>;
  /** A growth film's laid-out step only (HierarchyNode.pin.angle): each pinned branch's place in its parent's
   *  angle sequence in the finished coral. Absent in every other build. */
  anglePins?: Map<BranchId, { index: number; count: number }>;
}

/** The share taper's per-level factor: min(1, (s0 / share)^β) with
 *  share = W / W_P. Exactly 1 when share ≤ s0 (or W_P ≤ 0), so a child at or
 *  under the giant share keeps its parent's σ bit-for-bit. */
export function shareFactor(w: number, wParent: number, beta: number, s0: number): number {
  if (wParent <= 0) return 1;
  const share = w / wParent;
  if (share <= s0) return 1;
  return Math.min(1, Math.pow(s0 / share, beta));
}

let _bid = 0;
let _brid = 0;
const newBlockId = (): BlockId => `blk_${_bid++}`;
const reserveBlockIds = (n: number): void => { _bid += n; };
const newBranchId = (): BranchId => `br_${_brid++}`;
const resetIds = (): void => { _bid = 0; _brid = 0; };

function applyOverride(
  base: EngineConfig, override: PerBranchOverride | undefined,
): EngineConfig {
  if (!override) return base;
  const next: EngineConfig = {
    ...base,
    curve: {
      ...base.curve,
      boughParams: { ...base.curve.boughParams, ...(override.bough ?? {}) },
    },
    sort: { ...base.sort, ...(override.sort ? { default: override.sort } : {}) },
  };
  if (override.curveType) next.curve.curveType = override.curveType;
  if (override.firstBranchAngle !== undefined) {
    next.angles = { ...next.angles, firstBranchAngle: override.firstBranchAngle };
  }
  if (override.foldFactor !== undefined) {
    next.angles = { ...next.angles, foldFactor: override.foldFactor };
  }
  if (override.growthFactor !== undefined) {
    next.sizing = { ...next.sizing, growthFactor: override.growthFactor };
  }
  return next;
}

export function resolveEffectiveConfig(
  baseConfig: EngineConfig, node: HierarchyNode,
): EngineConfig {
  const fromConfig = baseConfig.overrides?.[node.id];
  const fromInline = node._engine;
  if (!fromConfig && !fromInline) return baseConfig;
  const afterConfig = applyOverride(baseConfig, fromConfig);
  return applyOverride(afterConfig, fromInline);
}

const subtreeSizeMemo = new WeakMap<HierarchyNode, number>();

/** Everything beneath a node: files and folders at any depth. A count-only
 *  folder's unlisted files count through `liefCount`, so a count-only and a
 *  full hierarchy give every folder the same size (spec 2026-10-07 §5.3).
 *  Memoised per node object: hierarchies are not mutated once built. */
export function subtreeSize(n: HierarchyNode): number {
  const hit = subtreeSizeMemo.get(n);
  if (hit !== undefined) return hit;
  let s = n.liefCount ?? 0;
  // A frond pseudo-branch is not a folder on disk: it adds no +1 of its own,
  // so fronding a folder never changes its size (spec 2026-10-13 §3.4).
  for (const c of n.children ?? []) s += (c.frond ? 0 : 1) + subtreeSize(c);
  subtreeSizeMemo.set(n, s);
  return s;
}

/** The authored order, base first: entries with an `order` before those without,
 *  by ascending `order` (ties by name); those without by name; then the id, so
 *  the order is total. Size and dates play no part. */
function authoredCompare(x: HierarchyNode, y: HierarchyNode): number {
  const hx = x.order != null, hy = y.order != null;
  if (hx !== hy) return hx ? -1 : 1;
  if (hx && hy) { const d = x.order! - y.order!; if (d !== 0) return d; }
  return x.name.localeCompare(y.name) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}

/** The "name" file order's collator, made once: `localeCompare` with options builds one per comparison. */
const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Order of a folder's files, base first (frond spec §5). When `sort.files` is
 *  set it orders the lief group whatever the folder sort. "created" is the
 *  legacy byKey order (order → createdAt → name); under the desktop's
 *  largest-at-base folder sort that reproduces today's order exactly. */
export function fileComparator(key: FileSortKey, useOrder = false): (a: HierarchyNode, b: HierarchyNode) => number {
  const raw = (x: HierarchyNode, y: HierarchyNode): number => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0);
  // A photo's or video's date taken stands in for its created date.
  const born = (n: HierarchyNode): string => n.takenAt ?? n.createdAt ?? "";
  switch (key) {
    case "authored":
      return authoredCompare;
    case "created":
      return (x, y) => {
        if (useOrder) { const d = (x.order ?? 0) - (y.order ?? 0); if (d !== 0) return d; }
        return born(x).localeCompare(born(y)) || x.name.localeCompare(y.name) || raw(x, y);
      };
    case "modified":
      return (x, y) =>
        (x.modifiedAt ?? born(x)).localeCompare(y.modifiedAt ?? born(y)) || x.name.localeCompare(y.name) || raw(x, y);
    case "name":
      return (x, y) => NAME_ORDER.compare(x.name, y.name) || raw(x, y);
  }
}

export function sortChildren(
  children: HierarchyNode[],
  key: SortKey,
  liefsLast: boolean,
  files?: FileSortKey,
): HierarchyNode[] {
  const arr = [...children];
  // A growth film's laid-out step (HierarchyNode.pin): every sibling keeps the index the finished coral sorts it
  // to, whatever is present, so a sibling arriving or a subtree growing never reorders the others. Only when
  // EVERY sibling is pinned; no other build carries a pin.
  if (arr.length > 0 && arr.every((c) => c.pin !== undefined)) return arr.sort((a, b) => a.pin!.rank - b.pin!.rank);
  // Use the explicit `order` only when EVERY sibling carries it — a proper total
  // order that migrates cleanly: a half-migrated branch keeps its createdAt
  // ordering until all children have `order` (then flips), rather than jumbling.
  // Same orientation as the createdAt compare it replaces, so direction is unchanged.
  // Frond pseudo-branches are virtual and carry no `order`: only real siblings count.
  const real = arr.filter((c) => !c.frond);
  const useOrder = real.length > 0 && real.every((c) => c.order != null);
  // Deterministic tiebreakers so two siblings can NEVER resolve to the same
  // position — even if their `order` (or `createdAt`) collides. This is
  // mechanical: placement never depends on an agent stamping unique orders.
  // Colliding orders fall back to createdAt, then to the filesystem-unique
  // `name` as the guaranteed final disambiguator (no two siblings share a name).
  const byKey = (x: HierarchyNode, y: HierarchyNode): number => {
    if (useOrder) {
      const d = (x.order ?? 0) - (y.order ?? 0);
      if (d !== 0) return d;
    }
    // A photo's date taken stands in for its created date (folders carry none).
    const c = (x.takenAt ?? x.createdAt ?? "").localeCompare(y.takenAt ?? y.createdAt ?? "");
    if (c !== 0) return c;
    return x.name.localeCompare(y.name);
  };
  const isLief = (n: HierarchyNode): boolean => (n.children?.length ?? 0) === 0 && n.isBranch !== true;
  if (typeof key === "function") arr.sort(key);
  else switch (key) {
    case "newest-first":
      arr.sort((a, b) => byKey(a, b));
      break;
    case "oldest-first":
      arr.sort((a, b) => byKey(b, a));
      break;
    case "largest-at-base":
      arr.sort((a, b) => subtreeSize(b) - subtreeSize(a) || byKey(a, b));
      break;
    case "alphabetical":
      arr.sort((a, b) => b.name.localeCompare(a.name));
      break;
    case "authored":
      arr.sort(authoredCompare);
      break;
    case "authored-top-down":
      // Read from the tip down: the notes, then the sub-folders, each in authored
      // order. So, base first: folders before files, each in REVERSE authored order.
      arr.sort((a, b) => Number(isLief(a)) - Number(isLief(b)) || authoredCompare(b, a));
      break;
  }
  // Frond pseudo-branches (spec 2026-10-13 §3.1) are the folder's TIP: after
  // its real sub-folders, before its liefs, in slot order whatever the sort.
  // liefsLast keeps a folder's files one contiguous run (structure-first §4.6).
  const rank = (n: HierarchyNode): number => (n.frond ? 1 : liefsLast && isLief(n) ? 2 : 0);
  if (liefsLast || arr.some((c) => c.frond)) {
    // Stable: equal ranks keep the primary sort; frond nodes order by slot.
    arr.sort((a, b) => rank(a) - rank(b) || (a.frond && b.frond ? a.frond.slot - b.frond.slot : 0));
  }
  if (files && liefsLast) {
    // Re-order the contiguous lief group (rank 2, the tail) by the file key.
    const start = arr.findIndex((n) => rank(n) === 2);
    if (start >= 0) {
      const group = arr.slice(start).sort(fileComparator(files, useOrder));
      arr.splice(start, group.length, ...group);
    }
  }
  // sortPin: "base" — a pinned child (a shown folder-note, §3) always sorts to
  // the branch BASE (index 0 → nearest the stem), ahead of every comparator
  // above INCLUDING liefsLast, regardless of sort direction. Applied as a
  // stable partition (NOT inside the byKey comparator) precisely so an
  // oldest-first branch, which reverses byKey, cannot flip the pin to the tip.
  // Stable → multiple pins keep their relative order.
  arr.sort((a, b) => {
    const aPin = a.sortPin === "base" ? 0 : 1;
    const bPin = b.sortPin === "base" ? 0 : 1;
    return aPin - bPin;
  });
  return arr;
}

export function structurePass(
  input: HierarchyInput, config: EngineConfig,
): StructureOutput {
  resetIds();
  const branches: Branch[] = [];
  const blocks: Block[] = [];
  const effectiveConfig = new Map<BranchId, EngineConfig>();
  const liefHome = new Map<HierarchyId, BranchId>();
  const ancestorBranchNodes = new Map<BranchId, BlockId[]>();
  const ancestorBranches = new Map<BranchId, BranchId[]>();
  // Share taper: off (β absent or 0) leaves both maps absent, so every
  // downstream size keeps its untapered float.
  const beta = config.sizing.compressStrength ?? 0;
  const s0 = config.sizing.compressShare ?? 0.1;
  // A non-positive or non-finite giant share can't define a taper: treat it as
  // OFF (σ stays 1) rather than collapsing every share ratio to 0 / NaN.
  const taperOn = beta > 0 && Number.isFinite(beta) && s0 > 0 && Number.isFinite(s0);
  const compressScale = taperOn ? new Map<BranchId, number>() : undefined;
  const subtreeSizes = taperOn ? new Map<BranchId, number>() : undefined;
  let anglePins: Map<BranchId, { index: number; count: number }> | undefined;

  const pushGB = (
    branchId: BranchId, blockIds: BlockId[],
    subtype: GrowthBlockSubtype, ownerBlockId: BlockId,
    side?: "left" | "right",
  ): GrowthBlock => {
    const id = newBlockId();
    const gb: GrowthBlock = {
      id, branchId, index: blockIds.length,
      shortSide: 0, arcPosition: 0,
      position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
      kind: "growthBlock",
      subtype,
      ownerBlockId,
      ...(side ? { side } : {}),
    };
    blocks.push(gb);
    blockIds.push(id);
    return gb;
  };

  const pushSpacer = (branchId: BranchId, blockIds: BlockId[]): void => {
    const id = newBlockId();
    blocks.push({
      id, branchId, index: blockIds.length,
      shortSide: 0, arcPosition: 0,
      position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
      kind: "spacer", role: "standard",
    });
    blockIds.push(id);
  };

  const buildBranch = (
    ownerNode: HierarchyNode,
    parentBranchId: BranchId | null,
    parentBranchNodeId: BlockId | null,
    depth: number,
    ancestorBranchIds: BranchId[],
    ancestorBranchNodeIds: BlockId[],
    parentConfig: EngineConfig,
    parentSide?: "left" | "right",
  ): BranchId => {
    const eff = resolveEffectiveConfig(parentConfig, ownerNode);

    const branch: Branch = {
      id: newBranchId(),
      parentBranchId,
      parentBranchNodeId,
      depth,
      shortSide: 0,
      departureAngle: 0,
      blockIds: [],
      curve: { type: eff.curve.curveType, arcLength: 0, originAngle: 0 },
      arcLength: 0,
      bounds: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } },
      isArchive: ownerNode.isArchive ?? false,
      ...(ownerNode.frond ? { frond: { level: ownerNode.frond.level } } : {}),
    };
    branches.push(branch);
    effectiveConfig.set(branch.id, eff);
    if (ownerNode.pin?.angle) (anglePins ??= new Map()).set(branch.id, ownerNode.pin.angle);
    if (compressScale && subtreeSizes) {
      // σ(stem) = 1; σ(child) = σ(P) · min(1, (s0 / (W / W_P))^β). Relative to
      // the parent, so it compounds at every level: a nested giant shrinks
      // against its own small siblings. Parents are built before children, so
      // σ(P) and W_P are already recorded. (σ(stem) is 1, not a function of
      // W_root: a uniform scale would be cancelled exactly by fit-to-screen.)
      const w = subtreeSize(ownerNode);
      subtreeSizes.set(branch.id, w);
      compressScale.set(
        branch.id,
        parentBranchId === null ? 1
          // A frond pseudo-branch is meant to be even with its siblings: no
          // share taper inside a frond (spec 2026-10-13 §3.4).
          : ownerNode.frond ? compressScale.get(parentBranchId)!
          : compressScale.get(parentBranchId)! * shareFactor(w, subtreeSizes.get(parentBranchId)!, beta, s0),
      );
    }
    ancestorBranches.set(branch.id, ancestorBranchIds);
    ancestorBranchNodes.set(branch.id, ancestorBranchNodeIds);

    // Non-stem chain: child-axis Growth Block at chain start.
    // Owner is the parent BN (parentBranchNodeId). Side inherited from the parent BN — passed in by the caller, which just
    // created that BN (was a blocks.find per branch: O(branches × blocks)).
    if (parentBranchNodeId !== null) {
      pushGB(branch.id, branch.blockIds, "child-axis", parentBranchNodeId, parentSide);
    }

    const sortedChildren = sortChildren(
      ownerNode.children ?? [],
      eff.sort.default,
      eff.sort.liefsLast ?? false,
      eff.sort.files,
    );

    let sideFlip = false;
    const alt = eff.angles.alternateLiefs;

    for (const child of sortedChildren) {
      // Kind: a node is a branch when it HAS children, or when a producer that
      // knows folder-vs-file (the plugin's vault adapter) explicitly flags it
      // via `isBranch` — so an empty folder renders as a branch (stem + meristem
      // tip), never a lief. Other producers omit the flag and keep the
      // children-only inference. (The root always takes the buildBranch path.)
      const isBranch = (child.children?.length ?? 0) > 0 || child.isBranch === true;
      // Pinned (a growth film's step): the side it has in the finished coral, whichever siblings are present.
      const side: "left" | "right" = child.pin?.side ?? (alt && sideFlip ? "right" : "left");
      sideFlip = !sideFlip; // kept so sideFlip stays correct if anything is ever emitted after the files

      if (isBranch) {
        // BN slot: bwd-tangent-GB(B), B, fwd-tangent-GB(B). No preceding spacer.
        const bnId = newBlockId();
        const bnBlock: BranchNodeBlock = {
          id: bnId, branchId: branch.id, index: -1,
          shortSide: 0, arcPosition: 0,
          position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
          kind: "branchNode", childBranchId: "", side,
        };
        // bwd-tangent first (before BN)
        pushGB(branch.id, branch.blockIds, "bwd-tangent", bnId, side);
        // BN itself
        bnBlock.index = branch.blockIds.length;
        blocks.push(bnBlock);
        branch.blockIds.push(bnId);
        // fwd-tangent (after BN)
        pushGB(branch.id, branch.blockIds, "fwd-tangent", bnId, side);

        const childBranchId = buildBranch(
          child, branch.id, bnId, depth + 1,
          [...ancestorBranchIds, branch.id],
          [...ancestorBranchNodeIds, bnId],
          eff,
          side,
        );
        bnBlock.childBranchId = childBranchId;
      } else {
        // Lief slot: Spacer, Lief.
        pushSpacer(branch.id, branch.blockIds);
        const liefId = newBlockId();
        const lief: LiefBlock = {
          id: liefId, branchId: branch.id, index: branch.blockIds.length,
          shortSide: 0, arcPosition: 0,
          position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
          kind: "lief", hierarchyId: child.id, name: child.name,
          ...(child.summary !== undefined ? { summary: child.summary } : {}),
          ...(child.stencilId !== undefined ? { stencilId: child.stencilId } : {}),
          ...(child.nonMd === true ? { nonMd: true } : {}),
          ...(child.picture !== undefined ? { picture: child.picture } : {}),
          ...(child.fileName !== undefined ? { fileName: child.fileName } : {}),
          ...(child.size !== undefined ? { size: child.size } : {}),
          ...(child.modifiedAt !== undefined ? { modifiedAt: child.modifiedAt } : {}),
          ...(child.takenAt !== undefined ? { takenAt: child.takenAt } : {}),
          side,
        };
        blocks.push(lief);
        branch.blockIds.push(liefId);
        liefHome.set(child.id, branch.id);
      }
    }

    // Structure-first (§4.6): files given only as a count become a lief run.
    // First and last files stay real lief blocks (the growth-block pass needs
    // the run's endpoints as content); the interior is one reserved block that
    // consumes 2·(n−2) ids so every later block id matches the full build.
    const liefCount = ownerNode.liefCount ?? 0;
    if (liefCount > 0) {
      if (!runsReservable(eff)) {
        throw new Error(
          `lief runs (liefCount on ${ownerNode.id}) need curve "straight", sort.liefsLast true and sizing.liefTaper 0 — see canReserveRuns`,
        );
      }
      // Pinned (a growth film's step): the run starts on its first present file's side in the finished coral.
      const runSide = ownerNode.pin?.runSide;
      const flip0 = runSide !== undefined ? (runSide === "right" ? 1 : 0) : sideFlip ? 1 : 0;
      const sideAt = (k: number): "left" | "right" =>
        alt && (flip0 + k) % 2 === 1 ? "right" : "left";
      const emitCountedLief = (k: number): void => {
        pushSpacer(branch.id, branch.blockIds);
        const liefId = newBlockId();
        const hid = `${ownerNode.id}\u0000${k}`; // NUL cannot occur in a path: never collides with a real entry
        const lief: LiefBlock = {
          id: liefId, branchId: branch.id, index: branch.blockIds.length,
          shortSide: 0, arcPosition: 0,
          position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
          kind: "lief", hierarchyId: hid, name: "", side: sideAt(k),
          countOf: ownerNode.id, fileIndex: k,
        };
        blocks.push(lief);
        branch.blockIds.push(liefId);
        liefHome.set(hid, branch.id);
      };
      emitCountedLief(0);
      if (liefCount >= 3) {
        const interior = liefCount - 2;
        const runId = newBlockId();
        reserveBlockIds(2 * interior - 1); // the interior's ids
        blocks.push({
          id: runId, branchId: branch.id, index: branch.blockIds.length,
          shortSide: 0, arcPosition: 0,
          position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
          kind: "spacer", role: "liefRun",
          runCount: interior, runFirstSide: sideAt(1), runAlternate: alt,
        });
        branch.blockIds.push(runId);
      }
      if (liefCount >= 2) emitCountedLief(liefCount - 1);
      if (liefCount % 2 === 1) sideFlip = !sideFlip;
    }

    // Tip: meristem-in-GB, meristem, meristem-out-GB.
    const meristemId = newBlockId();
    const meristem: MeristemBlock = {
      id: meristemId, branchId: branch.id, index: -1,  // index set below
      shortSide: 0, arcPosition: 0,
      position: { x: 0, y: 0 }, tangent: 0, rotation: 0,
      kind: "meristem", hierarchyId: ownerNode.id, name: ownerNode.name,
      ...(ownerNode.summary !== undefined ? { summary: ownerNode.summary } : {}),
      ...(ownerNode.picture !== undefined ? { picture: ownerNode.picture } : {}),
      ...(ownerNode.stencilId !== undefined ? { stencilId: ownerNode.stencilId } : {}),
    };
    pushGB(branch.id, branch.blockIds, "meristem-in", meristemId);
    meristem.index = branch.blockIds.length;
    blocks.push(meristem);
    branch.blockIds.push(meristemId);
    pushGB(branch.id, branch.blockIds, "meristem-out", meristemId);

    return branch.id;
  };

  const stemBranchId = buildBranch(input.root, null, null, 0, [], [], config);

  // rootOrientationAngle is in degrees: 90 = straight up (default), 0 = right,
  // -90 = down, 180 = left. Convert to engine's internal radian convention
  // where +Y is down and -π/2 points up.
  const rootDeg = config.angles.rootOrientationAngle ?? 90;
  const anchor: Anchor = {
    position: { x: 0, y: 0 },
    orientationAngle: -(rootDeg * Math.PI) / 180,
  };

  return {
    anchor, stemBranchId, branches, blocks, effectiveConfig, liefHome,
    ancestorBranchNodes, ancestorBranches,
    ...(compressScale && subtreeSizes ? { compressScale, subtreeSizes } : {}),
    ...(anglePins ? { anglePins } : {}),
  };
}
