// A uniform world-space grid over indexed items (stems, lief runs), built once
// per plant, so a pointer-frame query visits only the items whose boxes share
// a cell with the query box instead of scanning every item. It only narrows:
// the caller runs its exact test on the candidates, in index order, so the
// results are the linear scan's. A query box covering more than
// MAX_QUERY_CELLS cells (a wide view, where the reach spans much of the plant)
// returns null and the caller scans linearly — no slower than before.

/** Cells per axis along the longer side of the items' bounds. */
const GRID_SIDE = 256;
/** A query visiting more cells than this falls back to the linear scan. */
export const MAX_QUERY_CELLS = 4096;

export type EmitBox = (minX: number, minY: number, maxX: number, maxY: number) => void;

export class UniformGrid {
  private constructor(
    private readonly x0: number, private readonly y0: number, private readonly cell: number,
    private readonly nx: number, private readonly ny: number,
    /** CSR: cell c's items are items[start[c] .. start[c + 1]). */
    private readonly start: Int32Array, private readonly items: Int32Array,
    /** Per item: the query stamp that last took it (dedupe without a Set). */
    private readonly seen: Int32Array,
  ) {}
  private stamp = 0;

  /** `boxesOf(i, emit)` emits item i's world boxes (any number). Null when
   *  there is nothing to index. */
  static build(n: number, boxesOf: (i: number, emit: EmitBox) => void): UniformGrid | null {
    const owner: number[] = [];
    const bx: number[] = [];
    for (let i = 0; i < n; i++) boxesOf(i, (a, b, c, d) => { owner.push(i); bx.push(a, b, c, d); });
    return UniformGrid.fromBoxes(n, Int32Array.from(owner), Float64Array.from(bx));
  }

  /** From flat boxes: box k is [boxes[4k] .. boxes[4k + 3]] = minX, minY,
   *  maxX, maxY, of item owner[k]; owners ascending. */
  static fromBoxes(n: number, owner: Int32Array, boxes: Float64Array): UniformGrid | null {
    const nb = owner.length;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let k = 0; k < nb; k++) {
      const a = boxes[4 * k]!, b = boxes[4 * k + 1]!, c = boxes[4 * k + 2]!, d = boxes[4 * k + 3]!;
      if (a < minX) minX = a; if (b < minY) minY = b; if (c > maxX) maxX = c; if (d > maxY) maxY = d;
    }
    if (!(maxX >= minX) || !(maxY >= minY) || !Number.isFinite(maxX - minX) || !Number.isFinite(maxY - minY)) return null;
    const side = Math.max(maxX - minX, maxY - minY);
    const cell = side > 0 ? side / GRID_SIDE : 1;
    const nx = Math.min(GRID_SIDE, Math.floor((maxX - minX) / cell) + 1);
    const ny = Math.min(GRID_SIDE, Math.floor((maxY - minY) / cell) + 1);
    const nc = nx * ny;
    const count = new Int32Array(nc + 1);
    const last = new Int32Array(nc).fill(-1);
    // Each box's cell range, computed once.
    const range = new Int32Array(4 * nb);
    for (let k = 0; k < nb; k++) {
      range[4 * k] = Math.min(nx - 1, Math.max(0, Math.floor((boxes[4 * k]! - minX) / cell)));
      range[4 * k + 1] = Math.min(ny - 1, Math.max(0, Math.floor((boxes[4 * k + 1]! - minY) / cell)));
      range[4 * k + 2] = Math.min(nx - 1, Math.max(0, Math.floor((boxes[4 * k + 2]! - minX) / cell)));
      range[4 * k + 3] = Math.min(ny - 1, Math.max(0, Math.floor((boxes[4 * k + 3]! - minY) / cell)));
    }
    // Pass 1: count each item once per cell its boxes touch.
    for (let k = 0; k < nb; k++) {
      const i = owner[k]!;
      for (let j = range[4 * k + 1]!; j <= range[4 * k + 3]!; j++) for (let x = range[4 * k]!; x <= range[4 * k + 2]!; x++) {
        const q = j * nx + x;
        if (last[q] !== i) { last[q] = i; count[q + 1]!++; }
      }
    }
    for (let q = 0; q < nc; q++) count[q + 1]! += count[q]!;
    const items = new Int32Array(count[nc]!);
    const fillAt = count.slice(0, nc);
    last.fill(-1);
    // Pass 2: fill, in item order (so every cell's list is ascending).
    for (let k = 0; k < nb; k++) {
      const i = owner[k]!;
      for (let j = range[4 * k + 1]!; j <= range[4 * k + 3]!; j++) for (let x = range[4 * k]!; x <= range[4 * k + 2]!; x++) {
        const q = j * nx + x;
        if (last[q] !== i) { last[q] = i; items[fillAt[q]!++] = i; }
      }
    }
    return new UniformGrid(minX, minY, cell, nx, ny, count, items, new Int32Array(n));
  }

  /** Indices of every item with a box meeting [minX, maxX] × [minY, maxY]
   *  (and possibly others sharing its cells), ascending, into `out` (cleared).
   *  Null: the box covers too many cells — scan linearly instead. */
  query(minX: number, minY: number, maxX: number, maxY: number, out: number[]): number[] | null {
    out.length = 0;
    if (!(maxX >= minX) || !(maxY >= minY)) return null;
    const { x0, y0, cell, nx, ny } = this;
    // Outside the grid's bounds: no item box reaches it.
    if (maxX < x0 || maxY < y0 || minX > x0 + nx * cell || minY > y0 + ny * cell) return out;
    const i0 = Math.max(0, Math.floor((minX - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((maxX - x0) / cell));
    const j0 = Math.max(0, Math.floor((minY - y0) / cell)), j1 = Math.min(ny - 1, Math.floor((maxY - y0) / cell));
    if (!(i1 >= i0) || !(j1 >= j0)) return null;
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_QUERY_CELLS) return null;
    const st = ++this.stamp;
    const seen = this.seen;
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const q = j * nx + k;
      for (let p = this.start[q]!, e = this.start[q + 1]!; p < e; p++) {
        const it = this.items[p]!;
        if (seen[it] !== st) { seen[it] = st; out.push(it); }
      }
    }
    if (j1 > j0 || i1 > i0) out.sort((a, b) => a - b);
    return out;
  }
}
