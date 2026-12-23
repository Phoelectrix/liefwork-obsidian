// Primitives
export type PlantId     = string;
export type BranchId    = string;
export type BlockId     = string;
export type HierarchyId = string;
export type EventId     = string;
export type StencilId   = string;

export interface Vec2   { x: number; y: number; }
export interface Bounds { min: Vec2; max: Vec2; }

// Sort
export type SortKey =
  | "newest-first"
  | "oldest-first"
  | "alphabetical"
  /** Size order: the child with the most beneath it (files + folders, any
   *  depth) at index 0 — the base. Ties: date created, then name. Note the
   *  legacy naming: "newest-first" actually puts the OLDEST at the base. */
  | "largest-at-base"
  /** An authored coral: the entries' own `order` rules (ascending, lowest at
   *  the base); entries without one follow, by name. Size and dates are ignored. */
  | "authored"
  /** An authored coral read from the tip down as its Explorer reads from the
   *  top: base first, folders before files, each in REVERSE authored order
   *  (the `authored` compare, reversed). Use with `liefsLast: false`. */
  | "authored-top-down"
  | ((a: HierarchyNode, b: HierarchyNode) => number);

/** How a folder's FILES are ordered, base first (frond spec §5). Folders keep
 *  `sort.default`. When set it orders the files whatever the folder sort.
 *  created: date created (reproduces today's order under the desktop's
 *  largest-at-base); modified: date modified (falls back to created); name:
 *  natural, case-insensitive. */
export type FileSortKey = "created" | "modified" | "name" | "authored";

// Input
export interface HierarchyInput {
  root: HierarchyNode;
}

export interface HierarchyNode {
  id: string;
  name: string;                      // ≤ 200 chars — validated
  createdAt?: string;
  /** ISO last-modified time; the "modified" file sort key (frond spec §5). */
  modifiedAt?: string;
  /** ISO time a photo or video was taken (its EXIF, or the movie header).
   *  Stands in for `createdAt` in the file sorts. */
  takenAt?: string;
  /** Explicit per-branch sort key (a float). When present it overrides
   *  `createdAt` for ordering — the coral's remembered growth-order, immune to
   *  the fs-timestamp re-stamping that `createdAt` rides on. When every real
   *  sibling carries `order`, ascending `order` runs base→tip under
   *  `sort.default: "newest-first"`. Hosts that hand-order a hierarchy rely
   *  on this. */
  order?: number;
  /** Producer-set: force this node to render as a BRANCH (stem + meristem tip)
   *  even with no children — so an empty folder is a branch, not a lief. Set
   *  ONLY by the plugin's vault adapter, the one producer that knows a node is
   *  a directory. Other producers (site, Studio, fixtures) omit it and keep the
   *  children-only inference. Chosen over a `children: []` sentinel so those
   *  inputs can never be silently re-interpreted. */
  isBranch?: boolean;
  /** Producer-set (structure-first layout, §4.6): this folder holds `liefCount`
   *  files that are NOT listed as children. The engine reserves their run
   *  exactly from the count (a "lief run"); positions are filled in on demand
   *  by `fillRun`. Only meaningful on branch nodes. */
  liefCount?: number;
  /** Producer-set: this lief is a NON-markdown file (an image/PDF/etc., not a
   *  note). Set only by the plugin's vault adapter in all-files mode. Carried
   *  onto the LiefBlock so the renderer can tint it (teal) apart from notes. */
  nonMd?: boolean;
  /** Producer-set: file size in bytes (desktop scanner). Carried onto the
   *  LiefBlock for the label readout. */
  size?: number;
  /** Producer-set: pin this node at the branch BASE (nearest the stem),
   *  honoured by `sortChildren` ahead of the order/created comparator and any
   *  liefsLast grouping, in either sort direction. Used for a shown folder-note
   *  (the branch's own page). Cannot ride `order`: the all-siblings-ordered
   *  rule would drop the branch to date sorting, and the note's own dates would
   *  place it mid-branch. */
  sortPin?: "base";
  summary?: string;                  // ≤ 200 chars — validated
  /** Opaque key the renderer hands to its PictureSource for a thumbnail;
   *  carried verbatim onto the block. Validated: 1-2048 chars, no NUL. */
  picture?: string;
  /** The file's real name when `name` is an authored title: the renderer reads
   *  the file's type and extension from it. Absent when `name` is the real name. */
  fileName?: string;
  stencilId?: StencilId;
  children?: HierarchyNode[];
  /** True for an archive branch (the per-branch `_archive` folder). Its entries
   *  render as a spiral; its children are not expanded into the main coral. */
  isArchive?: boolean;
  /** Set ONLY by `frondHierarchy` (src/ingest/frond-hierarchy.ts): this node is
   *  a virtual pseudo-branch of a folder's frond (spec 2026-10-13 §2–3), not a
   *  folder on disk. `level` 1 sits on the folder's own stem; `slot` is its
   *  index among its parent's frond children, base first. */
  frond?: { level: number; slot: number };
  /** Set ONLY by a growth film's laid-out steps (viewer/src/growth-steps.ts): the node's place among its siblings
   *  in the FINISHED coral, so a step built from a subset of the files keeps every node's order and side as the
   *  finished coral has them. Absent (every other build): the engine sorts and alternates as ever, bit for bit. */
  pin?: GrowthPin;
  _engine?: PerBranchOverride;
}

