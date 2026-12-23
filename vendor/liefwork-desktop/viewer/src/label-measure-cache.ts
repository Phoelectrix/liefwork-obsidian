// THE text-width source for labels (spec 2026-10-24 §9: one width source for
// leaf geometry, collision and hit). Widths are measured once per (face, text)
// at a reference size and scaled linearly, so a label costs no measureText in
// steady state, a width is the same function of px everywhere (screen or world
// px — the envelope measures in world units), and a leaf at px k is exactly k
// times its leaf at px 1 in its text-driven parts (the light's pre-reject
// relies on that; no hinting margin is needed).
import { labelFont, labelFontSpec, type FontSpec } from "./fonts.ts";
import type { LabelMeasure, MeasureLine } from "./leaf.ts";
import type { StylingConfig } from "./styling.ts";

export type { MeasureLine } from "./leaf.ts";

/** The size widths are measured at, then scaled (px). */
export const MEASURE_REF_PX = 100;
/** Glyph advance (em) assumed when the context gives no metrics. */
export const NO_METRICS_CHAR_EM = 0.6;

/** A width is added up from letters and pairs only for text in simple
 *  ranges: Latin through Extended-B, and the general punctuation of dashes,
 *  quotes, bullets and the ellipsis (a long dash is common in file names).
 *  No combining marks, no scripts that reshape in context, no emoji, and not
 *  Greek (the system face spaces Greek capitals by context: up to 6 px out at
 *  the reference size); anything else is shaped whole. Shaping every name costs seconds on a big folder
 *  (about 130k names in a home folder); the sum agrees with it to 0.002 at
 *  the reference size on every label face (checked on real names, 15 Nov 2026). */
const sumsSimply = (c: number): boolean =>
  c >= 0x20 && (c <= 0x24f || (c >= 0x2010 && c <= 0x2027));
/** The first sums of a face are all checked, then one in every so many. */
const SUM_CHECK_FIRST = 64;
const SUM_CHECK_EVERY = 128;
/** Reference px a sum may differ from the shaped width before the face stops summing. */
const SUM_TOLERANCE = 0.05;

export interface LabelMeasurer extends LabelMeasure {
  /** The measure for one face (family, weight, italic). Stable per face until clear(). */
  face(spec: FontSpec): MeasureLine;
  /** Forget every width (a face has loaded) — the next call re-measures.
   *  Per-face measures are re-created, so memos keyed on them lapse too. */
  clear(): void;
  size(): number;
}

/** The skeleton's measure, on a context of its own: a never-attached canvas
 *  from the same document. Measuring sets `ctx.font` to the 100 px reference,
 *  so on the drawing context it would clobber the font the drawer just set.
 *  A document that cannot make a canvas falls back to the drawing context. */
export function createSkeletonMeasure(
  doc: Document,
  drawCtx: Pick<CanvasRenderingContext2D, "font" | "measureText">,
  styling: () => Pick<StylingConfig, "look" | "labelWeight">,
): LabelMeasurer {
  let own: Pick<CanvasRenderingContext2D, "font" | "measureText"> | null = null;
  try { own = doc.createElement("canvas").getContext("2d"); } catch { own = null; }
  return createLabelMeasure(own ?? drawCtx, styling);
}

/** The family-keyed label measure: `m(lp)` is the measure for that label's
 *  face in the current look (read fresh from `styling()` on every call, so a
 *  live weight or look change never returns a stale width). */
