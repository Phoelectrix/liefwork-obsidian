// Pulses along a held folder's branch (Explorer refinements, Task 8; founder,
// 26 November 2026: "two pulses beginning at each end, traveling down and
// bouncing back", running the whole time, gently). Two soft spots run the
// folder's own stem: they start at its two ends, cross, reach the far ends
// and bounce. Drawn on the light canvas; the main canvas is never redrawn.

/** A folder's own stem on screen (the skeleton canvas's CSS px): the branch
 *  from where it leaves its parent to its meristem, as drawn, and its drawn
 *  width (px). */
export interface PulseStem { pts: readonly (readonly [number, number])[]; widthPx: number }

/** A stem showing less than this on screen (CSS px) carries no pulses. */
export const MIN_PULSE_STEM_PX = 24;
/** A pulse spot's radius is never under this (CSS px). */
const MIN_PULSE_RADIUS_PX = 3;
/** A spot's centre alpha (its edge is 0). */
const PULSE_ALPHA = 0.9;

/** The two pulses' places (0 … 1 along the stem) at `tMs`: `a` runs a
 *  triangle wave of period 2 × `periodMs` (one length out, one back), eased
 *  in and out (sine); `b` is its mirror, 1 − a. */
export function pulsePositions(tMs: number, periodMs: number): [number, number] {
  if (!(periodMs > 0)) return [0, 1];
  const P2 = 2 * periodMs;
  const p = ((tMs % P2) + P2) % P2;
  const tri = p <= periodMs ? p / periodMs : (P2 - p) / periodMs;
  const a = (1 - Math.cos(Math.PI * tri)) / 2;
  return [a, 1 - a];
}

/** The polyline's length. */
export function polylineLength(poly: readonly (readonly [number, number])[]): number {
  let L = 0;
  for (let i = 1; i < poly.length; i++) L += Math.hypot(poly[i]![0] - poly[i - 1]![0], poly[i]![1] - poly[i - 1]![1]);
  return L;
}

/** How much of the polyline lies inside `rect` (each segment clipped to it,
 *  Liang–Barsky): the length of the stem showing on screen. */
export function visibleLength(poly: readonly (readonly [number, number])[], rect: { x: number; y: number; w: number; h: number }): number {
  const x0 = rect.x, x1 = rect.x + rect.w, y0 = rect.y, y1 = rect.y + rect.h;
  let L = 0;
  for (let i = 1; i < poly.length; i++) {
    const [ax, ay] = poly[i - 1]!, [bx, by] = poly[i]!;
    const dx = bx - ax, dy = by - ay;
    let u0 = 0, u1 = 1;
    // Each edge: p · u ≤ q keeps the point inside.
    const clip = (p: number, q: number): boolean => {
      if (p === 0) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > u1) return false; if (r > u0) u0 = r; }
      else { if (r < u0) return false; if (r < u1) u1 = r; }
      return true;
    };
    if (clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dy, ay - y0) && clip(dy, y1 - ay) && u1 > u0) L += (u1 - u0) * Math.hypot(dx, dy);
  }
  return L;
}

/** The point at share `k` (clamped to 0 … 1) of the polyline's length. */
export function pointAlong(poly: readonly (readonly [number, number])[], k: number): [number, number] {
  const first = poly[0];
  if (!first) return [0, 0];
  let rest = Math.min(1, Math.max(0, k)) * polylineLength(poly);
  for (let i = 1; i < poly.length; i++) {
    const [x0, y0] = poly[i - 1]!, [x1, y1] = poly[i]!;
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (rest <= seg) {
      const u = seg > 0 ? rest / seg : 0;
      return [x0 + u * (x1 - x0), y0 + u * (y1 - y0)];
    }
    rest -= seg;
  }
  const last = poly[poly.length - 1]!;
  return [last[0], last[1]];
}

/** One pair of pulses on `stem` at `tMs`, in the context's current transform
 *  (the stem's own space), each a radial spot `rgb` from PULSE_ALPHA × `alpha`
 *  at its centre to 0 at its edge, of radius `widthK` × the drawn width / 2
 *  (at least MIN_PULSE_RADIUS_PX), added to what is under it ("lighter").
 *  Returns the pulses drawn: 2. */
export function drawPulsePair(ctx: CanvasRenderingContext2D, stem: PulseStem, tMs: number, periodMs: number,
  widthK: number, rgb: readonly [number, number, number], alpha: number): number {
  const r = Math.max(MIN_PULSE_RADIUS_PX, (widthK * stem.widthPx) / 2);
  const [cr, cg, cb] = rgb;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 1;
  for (const k of pulsePositions(tMs, periodMs)) {
    const [x, y] = pointAlong(stem.pts, k);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${PULSE_ALPHA * alpha})`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
  return 2;
}