/** A node's pinned place (HierarchyNode.pin). */
export interface GrowthPin {
  /** Its index among its parent's children as the finished coral sorts them (sortChildren). When every sibling
   *  carries a pin, they are ordered by it and by nothing else. */
  rank: number;
  /** The side its block takes on its parent's chain (a folder's branch node; a file's lief) in the finished coral. */
  side?: "left" | "right";
  /** A folder's departure: its index among the siblings its angle is drawn from (the angle pass's sequence: the
   *  real sub-folders, or, with fixed frond angles, the pseudo-branches apart) and how many there are, in the
   *  finished coral. */
  angle?: { index: number; count: number };
  /** A folder's files: the side of the first of its files the build holds (its run's first side); the rest
   *  alternate from it. */
  runSide?: "left" | "right";
}

export interface PerBranchOverride {
  sort?: SortKey;
  curveType?: "bough" | "straight";
  bough?: Partial<BoughParams>;
  /** Override the seed/fixed departure angle for this branch's direct
   *  children (degrees). In phi-sequence mode the value seeds each side's
   *  independent decay; in fixed mode every child takes ±firstBranchAngle. */
  firstBranchAngle?: number;
  /** Scales this branch's direct children's departure angles: 0 = children
   *  fold flat against the parent stem, 1 (default when absent) = natural
   *  fan. Used by the live-sweep unfurl driver to fold/unfold a single
   *  branch's fan in isolation. Optional; treated as 1 when absent. */
  foldFactor?: number;
  /** Scales every non-meristem block's shortSide in this branch's subtree
   *  (lief, spacer, branchNode, growthBlock) — the meristem keeps full size.
   *  0 = arc shrinks to ~meristem-size (a short stub, tip intact), 1
   *  (default when absent) = full size. Cascades to descendant branches.
   *  Used by the live-sweep unfurl driver to grow a single branch's subtree
   *  from a stub. Optional; treated as 1 when absent. */
  growthFactor?: number;
}

// Config
export interface BoughParams {
  undulationAmp: number;
  undulationFreq: number;
  undulationPhase: number;
  entryBow: number;
  bowFalloff: number;
  turnPoint: number;
  turnSharpness: number;
  spiralAngle: number;               // radians
}

export interface SpiralParams {
  /** Total revolutions of the coil. */
  turns: number;
  /** Radius at t=0 (also the centre offset, so the curve starts at local origin). */
  startRadius: number;
  /** Exponential radius decay per unit t (>0 = coils inward). */
  shrink: number;
  /** Coil direction; +1 / -1. Set toward the coral interior by spiralLayoutPass. */
  handedness: 1 | -1;}

