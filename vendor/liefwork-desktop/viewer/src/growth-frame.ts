// The one fixed frame a folder opens on while its coral grows in (smooth-zoom
// opening design). Pure camera math, no DOM: the mount feeds it the final
// coral's label-inclusive bounds and the viewport.
import type { Bounds } from "../../src/types.ts";
import { axisOf, solveExtentsFit, TITLE_FIT_MARGIN_PX, type FitExtent } from "./fit.ts";

export type View = { tx: number; ty: number; scale: number };

/** The one fixed frame a folder opens on while its coral grows in: sized from
 *  the FINAL coral's label-inclusive bounds.
 *
 *  - The scale fits a box of `final`'s width × `clearance` and height ×
 *    `clearance` into the viewport inset by `marginPx` (clamped to a quarter
 *    of each side), never above `maxScale` (a fit's zoom cap).
 *  - `final`'s horizontal centre goes to the viewport's centre; its base (max
 *    y — plants grow toward negative y) sits `marginPx` above the bottom.
 *  - A non-finite or ≤0 `clearance` reads as 1 (a plain fit, base down).
 *  - `extents`: the final coral's folder titles as screen-anchored boxes
 *    (fit.ts FitExtent, skeleton-canvas projectedTitleExtents). When one of
 *    them would fall outside the viewport less TITLE_FIT_MARGIN_PX, the
 *    scale is the largest at which the box (still `marginPx` in) and every
 *    title fit, solved exactly as the whole-coral fit is
 *    (computeFitTransformWithExtents), and the frame keeps its centre and
 *    base where they still fit, else moves just enough. Otherwise (and with
 *    none, or none that fits at any scale) the frame is the plain one.
 *  - Null for a viewport or bounds it cannot frame. */
export function openingFrame(
  final: Bounds,
  viewport: { width: number; height: number },
  clearance: number,
  marginPx: number,
  maxScale = Infinity,
  extents: readonly FitExtent[] = [],
): View | null {
  const { width, height } = viewport;
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  const c = Number.isFinite(clearance) && clearance > 0 ? clearance : 1;
  const m = Math.max(0, Math.min(marginPx, width / 4, height / 4));
  const bw = (final.max.x - final.min.x) * c;
  const bh = (final.max.y - final.min.y) * c;
  if (!(bw > 0) || !(bh > 0) || !Number.isFinite(bw) || !Number.isFinite(bh)) return null;
  let scale = Math.min((width - 2 * m) / bw, (height - 2 * m) / bh);
  if (maxScale > 0) scale = Math.min(scale, maxScale);
  if (!Number.isFinite(scale) || !(scale > 0)) return null;
  const cx = (final.min.x + final.max.x) / 2;
  const plain: View = { scale, tx: width / 2 - cx * scale, ty: height - m - final.max.y * scale };
  if (extents.length === 0) return plain;
  const M = TITLE_FIT_MARGIN_PX;
  let inside = true;
  for (const e of extents) {
    const sx = e.ax * plain.scale + plain.tx, sy = e.ay * plain.scale + plain.ty;
    if (sx - e.left < M || sx + e.right > width - M || sy - e.top < M || sy + e.bottom > height - M) { inside = false; break; }
  }
  if (inside) return plain;
  // The box (final × clearance about its bottom centre) keeps `m` px from
  // every edge: its corners stand m − M in from the titles' area.
  const box = openingBox(final, c);
  const x = axisOf(extents.length + 2), y = axisOf(extents.length + 2);
  const put = (k: number, ax: number, ay: number, l: number, r: number, t: number, b: number): void => {
    x.a[k] = ax; x.lo[k] = l; x.hi[k] = r; y.a[k] = ay; y.lo[k] = t; y.hi[k] = b;
  };
  put(0, box.min.x, box.min.y, m - M, m - M, m - M, m - M);
  put(1, box.max.x, box.max.y, m - M, m - M, m - M, m - M);
  let k = 2;
  for (const e of extents) {
    if (![e.ax, e.ay, e.left, e.right, e.top, e.bottom].every(Number.isFinite)) continue;
    put(k++, e.ax, e.ay, e.left, e.right, e.top, e.bottom);
  }
  const trim = (a: typeof x) => ({ a: a.a.subarray(0, k), lo: a.lo.subarray(0, k), hi: a.hi.subarray(0, k) });
  const v = solveExtentsFit(trim(x), trim(y), { x0: M, x1: width - M, y0: M, y1: height - M },
    maxScale > 0 ? maxScale : Infinity, 0,
    (s) => ({ tx: width / 2 - cx * s, ty: height - m - final.max.y * s }));
  return v && Number.isFinite(v.tx) && Number.isFinite(v.ty) ? v : plain;
}

/** The camera's plant bounds while an opening frame holds: `final` scaled by
 *  `clearance` about its bottom-centre point (centre x, max y). */
export function openingBox(final: Bounds, clearance: number): Bounds {
  const c = Number.isFinite(clearance) && clearance > 0 ? clearance : 1;
  const cx = (final.min.x + final.max.x) / 2;
  const by = final.max.y;
  return {
    min: { x: cx + (final.min.x - cx) * c, y: by + (final.min.y - by) * c },
    max: { x: cx + (final.max.x - cx) * c, y: final.max.y },
  };
}
