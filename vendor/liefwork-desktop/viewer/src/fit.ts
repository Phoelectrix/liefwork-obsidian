import type { Bounds } from "../../src/types.ts";

export type Viewport = { width: number; height: number };
export type Insets = { top?: number; right?: number; bottom?: number; left?: number };
export type FitTransform = { scale: number; tx: number; ty: number };

// Pure fit math. Given bounds (plant space), a viewport (px), optional UI-chrome
// insets (px, sides that shouldn't count as usable area), and symmetric padding
// (fraction of the *available* area), returns the transform that centres the
// bounds inside the unobstructed region.
//
// `maxScale` caps the fit's zoom-in: near-zero bounds (a brand-new one-lief
// branch) otherwise fit at 20–30×, past the host's framing ceiling
// (mount-plant FRAME_CEILING_*_PX), ballooning stems and rays. The capped transform keeps the bounds
// CENTRED — only the scale is held down.
export function computeFitTransform(
  bounds: Bounds,
  viewport: Viewport,
  insets: Insets = {},
  padding = 0.12,
  maxScale = Infinity,
  minScale = 0,
): FitTransform {
  const top = insets.top ?? 0;
  const right = insets.right ?? 0;
  const bottom = insets.bottom ?? 0;
  const left = insets.left ?? 0;

  const availW = Math.max(1, viewport.width - left - right);
  const availH = Math.max(1, viewport.height - top - bottom);
  const bw = Math.max(1, bounds.max.x - bounds.min.x);
  const bh = Math.max(1, bounds.max.y - bounds.min.y);

  const sx = (availW * (1 - padding * 2)) / bw;
  const sy = (availH * (1 - padding * 2)) / bh;
  // Floor first, ceiling last: `minScale` keeps a framed node legible (below it
  // the label drops to a glyph and the user loses the cursor), `maxScale` keeps
  // a frame from zooming past the host's framing ceiling. When they conflict the
  // CEILING wins. Both keep the bounds centred;
  // only the scale is held.
  const scale = Math.min(Math.max(Math.min(sx, sy), minScale), maxScale);

  const centreX = left + availW / 2;
  const centreY = top + availH / 2;
  const boundsCx = (bounds.min.x + bounds.max.x) / 2;
  const boundsCy = (bounds.min.y + bounds.max.y) / 2;

  return {
    scale,
    tx: centreX - boundsCx * scale,
    ty: centreY - boundsCy * scale,
  };
}

/** A box drawn at a SCREEN size around a world anchor: a folder title, drawn
 *  at its font px whatever the zoom. `left/right/top/bottom` are px from the
 *  anchor's screen point (ax·scale + tx, ay·scale + ty) to the box's edges
 *  (all ≥ 0 for a box that contains its anchor; any sign works). */
export type FitExtent = { ax: number; ay: number; left: number; right: number; top: number; bottom: number };

/** How far inside the available area (px) a fit keeps every title's box. */
export const TITLE_FIT_MARGIN_PX = 8;

/** One axis of the solve: point i at world coordinate a[i] must sit at least
 *  lo[i] px past the area's start and hi[i] px before its end. Flat arrays: a
 *  fit of 50,000 titles reads them several times. */
export type Axis = { a: Float64Array; lo: Float64Array; hi: Float64Array };

/** An axis with room for n points. */
export function axisOf(n: number): Axis {
  return { a: new Float64Array(n), lo: new Float64Array(n), hi: new Float64Array(n) };
}

/** Upper envelope of the lines y = m·s + b over s ≥ 0: the lines in order
 *  (slopes rising) and the s where each next one takes over. */
