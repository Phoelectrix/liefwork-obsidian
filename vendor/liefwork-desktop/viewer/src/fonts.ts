// Label typefaces (spec 2026-10-24 §6.2, Appendix A "Fonts"): the mock-up's
// two stacks, with the bundled D-DIN face (viewer/assets/fonts, OFL) first in
// `din`; THE font string every canvas label goes through; the weight a label
// takes in a look; and the load gate the canvas waits on before its first
// themed draw.
import type { StylingConfig } from "./styling.ts";

/** The bundled face's CSS family (declared in viewer/assets/fonts/d-din.css). */
export const DIN_FAMILY = "D-DIN";

export const FONT_STACKS: { system: string; din: string } = {
  system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
  din: `"${DIN_FAMILY}", "DIN Alternate", "DIN Condensed", -apple-system, system-ui, sans-serif`,
};

export type FontFamily = keyof typeof FONT_STACKS;

/** THE font string for canvas labels: the draw pass, the measure cache, the
 *  light and its sprites all go through here, so a width is never measured in
 *  one face and drawn in another. */
export function labelFont(weight: string, px: number, italic = false, family: FontFamily = "system"): string {
  return `${italic ? "italic " : ""}${weight} ${px}px ${FONT_STACKS[family]}`;
}

export interface FontSpec { readonly weight: string; readonly italic: boolean; readonly family: FontFamily }

/** Interned specs per look (and label weight): the same object for the same
 *  face, so the painter and the measure cache can key on it without strings. */
const specMemo = new WeakMap<object, { weight: string; specs: (FontSpec | undefined)[] }>();

/** The face a label takes in a look (Appendix A): a file in the palette's
 *  label weight (400), 700 with DIN; a folder 600, 700 with DIN. A frond's
 *  label is italic. Interned: equal faces are the same object. */
export function labelFontSpec(
  lp: { kind?: "lief" | "meristem" | undefined; frond?: boolean | undefined },
  styling: Pick<StylingConfig, "look" | "labelWeight">,
): FontSpec {
  let e = specMemo.get(styling.look);
  if (!e || e.weight !== styling.labelWeight) { e = { weight: styling.labelWeight, specs: [] }; specMemo.set(styling.look, e); }
  const din = styling.look.typeface === "din", meristem = lp.kind === "meristem", italic = lp.frond === true;
  const i = (din ? 4 : 0) + (meristem ? 2 : 0) + (italic ? 1 : 0);
  return e.specs[i] ??= { weight: din ? "700" : meristem ? "600" : styling.labelWeight, italic, family: din ? "din" : "system" };
}

const fontMemo = new WeakMap<FontSpec, Map<number, string>>();
/** labelFont for an interned spec, memoised per size. */
export function labelFontOf(spec: FontSpec, px: number): string {
  let m = fontMemo.get(spec);
  if (!m) { m = new Map(); fontMemo.set(spec, m); }
  let f = m.get(px);
  if (f === undefined) {
    if (m.size > 512) m.clear();
    f = labelFont(spec.weight, px, spec.italic, spec.family);
    m.set(px, f);
  }
  return f;
}

/** The CSS font shorthand `document.fonts` loads the bundled face with. */
const DIN_PROBE = `700 16px "${DIN_FAMILY}"`;

/** True when the look's faces can be drawn now: the system stack always; DIN
 *  once the bundled face has loaded (or when the document has no font API,
 *  as in tests, where there is nothing to wait for). */
export function fontsReady(doc: Document, look: StylingConfig["look"]): boolean {
  if (look.typeface !== "din") return true;
  const fonts = (doc as { fonts?: FontFaceSet }).fonts;
  if (!fonts || typeof fonts.check !== "function") return true;
  try { return fonts.check(DIN_PROBE); } catch { return true; }
}

/** Resolves once the look's faces are ready to draw. A failed load resolves
 *  too: the stack falls back to the next family, and the caller re-measures. */
export async function ensureFonts(doc: Document, look: StylingConfig["look"]): Promise<void> {
  if (fontsReady(doc, look)) return;
  const fonts = (doc as { fonts?: FontFaceSet }).fonts;
  try { await fonts?.load(DIN_PROBE); } catch { /* fall back to the next family */ }
}
