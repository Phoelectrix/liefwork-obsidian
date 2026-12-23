// Folder names along thick stems, like street names on a map (refinements
// spec 2026-10-28, §5). Where a branch's wood is wide enough on screen, its
// folder name runs inside the wood along the centreline, each glyph turned to
// the stem's direction (the one place text is not horizontal). Copies repeat
// along the stretches between forks; none crosses a fork, and none sits on the
// branch's last stretch, where its files and name are.
//
// `planStemNames` is pure (screen-space polylines in, placements out);
// `drawStemNames` lays the glyphs. The caller (skeleton-canvas) builds the
// stretches only for wide branches on screen.
import { hexToOklch, oklchToHex } from "./oklch.ts";

/** A screen-space run of one branch's centreline between forks (or from the
 *  base flare to the first fork), in canvas CSS px. */
export interface StemStretch {
  branchId: string;
  /** x, y pairs, base-to-tip order. */
  pts: Float64Array;
  /** The wood's on-screen width at each point. */
  widthPx: Float64Array;
  /** The branch's last stretch (last fork to tip), where its files and name
   *  sit: it carries no copy. */
  last?: boolean;
}

export interface StemNamePlacement {
  branchId: string;
  /** Index of the stretch (in the array given to the planner) the copy lies on. */
  stretch: number;
  /** Where the copy begins, in px of arc from the stretch's first point. It
   *  spans [startArc, startArc + text length] whichever way it reads. */
  startArc: number;
  fontPx: number;
  /** The copy runs right to left on screen: its glyphs are laid from the far
   *  end so the name reads left to right, never upside down. */
  reversed: boolean;
}

export interface StemNameOpts {
  /** No copy where its letters would be smaller (`wood.nameMinPx`). */
  minPx: number;
  /** Largest letter size (px). */
  capPx: number;
  /** Letter size as a share of the wood's on-screen width. */
  widthShare: number;
  /** Least spacing between copies (px), start to start. */
  gapPx: number;
  /** Spacing as a multiple of the text length (the larger spacing wins). */
  gapTimes: number;
  /** The view (CSS px, from 0,0): copies wholly off it are not returned. The
   *  others keep the arcs they have without it, so copies never jump. */
  view?: { w: number; h: number };
}

export const STEM_NAME_OPTS = { capPx: 28, widthShare: 0.6, gapPx: 320, gapTimes: 3 } as const;

/** A copy is skipped where the stem turns by more than this across it (rad):
 *  only straight-enough wood carries a name. */
const MAX_TURN = Math.PI / 3;
/** The letters' alpha (spec: about 0.85). */
export const STEM_NAME_ALPHA = 0.85;

/** Cumulative arc length at each point. */
function arcsOf(pts: Float64Array): Float64Array {
  const n = pts.length / 2;
  const out = new Float64Array(n);
  for (let i = 1; i < n; i++) out[i] = out[i - 1]! + Math.hypot(pts[2 * i]! - pts[2 * i - 2]!, pts[2 * i + 1]! - pts[2 * i - 1]!);
  return out;
}

/** The segment holding arc s (index of its first point), clamped. */
function segAt(arcs: Float64Array, s: number): number {
  let lo = 0, hi = arcs.length - 1;
  if (hi < 1) return 0;
  if (s <= 0) return 0;
  if (s >= arcs[hi]!) return hi - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arcs[mid]! <= s) lo = mid; else hi = mid;
  }
  return lo;
}

/** Point on the polyline at arc s (and the width there), linearly interpolated. */
function pointAt(st: StemStretch, arcs: Float64Array, s: number, out: { x: number; y: number; w: number }): void {
  const i = segAt(arcs, s);
  const n = arcs.length;
  if (n < 2) { out.x = st.pts[0] ?? 0; out.y = st.pts[1] ?? 0; out.w = st.widthPx[0] ?? 0; return; }
  const d = arcs[i + 1]! - arcs[i]!;
  const t = d > 0 ? Math.min(1, Math.max(0, (s - arcs[i]!) / d)) : 0;
  out.x = st.pts[2 * i]! + (st.pts[2 * i + 2]! - st.pts[2 * i]!) * t;
  out.y = st.pts[2 * i + 1]! + (st.pts[2 * i + 3]! - st.pts[2 * i + 1]!) * t;
  out.w = st.widthPx[i]! + (st.widthPx[i + 1]! - st.widthPx[i]!) * t;
}