export function createLabelMeasure(
  ctx: Pick<CanvasRenderingContext2D, "font" | "measureText">,
  styling: () => Pick<StylingConfig, "look" | "labelWeight">,
  maxEntries = 400_000,
): LabelMeasurer {
  // One width table per face, keyed by the text itself (no key string built per call).
  let faces = new Map<string, MeasureLine>();
  let tables: Map<string, number>[] = [];
  let total = 0;
  // Interned specs (fonts.ts) map straight to their measure: no font string per call.
  let bySpec = new WeakMap<FontSpec, MeasureLine>();
  const face = (spec: FontSpec): MeasureLine => {
    const hit = bySpec.get(spec);
    if (hit) return hit;
    const font = labelFont(spec.weight, MEASURE_REF_PX, spec.italic, spec.family);
    let m = faces.get(font);
    if (!m) {
      const widths = new Map<string, number>();
      tables.push(widths);
      /** The context's own answer, or the character-count estimate when it
       *  gives no metrics (a headless stub: no width, or 0 for visible text),
       *  so geometry stays defined. */
      const shaped = (text: string): number => {
        ctx.font = font;
        const w = (ctx.measureText(text) as TextMetrics | undefined)?.width;
        if (w === undefined || !Number.isFinite(w) || w < 0 || (w === 0 && text.trim().length > 0)) return text.length * NO_METRICS_CHAR_EM * MEASURE_REF_PX;
        return w;
      };
      // The quick sum (see sumsSimply): each letter's advance and each
      // neighbouring pair's adjustment are shaped once, then a name is added up.
      // Plain ASCII (nearly every letter of a file name) sits in flat tables,
      // NaN = not yet shaped; the rest in maps. Two lookups per letter, and a
      // home folder's names hold millions of letters.
      const asciiAdvance = new Float64Array(128).fill(NaN);
      const asciiPair = new Float64Array(128 * 128).fill(NaN);
      const advance = new Map<number, number>();
      const pair = new Map<number, number>();
      /** Undecided until first asked: a context without real metrics never sums. */
      let summing: boolean | undefined;
      let summed = 0;
      const canSum = (): boolean => {
        ctx.font = font;
        const probe = (ctx.measureText("Mi") as TextMetrics | undefined)?.width;
        return probe !== undefined && Number.isFinite(probe) && probe > 0;
      };
      /** NaN: the text holds a character outside the simple range. */
      const sum = (text: string): number => {
        let w = 0;
        let prev = -1;
        let prevAdv = 0;
        for (let i = 0; i < text.length; i++) {
          const c = text.charCodeAt(i);
          let a: number | undefined;
          if (c < 128) {
            if (c < 0x20) return NaN;
            a = asciiAdvance[c]!;
            if (a !== a) asciiAdvance[c] = a = shaped(text[i]!);
          } else {
            if (!sumsSimply(c)) return NaN;
            a = advance.get(c);
            if (a === undefined) { a = shaped(text[i]!); advance.set(c, a); }
          }
          w += a;
          if (prev >= 0) {
            let k: number | undefined;
            if (c < 128 && prev < 128) {
              const key = prev * 128 + c;
              k = asciiPair[key]!;
              if (k !== k) asciiPair[key] = k = shaped(text[i - 1]! + text[i]!) - prevAdv - a;
            } else {
              const key = prev * 65536 + c;
              k = pair.get(key);
              if (k === undefined) { k = shaped(text[i - 1]! + text[i]!) - prevAdv - a; pair.set(key, k); }
            }
            w += k;
          }
          prev = c;
          prevAdv = a;
        }
        return w;
      };
      m = (text: string, px: number): number => {
        let w = widths.get(text);
        if (w === undefined) {
          if (total >= maxEntries) { for (const t of tables) t.clear(); total = 0; }
          w = (summing ??= canSum()) ? sum(text) : NaN;
          if (Number.isNaN(w)) w = shaped(text);
          else if (summed++ < SUM_CHECK_FIRST || summed % SUM_CHECK_EVERY === 0) {
            // Checked against the context's own answer: a face whose shaping
            // is not a plain sum goes back to being shaped name by name.
            const exact = shaped(text);
            if (Math.abs(exact - w) > SUM_TOLERANCE) { summing = false; total -= widths.size; widths.clear(); }
            w = exact;
          }
          widths.set(text, w);
          total++;
        }
        return (w * px) / MEASURE_REF_PX;
      };
      faces.set(font, m);
    }
    bySpec.set(spec, m);
    return m;
  };
  const fn = ((lp) => face(labelFontSpec(lp, styling()))) as LabelMeasurer;
  fn.face = face;
  fn.clear = () => { faces = new Map(); tables = []; total = 0; bySpec = new WeakMap(); };
  fn.size = () => total;
  return fn;
}
