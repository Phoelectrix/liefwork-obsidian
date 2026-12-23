import { labelSizeBasis } from "./composition.ts";

export interface LegibilityInput {
  block: { kind: "lief" | "meristem"; shortSide: number; labelSize?: number };
  titleSize: number;
  basalMag: number;
  /** Lief label-size inverse — MUST mirror the cascade's default (φ). */
  liefShortSideInverse: number;
  /** The leaf ladder's text floor (styling.leaf.textFloorPx): below it a label
   *  is its silhouette, no longer text. */
  textFloorPx: number;
}

/** The smallest camera scale at which `block` still renders as TEXT rather than
 *  a silhouette — the floor a frame must not zoom out past, or it loses what it framed.
 *
 *  Sound because every cascade term is monotone upward from the basal size:
 *
 *      targetPx >= labelBasis × titleSize × basalMag × scale
 *
 *  so requiring the right-hand side to clear `textFloorPx` is CONSERVATIVE — the
 *  attention lift can only make the text larger than this guarantees, never
 *  smaller. (See legibility-floor.test.ts, which asserts that inequality against
 *  computeTargetScreenPx directly.)
 *
 *  Returns 0 (no constraint) rather than Infinity on degenerate input: a missing
 *  floor leaves today's behaviour, an infinite one would wedge the camera. */
export function minScaleForText(input: LegibilityInput): number {
  return scaleForTextPx(input, input.textFloorPx);
}

/** The camera scale at which `block`'s basal text is `px` tall: the inverse of
 *  the basal size relation. 0 on degenerate input, as `minScaleForText`. */
export function scaleForTextPx(input: Omit<LegibilityInput, "textFloorPx">, px: number): number {
  const { block, titleSize, basalMag, liefShortSideInverse } = input;
  if (!(titleSize > 0) || !(basalMag > 0)) return 0;
  const basis =
    labelSizeBasis(block) * (block.kind === "lief" ? liefShortSideInverse : 1);
  if (!(basis > 0)) return 0;
  if (!(px > 0)) return 0;
  return px / (basis * titleSize * basalMag);
}
