// Projection rays batched by stroke style. Every ray shares one stroke colour
// (styling.projection.ray), butt caps and miter joins, and differs only in its
// line width and alpha — so all rays of one (width, alpha) are one path and
// one stroke instead of a beginPath/stroke (and, while fading, a save/restore)
// each. Same colour throughout, so the order between buckets does not change
// the composite; within a bucket, rays that cross no longer double their alpha
// where they overlap (rays meet only at their ends, if at all).
//
// The buckets and their coordinate arrays are kept across redraws, at their
// grown capacity (a fill count, never a truncation: no per-frame garbage); a
// bucket left empty by a redraw is dropped at its flush, so a passing reveal's
// alphas do not accumulate.

interface Bucket { segs: number[]; n: number }

export class RayBatch {
  /** width → alpha → flat [x0, y0, x1, y1, …] (the first `n` numbers). */
  private readonly byWidth = new Map<number, Map<number, Bucket>>();
  /** Segments added since the last flush. */
  size = 0;

  add(width: number, alpha: number, x0: number, y0: number, x1: number, y1: number): void {
    let byAlpha = this.byWidth.get(width);
    if (!byAlpha) { byAlpha = new Map(); this.byWidth.set(width, byAlpha); }
    let b = byAlpha.get(alpha);
    if (!b) { b = { segs: [], n: 0 }; byAlpha.set(alpha, b); }
    const s = b.segs;
    let n = b.n;
    if (n === s.length) { s.push(x0, y0, x1, y1); n += 4; }
    else { s[n++] = x0; s[n++] = y0; s[n++] = x1; s[n++] = y1; }
    b.n = n;
    this.size++;
  }

  /** Stroke every bucket (the caller has set strokeStyle, caps and joins) and
   *  empty them. Leaves globalAlpha at 1. Returns the number of strokes. */
  flush(ctx: CanvasRenderingContext2D): number {
    let strokes = 0;
    for (const [width, byAlpha] of this.byWidth) {
      for (const [alpha, b] of byAlpha) {
        if (b.n === 0) { byAlpha.delete(alpha); continue; }
        // A zero alpha paints nothing (the unbatched path stroked it invisibly).
        if (alpha > 0) {
          const s = b.segs, n = b.n;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = width;
          ctx.beginPath();
          for (let i = 0; i < n; i += 4) {
            ctx.moveTo(s[i]!, s[i + 1]!);
            ctx.lineTo(s[i + 2]!, s[i + 3]!);
          }
          ctx.stroke();
          strokes++;
        }
        b.n = 0;
      }
      if (byAlpha.size === 0) this.byWidth.delete(width);
    }
    this.size = 0;
    ctx.globalAlpha = 1;
    return strokes;
  }

  /** Drop every pending segment without drawing. */
  clear(): void {
    for (const byAlpha of this.byWidth.values()) for (const b of byAlpha.values()) b.n = 0;
    this.size = 0;
  }
}