export interface EngineConfig {
  sizing: {
    baseSize: number;
    childScale: number;
    phiOrder: number;
    spacerRatio: number;
    liefTaper: number;
  };
  angles: {
    angleMode: "phi-sequence" | "fixed";
    /** Seed angle (degrees) for a sibling group's first branch on each side.
     *  In "phi-sequence" mode, each side runs its own geometric decay seeded
     *  by this value (so a plant is visually symmetrical by construction).
     *  In "fixed" mode, every child branch takes ±firstBranchAngle.
     *  Per-branch overrides replace the value for a single branch's children. */
    firstBranchAngle: number;
    angleDecay: number;
    alternateBranches: boolean;
    alternateLiefs: boolean;
    /** When true (default), each branch departs on the OPPOSITE side from its
     *  parent (the "curl-back" rule). Set false to let every branch turn the
     *  same way. Optional for back-compat; treated as true when absent. Mirrors
     *  the library engine's `angles.curlBack` so shared configs typecheck. */
    curlBack?: boolean;
    /** Spiral-mode handedness mirror — see the library engine's `mirrorCurl`.
     *  Optional; treated as false when absent. */
    mirrorCurl?: boolean;
    /** With `mirrorCurl` on, coil away from the stem (true, default) vs toward.
     *  Optional; treated as true when absent. */
    curlOutward?: boolean;
    /** Suppress alternation for branches whose parent depth is below this
     *  value (root/stem = 0). All such children land on the positive side,
     *  ignoring both alternation and the curl-back flipFirst rule, so the
     *  stem and any forced upper levels render as a one-sided fan.
     *  0 = no suppression (current default). 1 = only stem's children
     *  one-sided. 2 = stem + depth-1's children one-sided. Etc. */
    nonAlternatingDepth: number;
    /** Angle of the root/trunk in degrees. 90 = straight up (default),
     *  0 = right, -90 = down, 180/-180 = left. */
    rootOrientationAngle: number;
  };
  clearance: {
    branchBuffer: number;
    expansionEpsilonRatio: number;
    branchNodeLeadIn: number | "auto";
    leadInMargin: number;
    /** Floor on the number of leading spacers every branch gets before its
     *  first content block. Raises the "auto" lead-in result to at least this
     *  count. Integer, clamped ≥ 1. */
    minBranchLeadInSpacers: number;
    /** Number of spacers inserted immediately before the tip meristem on every
     *  branch. Gives the meristem breathing room on the curve. Integer ≥ 0. */
    meristemLeadInSpacers: number;
    /** Number of spacers appended after the tip meristem. Extends the branch
     *  arcLength past the meristem so curves (especially bough spirals) have
     *  room to unfold beyond the tip. Integer ≥ 0. */
    meristemTrailingSpacers: number;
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
  };
  overrides?: Record<HierarchyId, PerBranchOverride>;
}

// Plant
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
  branches: Branch[];
  blocks: Block[];
  rings: RingSet[];
  bounds: Bounds;
  stencils?: StencilLibrary;
}

/** Origin + orientation for the stem. A future anchor-element (aesthetic) can
 * extend this without breaking the schema. */
export interface Anchor {
  position: Vec2;
  orientationAngle: number;          // radians; default -π/2 for world-up
}

export interface PlantMetadata {
  builtAt: string;
  engineVersion: string;
  configHash: string;
  hierarchyHash: string;
  counts: { events: number; blocks: number; branches: number };
}

export interface GrowthEvent {
  eventId: EventId;
  liefId: HierarchyId;
  createdAt: string;
}

export interface Branch {
  id: BranchId;
  parentBranchId: BranchId | null;
  parentBranchNodeId: BlockId | null;
  depth: number;                     // 0 for root branches
  shortSide: number;                 // S
  departureAngle: number;            // radians
  blockIds: BlockId[];               // chain order, base → meristem
  curve: CurveSpec;
  arcLength: number;
  /** Subtree AABB: this branch's own blocks unioned with all descendants'
   *  bounds. Used for subtree culling and fit-to-branch camera framing. */
  bounds: Bounds;
  /** Local AABB: only this branch's OWN blocks, excluding descendants. Fed to
   *  the meristem-label viewport-fill (attention) math, which wants the local
   *  label extent — not the whole subtree. Optional so older bundles / test
   *  Branch constructions degrade gracefully (consumers fall back to bounds). */
  localBounds?: Bounds;
  /** True when this branch is an archive branch (laid out as a spiral). */
  isArchive?: boolean;
  /** Present when this branch is a frond pseudo-branch (renderer tints it). */
  frond?: { level: number };
  /** Wood half-width at the tip / base of this branch (wood pass; absent when off). */
  tipWoodHalf?: number;
  baseWoodHalf?: number;
}

export interface CurveSpec {
  type: "bough" | "straight" | "spiral" | "gentle";
  arcLength: number;
  originAngle: number;               // radians
  bough?: BoughParams;
  spiral?: SpiralParams;
  /** The frond curve (src/curves/gentle.ts): pseudo-stems only. */
  gentle?: { turn: number };
}

// Blocks
export type Block = LiefBlock | SpacerBlock | BranchNodeBlock | MeristemBlock;

export interface BlockBase {
  id: BlockId;
  branchId: BranchId;
  index: number;
  shortSide: number;
  arcPosition: number;               // arc-length to block center
  position: Vec2;
  tangent: number;                   // radians
  rotation: number;                  // radians
  /** Half the wood width at this block (wood pass; absent when wood is off). */
  woodHalf?: number;
}

