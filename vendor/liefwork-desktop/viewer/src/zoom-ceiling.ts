// The manual zoom ceiling (founder, 19 November 2026): a reader may always
// zoom in until the SMALLEST file of the coral fills the window. The earlier
// rule alone (twice the framing ceiling, which is set by the coral's LARGEST
// titles) stopped a big folder long before a photo deep in it was large.
import type { Plant, SpacerBlock } from "../../src/types.ts";
import { labelSizeBasis } from "./sizing/composition.ts";

/** How far past "the smallest file fills the window" the ceiling sits: a
 *  picture may grow several times beyond the view, to show its detail
 *  (founder, 19 November 2026). (A run lief on a diagonal branch is 0.71 of
 *  its spacing, and a frond's runs share the least of their fits.) */
export const SMALLEST_FILLS_MARGIN = 8;

/** The sanity bound on any manual zoom (screen px per world unit). */
export const HARD_MAX_ZOOM = 1e6;

/** What the ceiling needs of a plant, in world units (zoom-free). */
export interface SmallestFile {
  /** The least same-side spacing of any run's files (Infinity: no runs). */
  pitch: number;
  /** The least label basis of any file lief block (Infinity: no files). */
  basis: number;
}

export function smallestFile(plant: Plant): SmallestFile {
  let pitch = Infinity, basis = Infinity;
  for (const b of plant.blocks) {
    if (b.kind === "lief") {
      const s = labelSizeBasis(b);
      if (s > 0) basis = Math.min(basis, s);
    } else if (b.kind === "spacer" && b.role === "liefRun") {
      const run = b as SpacerBlock;
      const p = ((run.runSpacerSize ?? 0) + (run.runLiefSize ?? 0)) * (run.runAlternate ? 2 : 1);
      if (p > 0) pitch = Math.min(pitch, p);
    }
  }
  return { pitch, basis };
}

/** The manual ceiling: the larger of `legacy` (the rule before this one) and
 *  the zoom at which the smallest file is `SMALLEST_FILLS_MARGIN` × the
 *  window's shorter side. A run file is about its spacing wide; a file outside
 *  runs is `pictureEm` × its basal size (`basisToPx` px per world unit of
 *  basis at zoom 1). Never above HARD_MAX_ZOOM; junk inputs fall back to
 *  `legacy`. */
export function userZoomCeiling(legacy: number, small: SmallestFile, viewShort: number, pictureEm: number, basisToPx: number): number {
  let cap = legacy;
  if (viewShort > 0) {
    const target = SMALLEST_FILLS_MARGIN * viewShort;
    if (Number.isFinite(small.pitch) && small.pitch > 0) cap = Math.max(cap, target / small.pitch);
    const perZoom = small.basis * basisToPx * pictureEm;
    if (Number.isFinite(perZoom) && perZoom > 0) cap = Math.max(cap, target / perZoom);
  }
  return Math.min(cap, HARD_MAX_ZOOM);
}