/** The narrowest width over arcs [s0, s1]. */
function minWidthBetween(st: StemStretch, arcs: Float64Array, s0: number, s1: number, tmp: { x: number; y: number; w: number }): number {
  pointAt(st, arcs, s0, tmp);
  let w = tmp.w;
  pointAt(st, arcs, s1, tmp);
  if (tmp.w < w) w = tmp.w;
  for (let i = segAt(arcs, s0) + 1, i1 = segAt(arcs, s1); i <= i1; i++) if (st.widthPx[i]! < w) w = st.widthPx[i]!;
  return w;
}

/** Total turning of the polyline's direction between arcs s0 and s1 (rad). */
function turnBetween(pts: Float64Array, arcs: Float64Array, s0: number, s1: number): number {
  const i0 = segAt(arcs, s0), i1 = segAt(arcs, s1);
  let turn = 0;
  let prev = Math.atan2(pts[2 * i0 + 3]! - pts[2 * i0 + 1]!, pts[2 * i0 + 2]! - pts[2 * i0]!);
  for (let i = i0 + 1; i <= i1; i++) {
    const a = Math.atan2(pts[2 * i + 3]! - pts[2 * i + 1]!, pts[2 * i + 2]! - pts[2 * i]!);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    turn += Math.abs(d);
    prev = a;
  }
  return turn;
}

/** Where the name's copies go. `textWidthAt(fontPx, branchId)` is the name's
 *  length at that size. A stretch flagged `last` is excluded. Per stretch:
 *  the first copy starts one text-length in; copies repeat every
 *  max(gapTimes × text length, gapPx). A copy's letters are (in whole px)
 *  min(capPx, widthShare × the narrowest width it covers), so they stay inside
 *  wood that narrows under them (a child's base flare); the span is taken at
 *  the size the start's width would give, which covers the smaller copy too.
 *  A copy is skipped when its letters are under minPx, when it does not fit
 *  wholly inside the stretch, on a sharp bend, or (given `view`) wholly off
 *  the view. */
export function planStemNames(
  stretches: StemStretch[],
  textWidthAt: (fontPx: number, branchId: string) => number,
  opts: StemNameOpts,
): StemNamePlacement[] {
  const out: StemNamePlacement[] = [];
  const p = { x: 0, y: 0, w: 0 }, q = { x: 0, y: 0, w: 0 }, tmp = { x: 0, y: 0, w: 0 };
  for (let k = 0; k < stretches.length; k++) {
    const st = stretches[k]!;
    if (st.last || st.pts.length < 4) continue;
    const arcs = arcsOf(st.pts);
    const total = arcs[arcs.length - 1]!;
    // Whole px, rounded down: a new fractional size every redraw makes Chrome
    // resolve the font afresh (measured: 40-120 ms for ~60 glyphs a frame).
    const sizeAt = (w: number): number => Math.floor(Math.min(opts.capPx, opts.widthShare * w) + 1e-9);
    let s = textWidthAt(sizeAt(st.widthPx[0]!), st.branchId);
    while (s < total) {
      pointAt(st, arcs, s, p);
      const len0 = textWidthAt(sizeAt(p.w), st.branchId);
      const fontPx = sizeAt(minWidthBetween(st, arcs, s, Math.min(total, s + len0), tmp));
      const len = textWidthAt(fontPx, st.branchId);
      // Every glyph lies within len of the copy's start: a start that far off the view is off it.
      const m = len + fontPx, v = opts.view;
      const seen = !v || (p.x > -m && p.y > -m && p.x < v.w + m && p.y < v.h + m);
      if (seen && fontPx >= opts.minPx && len > 0 && s + len <= total && turnBetween(st.pts, arcs, s, s + len) <= MAX_TURN) {
        pointAt(st, arcs, s + len, q);
        out.push({ branchId: st.branchId, stretch: k, startArc: s, fontPx, reversed: q.x < p.x });
      }
      s += Math.max(opts.gapTimes * len, opts.gapPx);
    }
  }
  return out;
}