type Envelope = { m: Float64Array; b: Float64Array; at: Float64Array; n: number };
function upperEnvelope(m: Float64Array, b: Float64Array): Envelope {
  const n = m.length;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  // Slopes rising; equal slopes, the higher line first (the lower is dropped).
  order.sort((i, j) => (m[i]! - m[j]!) || (b[j]! - b[i]!));
  const om = new Float64Array(n), ob = new Float64Array(n), at = new Float64Array(n);
  let k = 0;
  const cross = (m1: number, b1: number, m2: number, b2: number): number => (b1 - b2) / (m2 - m1);
  for (let q = 0; q < n; q++) {
    const i = order[q]!;
    const mi = m[i]!, bi = b[i]!;
    if (k > 0 && om[k - 1] === mi) continue; // same slope, lower (or equal) line
    // The top line is never on the envelope once the new one takes over
    // before (or where) the top one would.
    while (k > 0) {
      const x = cross(om[k - 1]!, ob[k - 1]!, mi, bi);
      if (k > 1 && x <= at[k - 1]!) { k--; continue; }
      // Over s ≥ 0 only: a line overtaken at or before 0 is never the max.
      if (x <= 0) { k--; continue; }
      at[k] = x;
      break;
    }
    if (k === 0) at[0] = 0;
    om[k] = mi; ob[k] = bi; k++;
  }
  return { m: om, b: ob, at, n: k };
}

