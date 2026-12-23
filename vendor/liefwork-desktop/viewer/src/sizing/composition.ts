// Pure sizing composition.
//
// Folders (meristems), founder 3 November 2026: a folder's name is its cap
// (graded by weight between the folder cap min and max) × its prominence:
//
//   prominence = max(depthFalloff ^ order, min(1, weight × sizeWeight))
//
// `order` is its depth counted from the branches that fill the screen
// (cascade-pass.ts screenOrder): the first branches off whatever fills the
// view are order 0, the next ones down about 1, and so on, continuously, so
// zooming into a branch promotes its children as if they grew off the root.
// Big subtrees stay labelled wherever they are nested. It is never below its
// basal size (shortSide × titleSize × basalMag × zoom), which the framing
// floor relies on (legibility.ts). Lit (hovered) folders magnify by
// cursorMagnification up to the top of the folder cap.
//
// File liefs: a run lief is its fit (lief-fit.ts). A lief outside a run keeps
// the older basal + attention lift toward liefOptimalSize with its crowding
// ceiling.
//
// All inputs are simple scalars; no DOM, no state. Trivially unit-testable.

export interface SizingConfig {
  basalMag: number;
  liefOptimalSize: number;
  cursorMagnification: number;
  /** The folder cap's ends (px): weight 0 → min, weight 1 → max. */
  folderCapMinPx: number;
  folderCapPx: number;
  /** A folder's prominence falls by this factor per order down from the
   *  branches that fill the screen. */
  depthFalloff: number;
  /** How much a folder's weight alone makes it prominent (× weight). */
  sizeWeight: number;
  /** Crowding ceiling for lief labels, as a multiple of the block's own basal
   *  (geometric) size. 0 disables it. See the LIFT-RATIO note below. */
  liefMaxLift: number;
}

/** Label sizing basis for a lief/meristem block: the engine-baked `labelSize`
 *  (a world-level sizing mechanism — see src/library/passes/size.ts), falling
 *  back to `shortSide` for plants built by older engines that don't bake it.
 *  TEXT RENDERING ONLY — never use this for geometry (placement, ray
 *  endpoints, arcs), which legitimately stays on `shortSide`. */
export function labelSizeBasis(block: { shortSide: number; labelSize?: number }): number {
  return block.labelSize ?? block.shortSide;
}

export interface TargetInput {
  shortSide: number;
  titleSize: number;
  zoom: number;
  attention: number;     // [0, 1]
  subtreeNorm: number;   // [0, 1]; a folder's weight; ignored for liefs
  kind: "lief" | "meristem";
  isLit: boolean;
  /** A run lief's fit (lief-fit.ts): the largest px that clears its
   *  neighbours by the margin. When given, it IS the lief's size (no basal,
   *  attention lift or crowding ceiling); a lit lief magnifies from it.
   *  Absent (or undefined) for liefs outside runs. */
  fitPx?: number | undefined;
  /** A folder's order counted from the branches that fill the screen
   *  (0 = off them, about 1 per level below). Absent = 0. */
  order?: number | undefined;
  cfg: SizingConfig;
}

export function computeTargetScreenPx(input: TargetInput): number {
  const { shortSide, titleSize, zoom, attention, subtreeNorm, kind, isLit, fitPx, order, cfg } = input;

  // A run lief is as big as its room allows (founder, 3 November 2026).
  if (kind === "lief" && fitPx !== undefined) {
    if (!isLit) return fitPx;
    if (fitPx >= cfg.liefOptimalSize) return fitPx;
    return Math.min(fitPx * cfg.cursorMagnification, cfg.liefOptimalSize);
  }

  // Basal: the fixed world-units size, proportional to zoom.
  const basalScreenPx = shortSide * titleSize * cfg.basalMag * zoom;

  if (kind === "meristem") {
    const target = Math.max(basalScreenPx, folderCapPx(cfg, subtreeNorm) * folderProminence(cfg, subtreeNorm, order ?? 0));
    if (!isLit || target >= cfg.folderCapPx) return target;
    return Math.min(target * cfg.cursorMagnification, cfg.folderCapPx);
  }

  // Liefs outside runs: attention lifts them toward liefOptimalSize, never
  // below basal.
  const optBasal = cfg.liefOptimalSize / Math.max(basalScreenPx, 1e-9);
  const liftFraction = Math.min(1, attention);
  const sizeMultiplier = Math.max(1, 1 + liftFraction * (optBasal - 1));
  let currentTarget = basalScreenPx * sizeMultiplier;

  // Layer 3: CROWDING CEILING (liefs only) — the fix for "liefs on a big branch
  // render huge and overlap while their neighbours on small branches are
  // hidden".
  //
  // Neighbouring liefs are spaced in WORLD units, so their on-screen pitch is
  // `pitch_world × zoom`, while basal is `shortSide × titleSize × basalMag ×
  // zoom`. Zoom appears in both, so the ratio the geometry can accommodate,
  // `pitch / basal`, is CONSTANT — independent of zoom, and (since every block
  // on a branch shares a shortSide) near-constant across the coral. Overlap is
  // therefore exactly "target grew to more than N× basal", and capping that one
  // ratio prevents it at every zoom without shrinking liefs globally.
  //
  // What inflates the ratio is the attention lift: a branch filling the
  // viewport has attention ≈ 1, pinning its liefs at liefOptimalSize no matter
  // how far out you are, while their spacing is still tiny. The cap holds them
  // to their geometric footprint until the zoom has earned the room.
  //
  // NOT applied when lit — cursor-hover must always be able to reveal a label,
  // and the lit branch below has its own ceiling (the optimal size).
  if (!isLit && cfg.liefMaxLift > 0) {
    currentTarget = Math.min(currentTarget, basalScreenPx * cfg.liefMaxLift);
  }

  // Cursor light: magnify toward liefOptimalSize; a no-op once there.
  if (isLit) {
    if (currentTarget >= cfg.liefOptimalSize) return currentTarget;
    return Math.min(currentTarget * cfg.cursorMagnification, cfg.liefOptimalSize);
  }

  return currentTarget;
}

/** A folder's cap (px) for its weight: min at 0, max at 1. */
export function folderCapPx(cfg: Pick<SizingConfig, "folderCapMinPx" | "folderCapPx">, weight: number): number {
  const g = Math.min(1, Math.max(0, weight));
  return cfg.folderCapMinPx + (cfg.folderCapPx - cfg.folderCapMinPx) * g;
}

/** A folder's prominence (0–1): the larger of its order weight
 *  (depthFalloff ^ order) and its size weight (weight × sizeWeight). */
export function folderProminence(cfg: Pick<SizingConfig, "depthFalloff" | "sizeWeight">, weight: number, order: number): number {
  const byOrder = Math.pow(Math.min(1, Math.max(0, cfg.depthFalloff)), Math.max(0, order));
  const bySize = Math.min(1, Math.max(0, weight) * cfg.sizeWeight);
  return Math.max(byOrder, bySize);
}