export interface StemNameMeasure {
  /** A text's width at px (the label measure cache's face for folder names). */
  width(text: string, px: number): number;
  /** The canvas font string at px. */
  font(px: number): string;
}

/** Draw the placed copies glyph by glyph: each character advances by its
 *  measured width along the polyline, sits at the middle of its advance, and
 *  is turned to the local tangent (kerning is lost). The context's transform
 *  is replaced per glyph (canvas CSS px × `dpr`) and left as it was found.
 *  `alpha(branchId)` multiplies the letters' alpha (the wood's reveal/detail
 *  fade); a copy wholly outside `view` (CSS px) is skipped. */
export function drawStemNames(
  ctx: CanvasRenderingContext2D,
  placements: readonly StemNamePlacement[],
  stretches: readonly StemStretch[],
  name: (branchId: string) => string | undefined,
  color: string,
  measure: StemNameMeasure,
  opts: { dpr: number; alpha?: (branchId: string) => number; view?: { w: number; h: number } },
): void {
  if (placements.length === 0) return;
  const dpr = opts.dpr;
  const arcCache = new Map<number, Float64Array>();
  const p = { x: 0, y: 0, w: 0 }, a0 = { x: 0, y: 0, w: 0 }, a1 = { x: 0, y: 0, w: 0 };
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const xs: number[] = [], ys: number[] = [], rs: number[] = [];
  for (const pl of placements) {
    const text = name(pl.branchId);
    if (!text) continue;
    const alpha = STEM_NAME_ALPHA * (opts.alpha ? opts.alpha(pl.branchId) : 1);
    if (!(alpha > 0)) continue;
    const st = stretches[pl.stretch];
    if (!st) continue;
    let arcs = arcCache.get(pl.stretch);
    if (!arcs) arcCache.set(pl.stretch, (arcs = arcsOf(st.pts)));
    const glyphs = Array.from(text);
    const ws = glyphs.map((g) => measure.width(g, pl.fontPx));
    let len = 0;
    for (const w of ws) len += w;
    if (opts.view) {
      // Every glyph lies within len of the copy's start: a start that far off the view skips the layout.
      pointAt(st, arcs, pl.startArc, p);
      const m = len + pl.fontPx;
      if (p.x < -m || p.y < -m || p.x > opts.view.w + m || p.y > opts.view.h + m) continue;
    }
    xs.length = ys.length = rs.length = 0;
    let adv = 0, inView = !opts.view;
    for (const w of ws) {
      // The glyph's centre arc: forward from startArc, or back from the copy's far end.
      const c = pl.reversed ? pl.startArc + len - adv - w / 2 : pl.startArc + adv + w / 2;
      adv += w;
      pointAt(st, arcs, c, p);
      // The local tangent: the chord across the glyph's own advance.
      const h = Math.max(w / 2, 1);
      pointAt(st, arcs, c - h, a0);
      pointAt(st, arcs, c + h, a1);
      let r = Math.atan2(a1.y - a0.y, a1.x - a0.x);
      if (pl.reversed) r += Math.PI;
      xs.push(p.x); ys.push(p.y); rs.push(r);
      if (!inView) {
        const m = pl.fontPx;
        if (p.x > -m && p.y > -m && p.x < opts.view!.w + m && p.y < opts.view!.h + m) inView = true;
      }
    }
    if (!inView) continue;
    ctx.font = measure.font(pl.fontPx);
    ctx.globalAlpha = alpha;
    for (let g = 0; g < glyphs.length; g++) {
      const c = Math.cos(rs[g]!), s = Math.sin(rs[g]!);
      ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * xs[g]!, dpr * ys[g]!);
      ctx.fillText(glyphs[g]!, 0, 0);
    }
  }
  ctx.restore();
}

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const ch = (i: number): number => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}
const contrast = (a: string, b: string): number => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** The letters' colour: of the palette ground and the wood's core darkened,
 *  whichever stands out more against the innermost band (where the letters
 *  sit). On the dark looks that is the darkened core (Twilight: a deep
 *  violet); on a light ground over darker wood, the ground. */
