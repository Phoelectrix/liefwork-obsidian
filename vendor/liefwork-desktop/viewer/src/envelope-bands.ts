// Envelope content (design 2026-10-24 §8, handover §6): an envelope carries
// what is inside it. Its fill is stained glass, one band per run of same-type
// files in file order base to tip; its edge is a spectrum in the same hues; at
// 70% or more one type it is that hue throughout. Pure: the canvas only asks.
import type { FileType } from "./file-types.ts";

export interface EnvelopeBand { type: FileType; t0: number; t1: number }

/** Bands are capped here; past it the smallest merge into a larger neighbour. */
export const MAX_BANDS = 12;
/** A type holding at least this share of the files is never merged away. */
const KEEP_SHARE = 0.2;

/** `types` (one per file, base to tip) as stained-glass bands over t = 0..1.
 *  File i owns [i/N, (i+1)/N], so a boundary sits halfway between two files'
 *  centres. Consecutive files of one type are one band. Past `maxBands` the
 *  smallest band folds into its larger neighbour (a band that is the last of
 *  a type holding a fifth of the files is spared), then equal neighbours join. */
export function envelopeBands(types: readonly FileType[], maxBands = MAX_BANDS): EnvelopeBand[] {
  const n = types.length;
  if (n === 0) return [];
  let bands: EnvelopeBand[] = [];
  for (let i = 0; i < n; i++) {
    const last = bands[bands.length - 1];
    if (last && last.type === types[i]) last.t1 = (i + 1) / n;
    else bands.push({ type: types[i]!, t0: i / n, t1: (i + 1) / n });
  }
  bands[0]!.t0 = 0;
  bands[bands.length - 1]!.t1 = 1;
  const share = new Map<FileType, number>();
  for (const t of types) share.set(t, (share.get(t) ?? 0) + 1 / n);
  const coalesce = (): void => {
    const out: EnvelopeBand[] = [];
    for (const b of bands) {
      const last = out[out.length - 1];
      if (last && last.type === b.type) last.t1 = b.t1;
      else out.push(b);
    }
    bands = out;
  };
  const cap = Math.max(1, Math.floor(maxBands));
  while (bands.length > cap) {
    const count = new Map<FileType, number>();
    for (const b of bands) count.set(b.type, (count.get(b.type) ?? 0) + 1);
    const spared = (b: EnvelopeBand): boolean => count.get(b.type) === 1 && (share.get(b.type) ?? 0) >= KEEP_SHARE;
    let pick = -1;
    for (let pass = 0; pass < 2 && pick < 0; pass++) {
      let best = Infinity;
      for (let i = 0; i < bands.length; i++) {
        if (pass === 0 && spared(bands[i]!)) continue;
        const w = bands[i]!.t1 - bands[i]!.t0;
        if (w < best) { best = w; pick = i; }
      }
    }
    const b = bands[pick]!;
    const left = bands[pick - 1], right = bands[pick + 1];
    const intoLeft = left !== undefined && (right === undefined || left.t1 - left.t0 >= right.t1 - right.t0);
    if (intoLeft) left!.t1 = b.t1; else right!.t0 = b.t0;
    bands.splice(pick, 1);
    coalesce();
  }
  return bands;
}

/** The type holding at least `threshold` of the files, else null. */
export function dominantType(types: readonly FileType[], threshold = 0.7): FileType | null {
  if (types.length === 0) return null;
  const count = new Map<FileType, number>();
  for (const t of types) count.set(t, (count.get(t) ?? 0) + 1);
  let top: FileType | null = null, best = 0;
  for (const [t, c] of count) if (c > best) { best = c; top = t; }
  return best / types.length + 1e-9 >= threshold ? top : null;
}

/** The spectrum edge's colour stops along the base-to-tip gradient: each band's
 *  centre at t = 0.06 + 0.88 * centre (mock-up 704, 710-715; for a one-file
 *  band that is (i + 0.5) / N). */
export function edgeStops(bands: readonly EnvelopeBand[]): { t: number; type: FileType }[] {
  return bands.map((b) => ({ t: 0.06 + 0.88 * ((b.t0 + b.t1) / 2), type: b.type }));
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** The envelope's weight against its liefs: 1 up to `fromPx` of lief size on
 *  screen, 0 from `gonePx` (mock-up 617's 4 → 8; the settings
 *  leaf.envelopeFadeFromPx / leaf.envelopeGonePx since 19 Nov 2026). */
export function envelopeAlpha(liefPx: number, fromPx = 4, gonePx = 8): number {
  return gonePx <= fromPx ? (liefPx < gonePx ? 1 : 0) : clamp01((gonePx - liefPx) / (gonePx - fromPx));
}
/** Fill alpha: never below the trace (leaf.envelopeTrace) that stays once the liefs take over. */
export function envelopeFillAlpha(ea: number, trace = 0.18): number { return Math.max(ea, trace); }
/** Edge alpha, 0 (not drawn) unless ea > 0.01. */
export function envelopeEdgeAlpha(ea: number): number { return ea > 0.01 ? Math.max(0.25, ea) * 0.95 : 0; }

export interface EnvelopeAxis { x0: number; y0: number; x1: number; y1: number }

/** Fill each band as a stripe across the axis (opaque `hueOf`; the caller sets
 *  the alpha and the clip). The first and last stripes run on past the axis
 *  ends so the whole outline is covered. `reach` is how far a stripe extends
 *  either side of the axis (world units): at least the envelope's half-extent. */
export function paintBands(
  ctx: Pick<CanvasRenderingContext2D, "beginPath" | "moveTo" | "lineTo" | "closePath" | "fill" | "fillStyle">,
  axis: EnvelopeAxis, bands: readonly EnvelopeBand[], hueOf: (t: FileType) => string, reach: number,
): void {
  const dx = axis.x1 - axis.x0, dy = axis.y1 - axis.y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * reach, ny = (dx / len) * reach;
  // Stripes overshoot the axis ends by `reach` too.
  const ox = (dx / len) * reach, oy = (dy / len) * reach;
  bands.forEach((b, i) => {
    const ax = axis.x0 + dx * b.t0 - (i === 0 ? ox : 0), ay = axis.y0 + dy * b.t0 - (i === 0 ? oy : 0);
    const bx = axis.x0 + dx * b.t1 + (i === bands.length - 1 ? ox : 0), by = axis.y0 + dy * b.t1 + (i === bands.length - 1 ? oy : 0);
    ctx.fillStyle = hueOf(b.type);
    ctx.beginPath();
    ctx.moveTo(ax - nx, ay - ny); ctx.lineTo(bx - nx, by - ny); ctx.lineTo(bx + nx, by + ny); ctx.lineTo(ax + nx, ay + ny);
    ctx.closePath();
    ctx.fill();
  });
}