/** The envelope's piece at s (the one in force just past s). */
function pieceAt(e: Envelope, s: number): number {
  let lo = 0, hi = e.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (e.at[mid]! <= s) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The largest s in (0, cap] with  f(s) = max_i(lo_i − a_i·s) + max_j(hi_j + a_j·s) ≤ span,
 *  i.e. at which some pan fits every point (the most a point needs from the
 *  area's start and the most one needs from its end, together, fit the
 *  span), or null when none does.
 *
 *  f is a sum of two maxima of lines: convex and piecewise linear in s. So
 *  the set where f ≤ span is an interval, and its top is found by Newton's
 *  method from the right: from an upper bound where f > span, step to where
 *  the tangent of f's piece there (its left slope) meets span. By convexity
 *  that tangent lies under f, so the step never passes the answer: s falls
 *  monotonically (no oscillation), each step lands on a new piece, and on the
 *  answer's own piece the step IS the answer (exact up to rounding). Each
 *  step is one O(n) pass; a coral takes 1-4. A left slope ≤ 0 with f still
 *  over span means f's minimum is over span: nothing fits. */
function largestScale(ax: Axis, span: number, cap: number): number | null {
  const { a, lo, hi } = ax;
  const n = a.length;
  if (n === 0) return Number.isFinite(cap) && cap > 0 ? cap : null;
  const tol = 1e-9 * Math.max(1, Math.abs(span));
  // Upper bound: the pair (least a, its lo) and (greatest a, its hi) alone
  // need s ≤ (span − lo − hi) / (aMax − aMin); every other pair only lowers it.
  let iMin = 0, iMax = 0;
  for (let i = 1; i < n; i++) {
    if (a[i]! < a[iMin]! || (a[i] === a[iMin] && lo[i]! > lo[iMin]!)) iMin = i;
    if (a[i]! > a[iMax]! || (a[i] === a[iMax] && hi[i]! > hi[iMax]!)) iMax = i;
  }
  const da = a[iMax]! - a[iMin]!;
  let s = da > 0 ? Math.min(cap, (span - lo[iMin]! - hi[iMax]!) / da) : cap;
  if (!(s > 0)) return null;
  if (!Number.isFinite(s)) return null; // all points at one a, no cap: unbounded
  for (let step = 0; step < NEWTON_MAX_STEPS; step++) {
    // f(s), and its left slope: of the lines at the max, the least slope.
    let g = -Infinity, gSlope = 0, h = -Infinity, hSlope = 0;
    for (let i = 0; i < n; i++) {
      const ai = a[i]!;
      const gv = lo[i]! - ai * s;
      if (gv > g) { g = gv; gSlope = -ai; } else if (gv === g && -ai < gSlope) gSlope = -ai;
      const hv = hi[i]! + ai * s;
      if (hv > h) { h = hv; hSlope = ai; } else if (hv === h && ai < hSlope) hSlope = ai;
    }
    const over = g + h - span;
    if (over <= tol) return s;
    const d = gSlope + hSlope;
    if (!(d > 0)) return null;
    const next = s - over / d;
    if (!(next > 0)) return null;
    if (!(next < s)) return s; // rounding: no progress left to make
    s = next;
  }
  return largestScaleByEnvelopes(ax, span, cap);
}
/** Newton steps before largestScale hands over to the envelopes. */
const NEWTON_MAX_STEPS = 64;

/** Test seam: either solve, for agreement tests. */
export function __largestScaleForTest(ax: Axis, span: number, cap: number, by: "newton" | "envelopes"): number | null {
  return by === "newton" ? largestScale(ax, span, cap) : largestScaleByEnvelopes(ax, span, cap);
}

/** largestScale by the envelopes themselves: g and h built as upper
 *  envelopes of their lines (a sort, O(n log n)), f checked at their merged
 *  breakpoints from the right and the last piece solved exactly. The fallback
 *  when the Newton walk takes too many steps (it never has, on any coral or
 *  random set tried); the sort costs ~20 ms per 50,000 points per side, so it
 *  is not the first choice. */
function largestScaleByEnvelopes(ax: Axis, span: number, cap: number): number | null {
  const n = ax.a.length;
  if (n === 0) return Number.isFinite(cap) && cap > 0 ? cap : null;
  const gm = new Float64Array(n);
  for (let i = 0; i < n; i++) gm[i] = -ax.a[i]!;
  const g = upperEnvelope(gm, ax.lo), h = upperEnvelope(ax.a, ax.hi);
  const f = (s: number): number => {
    const i = pieceAt(g, s), j = pieceAt(h, s);
    return g.m[i]! * s + g.b[i]! + h.m[j]! * s + h.b[j]!;
  };
  const slope = (s: number): number => g.m[pieceAt(g, s)]! + h.m[pieceAt(h, s)]!;
  const tol = 1e-9 * Math.max(1, Math.abs(span));
  if (Number.isFinite(cap) && f(cap) <= span + tol) return cap;
  // Breakpoints below the cap, merged, rising (0 first).
  const xs: number[] = [0];
  for (let i = 1; i < g.n; i++) if (g.at[i]! < cap) xs.push(g.at[i]!);
  for (let j = 1; j < h.n; j++) if (h.at[j]! < cap) xs.push(h.at[j]!);
  xs.sort((p, q) => p - q);
  for (let k = xs.length - 1; k >= 0; k--) {
    const p = xs[k]!;
    const fp = f(p);
    if (fp > span + tol) continue;
    // f ≤ span at p, > span at the next breakpoint (or the cap): f rises on
    // the piece after p, and crosses span once.
    const d = slope(p);
    if (!(d > 0)) return null; // flat to infinity with no cap: unbounded, no fit to give
    const s = Math.min(cap, p + (span - fp) / d);
    return s > 0 && Number.isFinite(s) ? s : null;
  }
  return null;
}

/** At scale s: the most any point needs from the area's start, and from its end. */
function needsAt(ax: Axis, s: number): [number, number] {
  const { a, lo, hi } = ax;
  let l = -Infinity, h = -Infinity;
  for (let i = 0; i < a.length; i++) {
    const gv = lo[i]! - a[i]! * s;
    if (gv > l) l = gv;
    const hv = hi[i]! + a[i]! * s;
    if (hv > h) h = hv;
  }
  return [l, h];
}

/** The scale and pan that keep `x` and `y` points inside the area (each axis
 *  [lo, hi] in px), the largest scale at most `maxScale`; the pan is the
 *  preferred one (`want(s)`) clamped to what keeps everything in. Null when
 *  no scale fits both axes. With `minScale` above the solve, the floor wins
 *  (as in computeFitTransform) and the pan is clamped where it can be. */
export function solveExtentsFit(
  x: Axis, y: Axis,
  area: { x0: number; x1: number; y0: number; y1: number },
  maxScale: number, minScale: number,
  want: (s: number) => { tx: number; ty: number },
): FitTransform | null {
  const spanX = area.x1 - area.x0, spanY = area.y1 - area.y0;
  if (!(spanX > 0) || !(spanY > 0)) return null;
  const cap = maxScale > 0 ? maxScale : Infinity;
  const sx = largestScale(x, spanX, cap);
  const sy = largestScale(y, spanY, cap);
  if (sx === null || sy === null) return null;
  let s = Math.min(sx, sy);
  // Each axis fits on an interval of scales: the smaller axis's top must lie
  // in the other's (it may need a LARGER scale to part titles that overlap).
  const fits = (ax: Axis, span: number): boolean => {
    const [l, h] = needsAt(ax, s);
    return l + h <= span + 1e-9 * Math.max(1, Math.abs(span));
  };
  if (!fits(x, spanX) || !fits(y, spanY)) return null;
  if (s < minScale) s = Math.min(minScale, maxScale);
  if (!(s > 0) || !Number.isFinite(s)) return null;
  const w = want(s);
  // The preferred pan, clamped to the pans that keep every point in. At the
  // top of the feasible scales (where the titles decide it) that interval is
  // a single pan, and rounding can leave it empty by a hair (lo > hi by up to
  // the solve's tolerance): its middle, never the preferred pan, which may be
  // hundreds of px off. With the floor above the fit it is empty for real:
  // the middle splits the overflow between the two sides.
  const clamp = (t: number, ax: Axis, a0: number, a1: number): number => {
    const [l, h] = needsAt(ax, s);
    const lo = a0 + l, hi = a1 - h;
    return lo <= hi ? Math.min(hi, Math.max(lo, t)) : (lo + hi) / 2;
  };
  return { scale: s, tx: clamp(w.tx, x, area.x0, area.x1), ty: clamp(w.ty, y, area.y0, area.y1) };
}

/** computeFitTransform that also keeps every screen-anchored extent (a folder
 *  title at its drawn size) inside the available area less `marginPx`: the
 *  largest scale ≤ maxScale at which the bounds sit in the padded area (as in
 *  computeFitTransform) and every extent's box in the area, solved exactly
 *  (see largestScale), then the bounds centred as today where that keeps every
 *  box in, else panned just far enough. The fractional `padding` applies to
 *  the bounds only; the titles get the fixed margin. No extents: exactly
 *  computeFitTransform. No scale fits (a title wider than the view, or two
 *  that overlap at every scale and together outgrow it): the bounds-only fit,
 *  computeFitTransform with the insets plus `fallbackExtraPx` on every side
 *  (the uniform label inset the bounds-only fit always had, fitLabelInsetPx:
 *  without it the other titles' height and the root's lift would be cut). */
export function computeFitTransformWithExtents(
  bounds: Bounds,
  extents: readonly FitExtent[],
  viewport: Viewport,
  insets: Insets = {},
  padding = 0.12,
  maxScale = Infinity,
  minScale = 0,
  marginPx = TITLE_FIT_MARGIN_PX,
  fallbackExtraPx = 0,
): FitTransform {
  const plain = computeFitTransform(bounds, viewport, insets, padding, maxScale, minScale);
  if (extents.length === 0) return plain;
  const top = insets.top ?? 0;
  const left = insets.left ?? 0;
  const availW = Math.max(1, viewport.width - left - (insets.right ?? 0));
  const availH = Math.max(1, viewport.height - top - (insets.bottom ?? 0));
  const area = { x0: left + marginPx, x1: left + availW - marginPx, y0: top + marginPx, y1: top + availH - marginPx };
  // Every title already inside at today's fit: today's fit, to the bit (the
  // solve would land there too, give or take rounding).
  let inside = true;
  for (const e of extents) {
    const sx = e.ax * plain.scale + plain.tx, sy = e.ay * plain.scale + plain.ty;
    if (sx - e.left < area.x0 || sx + e.right > area.x1 || sy - e.top < area.y0 || sy + e.bottom > area.y1) { inside = false; break; }
  }
  if (inside) return plain;
  // computeFitTransform's bounds: at least 1 world unit a side, same centre.
  const cx = (bounds.min.x + bounds.max.x) / 2, cy = (bounds.min.y + bounds.max.y) / 2;
  const hw = Math.max(1, bounds.max.x - bounds.min.x) / 2, hh = Math.max(1, bounds.max.y - bounds.min.y) / 2;
  // The bounds' corners keep the fractional padding; the area is the titles'
  // (less the margin), so a corner stands `padding − margin` px in from it.
  const padX = availW * padding - marginPx, padY = availH * padding - marginPx;
  const x = axisOf(extents.length + 2), y = axisOf(extents.length + 2);
  let k = 0;
  const put = (ax: Axis, a: number, lo: number, hi: number): void => { ax.a[k] = a; ax.lo[k] = lo; ax.hi[k] = hi; };
  put(x, cx - hw, padX, padX); put(y, cy - hh, padY, padY); k++;
  put(x, cx + hw, padX, padX); put(y, cy + hh, padY, padY); k++;
  for (const e of extents) {
    // A non-finite extent would poison every max: it is left out.
    if (!Number.isFinite(e.ax) || !Number.isFinite(e.ay) || !Number.isFinite(e.left) || !Number.isFinite(e.right) ||
      !Number.isFinite(e.top) || !Number.isFinite(e.bottom)) continue;
    put(x, e.ax, e.left, e.right); put(y, e.ay, e.top, e.bottom); k++;
  }
  const trim = (ax: Axis): Axis => (k === ax.a.length ? ax : { a: ax.a.subarray(0, k), lo: ax.lo.subarray(0, k), hi: ax.hi.subarray(0, k) });
  const centreX = left + availW / 2, centreY = top + availH / 2;
  const t = solveExtentsFit(trim(x), trim(y), area, maxScale, minScale, (s) => ({ tx: centreX - cx * s, ty: centreY - cy * s }));
  if (t) return t;
  if (!(fallbackExtraPx > 0)) return plain;
  const f = fallbackExtraPx;
  return computeFitTransform(bounds, viewport, {
    top: top + f, left: left + f, right: (insets.right ?? 0) + f, bottom: (insets.bottom ?? 0) + f,
  }, padding, maxScale, minScale);
}

/** Minimum zoom such that the plant always fits the viewport (with the given
 *  padding) times a margin factor. marginFactor=0.8 means "you can zoom out
 *  to 80% of fit-scale" — leaves a 25% empty frame around the fitted plant
 *  but never lets it shrink to nothing.
 *
 *  Recompute on rebuild (bounds may change) and resize (viewport changes). */
export function minZoomForFit(
  bounds: Bounds,
  viewport: Viewport,
  insets: Insets,
  padding: number,
  marginFactor: number,
  maxScale = Infinity,
  extents: readonly FitExtent[] = [],
  fallbackExtraPx = 0,
): number {
  // Same maxScale as the fit itself: a floor derived from an UNCAPPED fit of a
  // tiny plant would sit above the capped fit scale, wedging the camera. And
  // the same titles (`extents`): a floor from the bounds alone could sit above
  // a title-aware fit.
  const fit = computeFitTransformWithExtents(bounds, extents, viewport, insets, padding, maxScale, 0, TITLE_FIT_MARGIN_PX, fallbackExtraPx);
  return fit.scale * marginFactor;
}

/** Clamp a candidate (tx, ty) so the plant's AABB still intersects the
 *  viewport at the given scale. "Permissive" — only prevents the bounds
 *  from leaving the viewport entirely. The plant can be pushed right up
 *  against any edge but not past it. */
export function clampPanToBounds(
  bounds: Bounds,
  viewport: Viewport,
  scale: number,
  tx: number,
  ty: number,
): { tx: number; ty: number } {
  // World-bounds AABB in screen coords = [bounds.min × scale + t .. bounds.max × scale + t].
  // Intersection with [0..viewport] requires:
  //   bounds.max × scale + t >= 0   (right/bottom edge of plant >= left/top of viewport)
  //   bounds.min × scale + t <= viewport  (left/top edge of plant <= right/bottom of viewport)
  // Solve for t:
  //   t >= -bounds.max × scale            (lower bound)
  //   t <= viewport - bounds.min × scale  (upper bound)
  const txMin = -bounds.max.x * scale;
  const txMax = viewport.width - bounds.min.x * scale;
  const tyMin = -bounds.max.y * scale;
  const tyMax = viewport.height - bounds.min.y * scale;
  return {
    tx: Math.min(txMax, Math.max(txMin, tx)),
    ty: Math.min(tyMax, Math.max(tyMin, ty)),
  };
}
