import type { FrondConfig } from "./frond.ts";
import type {
  Anchor,
  BlockBase,
  BlockId,
  BoughParams,
  BranchId,
  BranchNodeBlock,
  Bounds,
  CurveSpec,
  GrowthEvent,
  HierarchyId,
  HierarchyInput,
  HierarchyNode,
  LiefBlock as SharedLiefBlock,
  MeristemBlock as SharedMeristemBlock,
  PerBranchOverride,
  PlantId,
  PlantMetadata,
  SpacerBlock,
  SortKey,
  FileSortKey,
  StencilDef,
  StencilId,
  StencilLibrary,
  Vec2,
} from "../types.ts";

// Re-export shared primitives
export type {
  Anchor,
  BlockBase,
  BlockId,
  BoughParams,
  BranchId,
  BranchNodeBlock,
  Bounds,
  CurveSpec,
  GrowthEvent,
  HierarchyId,
  HierarchyInput,
  HierarchyNode,
  PerBranchOverride,
  PlantId,
  PlantMetadata,
  SpacerBlock,
  SortKey,
  FileSortKey,
  StencilDef,
  StencilId,
  StencilLibrary,
  Vec2,
};

// Library Lief/Meristem — shared shape + `labelSize`, the baked text size for
// the block's label (see sizePass). Optional for back-compat with stored
// plants; consumers fall back to `shortSide` when absent.
export interface LiefBlock extends SharedLiefBlock {
  labelSize?: number;
}

export interface MeristemBlock extends SharedMeristemBlock {
  labelSize?: number;
}

// New: GrowthBlock
export type GrowthBlockSubtype =
  | "fwd-tangent"
  | "bwd-tangent"
  | "child-axis"
  | "meristem-in"
  | "meristem-out";

export interface GrowthBlock extends BlockBase {
  kind: "growthBlock";
  subtype: GrowthBlockSubtype;
  /** The BN owning this block (for fwd/bwd/child-axis), or the Meristem
   * (for meristem-in/out). Pointer for downstream consumers; not used by
   * placement. */
  ownerBlockId: BlockId;
  /** Inherited from owner BN; absent for meristem-* subtypes. */
  side?: "left" | "right";
}

export type Block = LiefBlock | SpacerBlock | BranchNodeBlock | MeristemBlock | GrowthBlock;

/** Library Branch — identical shape to original `Branch`; redeclared here
 * because `Branch.blockIds` references our `Block` union, but the field is
 * `BlockId[]` so the type re-export from src/types.ts is structurally fine.
 * Kept as a re-export rather than a fork. */
export type { Branch } from "../types.ts";

// Library Plant — drops `rings` field
export interface Plant {
  schemaVersion: "1.0.0";
  id: PlantId;
  metadata: PlantMetadata;
  config: EngineConfig;
  events: GrowthEvent[];
  /** Anchor point for the stem (base of the plant, where the curve starts). */
  anchor: Anchor;
  /** The stem branch — the most senior branch; its tip meristem is the Root Meristem. */
  stemBranchId: BranchId;
  branches: import("../types.ts").Branch[];
  blocks: Block[];
  bounds: Bounds;
  stencils?: StencilLibrary;
}

// Library EngineConfig — `clearance` section remapped
/** Wood width pass: Leonardo's rule with a per-level fade. */
export interface WoodConfig {
  enabled: boolean;
  /** Tip width as a fraction of the branch's short side S. */
  tipRatio: number;
  /** Leonardo exponent Δ: w_parent^Δ = w_own^Δ + Σ (fade·w_child)^Δ. */
  exponent: number;
  /** Per-level fade f applied to each child term. */
  fade: number;
  /** A child term below minContribution × own tip width is dropped. */
  minContribution: number;
  /** Count twigs, not widths: every folder is one unit twig, so a branch's
   *  width is its own tip width × (twigs it carries)^(1/Δ). Off: child widths
   *  (each scaled by its own short side) add directly. */
  countTwigs?: boolean;
  /** A frond pseudo-branch's share of a twig (founder, 18 November 2026: frond
   *  stems need girth). 0 or absent = fronds add nothing upward (the old rule);
   *  1/φ² ≈ 0.38 = a pseudo-branch weighs about a third of a real folder. */
  frondWeight?: number;
  /** A pseudo-branch's width against a real branch's tip of the same size:
   *  its tip at frondTipShare, growing with what it carries up to
   *  frondMaxShare (< 1, so the thinnest real branch is always thicker than
   *  any pseudo-branch; founder, 18 November 2026). Absent = 1 and 1 (as a real branch). */
  frondTipShare?: number;
  frondMaxShare?: number;
}