export function stemNameColor(shades: readonly string[], ground: string): string {
  const core = shades[shades.length - 1];
  if (!core || !/^#[0-9a-f]{6}$/i.test(core)) return ground;
  const c = hexToOklch(core);
  const dark = oklchToHex({ L: Math.max(0, c.L - 0.45), C: c.C, h: c.h });
  if (!/^#[0-9a-f]{6}$/i.test(ground)) return dark;
  return contrast(dark, core) >= contrast(ground, core) ? dark : ground;
}

/** On-screen samples for a stretch from arc `a` to `b` (world units) at
 *  `scale` px per unit; `at(s, out)` gives the screen point and wood width.
 *  About `STEP_PX` of screen arc a sample, at most `COARSE_MAX` uniform
 *  samples; a stretch longer than that is also sampled densely (at most
 *  `DENSE_MAX` more) over the part near the view, so glyphs there turn with
 *  the curve. Arcs are the stretch's own, so the coarse parts move copies by
 *  only the chord-versus-arc error of a gentle curve. */
const STEP_PX = 4, COARSE_MAX = 128, DENSE_MAX = 384, VIEW_MARGIN_PX = 512;
export function sampleStretch(
  a: number, b: number, scale: number,
  at: (s: number, out: { x: number; y: number; w: number }) => void,
  view: { w: number; h: number },
): { pts: Float64Array; widthPx: Float64Array } {
  const o = { x: 0, y: 0, w: 0 };
  const lenPx = (b - a) * scale;
  const n = Math.max(1, Math.min(COARSE_MAX, Math.ceil(lenPx / STEP_PX)));
  const cs = new Float64Array(n + 1), cx = new Float64Array(n + 1), cy = new Float64Array(n + 1), cw = new Float64Array(n + 1);
  let i0 = -1, i1 = -1;
  for (let i = 0; i <= n; i++) {
    const s = i === n ? b : a + ((b - a) * i) / n;
    at(s, o);
    cs[i] = s; cx[i] = o.x; cy[i] = o.y; cw[i] = o.w;
    const m = VIEW_MARGIN_PX + o.w;
    if (o.x > -m && o.y > -m && o.x < view.w + m && o.y < view.h + m) { if (i0 < 0) i0 = i; i1 = i; }
  }
  const coarseStepPx = lenPx / n;
  if (coarseStepPx <= STEP_PX + 1e-9 || i0 < 0) {
    const pts = new Float64Array(2 * (n + 1));
    for (let i = 0; i <= n; i++) { pts[2 * i] = cx[i]!; pts[2 * i + 1] = cy[i]!; }
    return { pts, widthPx: cw };
  }
  // Dense over the coarse segments that touch the view (one segment either side).
  const d0 = Math.max(0, i0 - 1), d1 = Math.min(n, i1 + 1);
  const m = Math.max(1, Math.min(DENSE_MAX, Math.ceil(((cs[d1]! - cs[d0]!) * scale) / STEP_PX)));
  const total = d0 + (m + 1) + (n - d1);
  const pts = new Float64Array(2 * total), widthPx = new Float64Array(total);
  let w = 0;
  for (let i = 0; i < d0; i++, w++) { pts[2 * w] = cx[i]!; pts[2 * w + 1] = cy[i]!; widthPx[w] = cw[i]!; }
  for (let j = 0; j <= m; j++, w++) {
    if (j === 0 || j === m) {
      const i = j === 0 ? d0 : d1;
      pts[2 * w] = cx[i]!; pts[2 * w + 1] = cy[i]!; widthPx[w] = cw[i]!;
    } else {
      at(cs[d0]! + ((cs[d1]! - cs[d0]!) * j) / m, o);
      pts[2 * w] = o.x; pts[2 * w + 1] = o.y; widthPx[w] = o.w;
    }
  }
  for (let i = d1 + 1; i <= n; i++, w++) { pts[2 * w] = cx[i]!; pts[2 * w + 1] = cy[i]!; widthPx[w] = cw[i]!; }
  return { pts, widthPx };
}