export interface BlockTag {
  /** Pseudorandom 0–1 priority. Lower = survives sparsification longer. */
  random: number;
  /** Optional external rank score 0–1. Higher = more important = lower
   *  effective tag (survives later). Populated by importer when source
   *  data carries a rank metric. */
  importance?: number;
}

export interface LiefBlock extends BlockBase {
  kind: "lief";
  hierarchyId: HierarchyId;
  name: string;
  summary?: string;
  /** Opaque key the renderer hands to its PictureSource for a thumbnail;
   *  carried verbatim onto the block. Validated: 1-2048 chars, no NUL. */
  picture?: string;
  /** The real file name when `name` is a title (HierarchyNode.fileName). */
  fileName?: string;
  side: "left" | "right";
  stencilId?: StencilId;
  /** True when the source lief is a non-markdown file (producer-set on the
   *  HierarchyNode). Drives the renderer's file-type label tint. */
  nonMd?: boolean;
  /** File size in bytes, from the source file (label readout). */
  size?: number;
  /** ISO last-modified time of the source file (label readout). */
  modifiedAt?: string;
  /** ISO time a photo or video was taken (label readout: preferred to modifiedAt). */
  takenAt?: string;
  /** Sparsification tag baked at build time (Library engine only). */
  tag?: BlockTag;
  /** Counted endpoint lief of a lief run (structure-first, §4.6): the owning
   *  folder's hierarchy id. Absent on real liefs. */
  countOf?: string;
  /** With `countOf`: the file's index within the folder, 0…liefCount−1.
   *  Endpoints are 0 and liefCount−1; interior files of the folder's run have
   *  file index = `FilledBlock.ordinal + 1`. */
  fileIndex?: number;
}

/** Structural-only anchor for a child branch. Carries no identity — its
 * single role is to hold the departure point and accumulate growth rings from
 * descendant events. Identity of the promoted hierarchy node is on the child
 * branch's tip meristem. */
export interface BranchNodeBlock extends BlockBase {
  kind: "branchNode";
  childBranchId: BranchId;
  side: "left" | "right";
}

export interface SpacerBlock extends BlockBase {
  kind: "spacer";
  role: "standard" | "leadIn" | "liefRun";
  /** For role "liefRun", `position`/`tangent`/`arcPosition` are meaningless for
   *  the run block itself (use `runStart` + fillRun). fillRun's first filled
   *  spacer reuses this block's own id (`blk_<base>`), so renderers must key
   *  filled blocks separately from the run. */
  /** role "liefRun" only (structure-first, §4.6): the run's INTERIOR files —
   *  its first and last files stay real lief blocks. The run reserves
   *  2·runCount consecutive block ids (spacer, lief per file). */
  runCount?: number;
  /** Per-file sizes along the run (set by the size pass). */
  runSpacerSize?: number;
  runLiefSize?: number;
  /** Arc cursor where the interior begins (set by the place pass). */
  runStart?: number;
  /** Side of the first interior lief, and whether sides alternate. */
  runFirstSide?: "left" | "right";
  runAlternate?: boolean;
  /** Wood half-width along the run (wood pass; absent when off). fillRun
   *  offsets the interior liefs by it, as the place pass does real liefs. */
  runWoodHalf?: number;
}

/** The growing tip of every branch, including the stem. Acts as the "folder
 * container" for everything on its branch: carries the identity of the
 * hierarchy node whose children live on this branch. The stem's meristem is
 * the Root Meristem — not a separate kind, just the topmost one. */
export interface MeristemBlock extends BlockBase {
  kind: "meristem";
  hierarchyId: HierarchyId;
  name: string;
  summary?: string;
  /** Opaque key the renderer hands to its PictureSource for a thumbnail;
   *  carried verbatim onto the block. Validated: 1-2048 chars, no NUL. */
  picture?: string;
  stencilId?: StencilId;
  /** Sparsification tag baked at build time (Library engine only). */
  tag?: BlockTag;
}

// Rings
export interface RingSet {
  blockId: BlockId;
  forward: Ring[];
  backward: Ring[];
}

export interface Ring {
  eventId: EventId;
  liefId: HierarchyId;               // which lief's birth caused this ring
  width: number;                     // ≥ epsilon
  index: number;
}

// Stencils (reserved)
export interface StencilLibrary {
  viewBox: string;
  defs: Record<StencilId, StencilDef>;
}

export interface StencilDef {
  id: StencilId;
  viewBox?: string;
  content: string;
}