export interface EngineConfig {
  sizing: {
    baseSize: number;
    childScale: number;
    phiOrder: number;
    spacerRatio: number;
    liefTaper: number;
    /** Global multiplier on every baked label size. 1 = today's sizes.
     *  Optional for back-compat with stored configs; treated as 1 when absent. */
    textScale?: number;
    /** Shapes the label-size spread across depth: an exponent on the existing
     *  size curve around the `baseSize` pivot. >1 steepens (bigger gap between
     *  shallow and deep labels), <1 flattens toward uniform, 1 = today's curve.
     *  Optional for back-compat with stored configs; treated as 1 when absent. */
    textContrast?: number;
    /** Scales every non-meristem block's shortSide in this branch's subtree
     *  (lief, spacer, branchNode, growthBlock) — the meristem keeps full
     *  size. 0 = arc shrinks to ~meristem-size (a short stub, tip intact),
     *  1 = full size. Cascades to descendants via effectiveConfig
     *  inheritance. Optional for back-compat with stored configs; treated
     *  as 1 when absent — a default-off knob for the live-sweep unfurl
     *  driver. */
    growthFactor?: number;
    /** Share taper strength β (default off). With β > 0, every branch's
     *  short side S — and so every block size, branch length, label size and
     *  growth-block reservation on it — is scaled by σ ∈ (0, 1]:
     *  σ(stem) = 1, σ(child) = σ(parent) · min(1, (s0 / share)^β), where
     *  share = W_child / W_parent (subtree sizes: files + folders beneath,
     *  count-pure) and s0 = `compressShare`. A child holding more than s0 of
     *  its parent shrinks against its small siblings; smaller children keep
     *  their parent's σ exactly; the taper compounds down the tree. It keeps
     *  the growth-block clearance guarantee (reservations are measured on the
     *  σ-scaled geometry) and count-only ≡ full. Absent or 0 = off,
     *  bit-identical. */
    compressStrength?: number;
    /** s0 for `compressStrength`, the "giant share": the fraction of its
     *  parent's subtree a child may hold before it is tapered. Treated as 0.1
     *  when absent; ≤ 0 or non-finite turns the share taper OFF.
     *
     *  Both `compressStrength` and `compressShare` are read from the ROOT
     *  config only — per-branch overrides are ignored. Valid ranges: β ≥ 0
     *  (0 = off), 0 < s0 ≤ 1. */
    compressShare?: number;
  };
  angles: {
    angleMode: "phi-sequence" | "fixed";
    firstBranchAngle: number;
    /** Scales this branch's direct children's departure angles: 0 = children
     *  fold flat against the parent stem, 1 = natural fan. Applies at every
     *  depth (root or inner parent) via per-branch overrides. Optional for
     *  back-compat with stored configs; treated as 1 when absent — a
     *  default-off knob for the live-sweep unfurl driver. */
    foldFactor?: number;
    angleDecay: number;
    /** Floor (degrees) under every departure angle — sibling decay AND the
     *  depth seed (|parent| × decay) stop here instead of collapsing toward
     *  0°. Lets a fan decay without flattening onto its parent. Optional for
     *  back-compat with stored configs; treated as 0 (no floor) when absent. */
    minBranchAngle?: number;
    alternateBranches: boolean;
    alternateLiefs: boolean;
    /** When true (default), each branch departs on the OPPOSITE side from its
     *  parent — the "curl-back" rule — giving a balanced fan. Set false to let
     *  every branch turn the same way, so a single-branch chain coils into a
     *  logarithmic spiral (e.g. the logo). Optional for back-compat with stored
     *  configs; treated as true when absent. */
    curlBack?: boolean;
    /** Suppress alternation for branches whose parent depth is below this
     *  value (root/stem = 0). All such children land on the positive side,
     *  ignoring both alternation and the curl-back flipFirst rule, so the
     *  stem and any forced upper levels render as a one-sided fan.
     *  0 = no suppression (current default). 1 = only stem's children
     *  one-sided. 2 = stem + depth-1's children one-sided. Etc. */
    nonAlternatingDepth: number;
    /** Angle of the root/trunk in degrees. 90 = straight up (default,
     *  conventional), 0 = pointing right, -90 = straight down, 180/-180 =
     *  pointing left. Independent of firstBranchAngle (which controls how
     *  children fan from any branch). Used to tilt the entire plant. */
    rootOrientationAngle: number;
    /** Only meaningful in spiral mode (`curlBack: false`). When true, the
     *  spiral handedness is mirrored by the side of the stem each bough sits
     *  on — left-side lineages coil opposite to right-side lineages, giving a
     *  bilaterally symmetric tree. When false (default), spiral handedness is
     *  global (every lineage coils the same way — legacy behaviour). No effect
     *  when curlBack is true (curl-back fans already mirror by parent side).
     *  Optional for back-compat with stored configs; treated as false absent. */
    mirrorCurl?: boolean;
    /** With `mirrorCurl` on, selects whether a mirrored pair coils AWAY from
     *  the stem (true, default) or TOWARD it (false). No effect unless
     *  mirrorCurl is on. Optional for back-compat; treated as true when absent. */
    curlOutward?: boolean;
  };
  clearance: {
    branchBuffer: number;
    expansionEpsilonRatio: number;
    childAxisGrowthBlockFactor: number;
    meristemInFactor: number;
    meristemOutFactor: number;
  };
  curve: {
    curveType: "bough" | "straight";
    boughParams: BoughParams;
  };
  sort: {
    default: SortKey;
    /** When true, after the primary sort, stable-secondary-sort so children
     *  with no children of their own (liefs) come last in each branch's
     *  block order — placing them just behind the tip meristem, with all
     *  branch-node children (sub-meristems) ahead of them toward the base.
     *  Default false (legacy: liefs interleave with branch nodes in primary
     *  sort order). */
    liefsLast: boolean;
    /** File order inside each folder (frond spec §5). Absent = today's order
     *  (bit-identical). Applied to the lief group only, when liefsLast. */
    files?: FileSortKey;
  };
  /** The frond (spec 2026-10-13). Absent or `enabled: false` = off, every
   *  build bit-identical to before. Read from the ROOT config only. */
  frond?: FrondConfig;
  /** The wood (spec 2026-10-26). Absent or `enabled: false` = off, every
   *  build bit-identical to before. Read from the ROOT config only. */
  wood?: WoodConfig;
  overrides?: Record<HierarchyId, PerBranchOverride>;
}
