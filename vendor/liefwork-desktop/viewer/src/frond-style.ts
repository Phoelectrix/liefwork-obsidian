// Frond colours (spec 2026-10-13 §6.1): pure, so the canvas only asks.
import { parseHexColor, type StylingConfig } from "./styling.ts";

/** Same channels the canvas always used (parseHexColor), so real branches render identically. */
export function stemRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexColor(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function stemColorsFor(
  isFrond: boolean, styling: Pick<StylingConfig, "stem" | "frond" | "v2Stem">,
): { base: string; tip: string } {
  const hex = isFrond ? styling.frond.stem : styling.stem.color;
  return { base: stemRgba(hex, 1), tip: stemRgba(hex, styling.v2Stem.tipOpacity) };
}

export function envelopeColorFor(isFrond: boolean, styling: Pick<StylingConfig, "frond">, fallback: string): string {
  return isFrond ? styling.frond.leaf : fallback;
}
