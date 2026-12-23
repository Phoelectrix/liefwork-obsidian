// Label placement (spec 2026-10-24 §7.3, refined by label-refinements §1).
// Labels are placed in priority order (real folders, then span (frond)
// folders, then files; then shallower, heavier, id) into a spatial grid, each
// tested with its WHOLE lief bounds. A colliding folder first tries other ray
// lengths against every placed label (its previous shift first, while still
// clear: hysteresis); files never move. A selected label keeps its text.
// Folders that still lose their space are CULLED: not drawn, not inserted
// (they occlude nothing), judged on the text's coverage by what was placed
// before (cull above cullCoverage; once culled, back only below half of it).
// A thinned folder is culled outright. Files are never culled: a file that
// loses its space is drawn behind the winner (paint order is lowest priority
// first), its text fading by how much of it the higher-priority liefs cover:
//   textAlpha = clamp01(1 − coverage / fadeOutCoverage).
// Pure and screen-space: boxes are CSS px.

export interface Rect { minX: number; minY: number; maxX: number; maxY: number }

export interface LayerItem {
  id: string;
  kind: "meristem" | "lief";
  depth: number;
  weight: number;
  /** Screen-space whole-lief bounds (membrane, icon, readout, text) at the label's current position. */
  box: Rect;
  /** Screen-space text rectangle at the same position — what coverage is measured on. */
  textBox: Rect;
  /** Unit vector along the label's ray (screen space). */
  rayUx: number;
  rayUy: number;
  /** Distance from the node to the label along the ray, screen px. */
  lift: number;
  /** A selected label keeps its text whatever covers it (it paints on top). */
  selected?: boolean;
  /** A span label (pseudo-branch folder): ranks after every real folder, before files. */
  frond?: boolean;
  /** A picture lief: ranks after every text lief, so where a picture and a
   *  text lief overlap the text stays on top (founder, 16 November 2026). */
  picture?: boolean;
  /** Culled outright (never inserted); a selected label is still kept. */
  thinned?: boolean;
}

export interface LayerConfig {
  /** Each placed box is inflated by this much (CSS px) before testing. */
  marginPx: number;
  /** Ray-length multipliers a colliding folder tries, in this order. */
  rayScales: number[];
  /** Text coverage at which a covered label's text has faded out completely. */
  fadeOutCoverage: number;
  /** A folder whose text is covered beyond this fraction is culled; once culled it
   *  returns only below half of it (hysteresis). */
  cullCoverage: number;
}

export interface LayerDecision {
  /** Offset to add to the label anchor (non-zero only after a ray-length change). */
  dx: number;
  dy: number;
  /** The ray-length multiplier taken (1 = the label's own spot). Hysteresis
   *  keeps the scale, not the px: a kept shift follows the current lift. */
  rayScale: number;
  /** The text's alpha factor: 1 when clear, 0 when ≥ fadeOutCoverage covered. */
  textAlpha: number;
  /** A culled folder label: not drawn, occludes nothing (textAlpha 0, no shift, rayScale 1). */
  culled: boolean;
}

export const defaultLayerConfig: LayerConfig = {
  marginPx: 3,
  rayScales: [0.8, 1.25, 0.6, 1.5, 1.8],
  fadeOutCoverage: 0.6,
  cullCoverage: 0.15,
};

export interface PriorityKey { id: string; kind: "meristem" | "lief"; depth: number; weight: number; frond?: boolean; picture?: boolean }

export function comparePriorityKey(a: PriorityKey, b: PriorityKey): number {
  if (a.kind !== b.kind) return a.kind === "meristem" ? -1 : 1;
  if (!!a.frond !== !!b.frond) return a.frond ? 1 : -1;
  if (!!a.picture !== !!b.picture) return a.picture ? 1 : -1;
  if (a.depth !== b.depth) return a.depth - b.depth;
  if (a.weight !== b.weight) return b.weight - a.weight;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function comparePriority(a: LayerItem, b: LayerItem): number {
  return comparePriorityKey(a, b);
}

export function inflate(r: Rect, m: number): Rect {
  return { minX: r.minX - m, minY: r.minY - m, maxX: r.maxX + m, maxY: r.maxY + m };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

export function intersection(a: Rect, b: Rect): Rect | null {
  if (!intersects(a, b)) return null;
  return {
    minX: Math.max(a.minX, b.minX), minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX), maxY: Math.min(a.maxY, b.maxY),
  };
}

/**
 * The area of the union of `rects`: a coordinate-compressed sweep over x. The
 * rects are sorted by minY once, so each slab's active list comes out already
 * in order (no per-slab sort): O(n²) for n rects. With `stopAt`, the sweep
 * stops as soon as the area so far reaches it and returns that partial area
 * (≥ stopAt); below it the result is exact.
 */
export function unionArea(rects: Rect[], stopAt = Infinity): number {
  const n = rects.length;
  if (n === 0) return 0;

  const byY = rects.length > 1 ? [...rects].sort((a, b) => a.minY - b.minY) : rects;
  const xs: number[] = new Array(n * 2);
  for (let i = 0; i < n; i++) { xs[2 * i] = byY[i]!.minX; xs[2 * i + 1] = byY[i]!.maxX; }
  xs.sort((a, b) => a - b);
  let m = 0;
  for (let i = 0; i < xs.length; i++) {
    if (i === 0 || xs[i] !== xs[m - 1]) xs[m++] = xs[i]!;
  }

  let area = 0;
  for (let i = 0; i < m - 1; i++) {
    const x0 = xs[i]!, x1 = xs[i + 1]!;
    if (x1 <= x0) continue;
    // The rects spanning this slab, met in minY order: merge their y-runs.
    let covered = 0, curS = 0, curE = 0, open = false;
    for (let j = 0; j < n; j++) {
      const r = byY[j]!;
      if (!(r.minX <= x0 && r.maxX >= x1)) continue;
      if (!open) { curS = r.minY; curE = r.maxY; open = true; }
      else if (r.minY > curE) { covered += curE - curS; curS = r.minY; curE = r.maxY; }
      else if (r.maxY > curE) curE = r.maxY;
    }
    if (open) covered += curE - curS;
    area += covered * (x1 - x0);
    if (area >= stopAt) return area;
  }
  return area;
}

/** The fraction of `box` covered by the union of `rects` (exact). */
export function coveredFraction(box: Rect, rects: Rect[]): number {
  const area = (box.maxX - box.minX) * (box.maxY - box.minY);
  if (area <= 0) return 0;
  const clipped: Rect[] = [];
  for (const o of rects) {
    const c = intersection(o, box);
    if (c) clipped.push(c);
  }
  return unionArea(clipped) / area;
}

/** A covered label's text alpha: clear text is drawn in full, and it fades
 *  out linearly until `fadeOutCoverage` of it is covered. */
export function textAlphaFor(coverage: number, fadeOutCoverage: number): number {
  if (!(fadeOutCoverage > 0)) return coverage > 0 ? 0 : 1;
  return Math.min(1, Math.max(0, 1 - coverage / fadeOutCoverage));
}

function shift(r: Rect, dx: number, dy: number): Rect {
  return { minX: r.minX + dx, minY: r.minY + dy, maxX: r.maxX + dx, maxY: r.maxY + dy };
}

interface Placed { inflated: Rect; stamp: number }

// Cell coordinates are packed into one integer key so the grid can use a
// numeric Map (no per-cell string concatenation/allocation). `OFFSET` makes
// negative cell coordinates non-negative; `MULT` must exceed the coordinate
// range after offsetting. Both are generous relative to a desktop canvas
// (±2^19 cells at a 64 px cell size is ±~33M px) while keeping the packed
// key well inside Number's safe-integer range.
const CELL_OFFSET = 1 << 19;
const CELL_MULT = 1 << 20;
/** Grid cell size, CSS px. */
const CELL_PX = 64;

/**
 * Uniform spatial hash over placed labels' inflated boxes.
 *
 * Queries avoid a per-call `Set` for de-duplication (a box can span several
 * cells, so the same placed item may be reachable from more than one of
 * them): each `Placed` instead carries a `stamp`, and every query bumps a
 * monotonic counter and compares against it, which is an allocation-free
 * substitute for "have I seen this one already in this query".
 */
class Grid {
  private cells = new Map<number, Placed[]>();
  private queryStamp = 0;
  constructor(private readonly size: number) {}

  private cellKey(cx: number, cy: number): number {
    return (cx + CELL_OFFSET) * CELL_MULT + (cy + CELL_OFFSET);
  }

  insert(p: Placed): void {
    const r = p.inflated;
    const x0 = Math.floor(r.minX / this.size), x1 = Math.floor(r.maxX / this.size);
    const y0 = Math.floor(r.minY / this.size), y1 = Math.floor(r.maxY / this.size);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const k = this.cellKey(x, y);
        const cell = this.cells.get(k);
        if (cell) cell.push(p); else this.cells.set(k, [p]);
      }
    }
  }

  /** True if any placed (inflated) box intersects `box`; returns on the first hit. */
  anyHit(box: Rect): boolean {
    const x0 = Math.floor(box.minX / this.size), x1 = Math.floor(box.maxX / this.size);
    const y0 = Math.floor(box.minY / this.size), y1 = Math.floor(box.maxY / this.size);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const cell = this.cells.get(this.cellKey(x, y));
        if (!cell) continue;
        for (const p of cell) if (intersects(p.inflated, box)) return true;
      }
    }
    return false;
  }

  /**
   * The fraction of `box` covered by the union of the placed boxes — exact
   * below `cap`; at or above it, some value ≥ `cap` (the text is gone either
   * way). No hit costs nothing, a single hit is its clip's area, one clip
   * already covering `cap` skips the sweep, and only the rest pay for the
   * union sweep (`unionArea`).
   */
  coverage(box: Rect, cap = Infinity): number {
    const area = (box.maxX - box.minX) * (box.maxY - box.minY);
    if (!(area > 0)) return 0;
    const stamp = ++this.queryStamp;
    const clipped: Rect[] = [];
    const x0 = Math.floor(box.minX / this.size), x1 = Math.floor(box.maxX / this.size);
    const y0 = Math.floor(box.minY / this.size), y1 = Math.floor(box.maxY / this.size);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const cell = this.cells.get(this.cellKey(x, y));
        if (!cell) continue;
        for (const p of cell) {
          if (p.stamp === stamp) continue;
          p.stamp = stamp;
          const c = intersection(p.inflated, box);
          if (!c) continue;
          clipped.push(c);
          if ((c.maxX - c.minX) * (c.maxY - c.minY) >= cap * area) return 1;
        }
      }
    }
    if (clipped.length === 0) return 0;
    if (clipped.length === 1) {
      const c = clipped[0]!;
      return ((c.maxX - c.minX) * (c.maxY - c.minY)) / area;
    }
    return unionArea(clipped, cap * area) / area;
  }
}

/**
 * Place labels (spec §7.3). `prev` is the previous settled pass's decisions:
 * a colliding folder keeps its previous shift while that spot is still clear.
 */
export function layoutLabelLayers(
  items: LayerItem[], cfg: LayerConfig, prev?: ReadonlyMap<string, LayerDecision>,
): Map<string, LayerDecision> {
  const order = [...items].sort(comparePriority);
  const grid = new Grid(CELL_PX);
  const out = new Map<string, LayerDecision>();

  for (const it of order) {
    let dx = 0, dy = 0, rayScale = 1;
    let box = it.box;

    // Only folders retry; files never move (their runs stay in order).
    if (it.kind === "meristem" && !it.thinned && it.lift > 0 && grid.anyHit(box)) {
      // The previous scale first while still clear (hysteresis), then the rest in order.
      const p = prev?.get(it.id)?.rayScale;
      const tries = p !== undefined && p !== 1 ? [p, ...cfg.rayScales] : cfg.rayScales;
      for (const s of tries) {
        const ddx = it.rayUx * it.lift * (s - 1);
        const ddy = it.rayUy * it.lift * (s - 1);
        const cand = shift(it.box, ddx, ddy);
        if (!grid.anyHit(cand)) { dx = ddx; dy = ddy; rayScale = s; box = cand; break; }
      }
    }

    // Coverage of the text by the liefs placed before it (higher priority);
    // a selected label keeps its text (it paints on top).
    const tb = dx === 0 && dy === 0 ? it.textBox : shift(it.textBox, dx, dy);
    let textAlpha: number;
    if (it.selected) textAlpha = 1;
    else if (it.kind === "meristem") {
      // One exact coverage (cap 1) serves both the cull and the fade.
      const cov = it.thinned ? 1 : grid.coverage(tb, 1);
      const wasCulled = prev?.get(it.id)?.culled === true;
      if (it.thinned || cov > (wasCulled ? cfg.cullCoverage * 0.5 : cfg.cullCoverage)) {
        // Culled: drawn nowhere, so it holds no space.
        out.set(it.id, { dx: 0, dy: 0, rayScale: 1, textAlpha: 0, culled: true });
        continue;
      }
      textAlpha = textAlphaFor(cov, cfg.fadeOutCoverage);
    } else textAlpha = textAlphaFor(grid.coverage(tb, cfg.fadeOutCoverage), cfg.fadeOutCoverage);
    // Every drawn label is placed (file losers lie behind).
    grid.insert({ inflated: inflate(box, cfg.marginPx), stamp: 0 });
    out.set(it.id, { dx, dy, rayScale, textAlpha, culled: false });
  }
  return out;
}

/** How long a change in a label's shift or text alpha takes to animate (ms). */
export const LAYER_FADE_MS = 180;

const sameDecision = (a: LayerDecision, b: LayerDecision): boolean =>
  Math.abs(a.dx - b.dx) < 1e-6 && Math.abs(a.dy - b.dy) < 1e-6 && Math.abs(a.textAlpha - b.textAlpha) < 1e-6 && a.culled === b.culled;

interface Fade { from: LayerDecision; to: LayerDecision; t0: number }

/**
 * Eases each label's drawn shift and text alpha toward its placement target
 * (spec §7.3: changes animate over about 180 ms). `update` takes each pass's
 * targets: a changed target starts a new ease from what is drawn now (so a
 * change mid-ease never jumps), a label seen for the first time is drawn at
 * its target, and a label absent from the pass is forgotten. Pure: the caller
 * passes the clock.
 */
export class LayerFade {
  private fades = new Map<string, Fade>();
  /** The ease length (ms); the caller may change it between updates. 0 = at once. */
  constructor(public fadeMs = LAYER_FADE_MS) {}

  private at(f: Fade, now: number): LayerDecision {
    const t = this.fadeMs > 0 ? (now - f.t0) / this.fadeMs : 1;
    if (!(t < 1)) return f.to;
    // Culling fades first: `culled` is reported only once the ease is done; a return is at once.
    const k = t <= 0 ? 0 : t * t * (3 - 2 * t); // smoothstep
    // Fading out to the cull: the text holds its drawn position, only alpha eases.
    const hold = f.to.culled;
    return {
      dx: hold ? f.from.dx : f.from.dx + (f.to.dx - f.from.dx) * k,
      dy: hold ? f.from.dy : f.from.dy + (f.to.dy - f.from.dy) * k,
      rayScale: f.to.rayScale,
      textAlpha: f.from.textAlpha + (f.to.textAlpha - f.from.textAlpha) * k,
      culled: false,
    };
  }

  /** Set this pass's targets at `now`; returns the decisions to draw now. */
  update(targets: ReadonlyMap<string, LayerDecision>, now: number): Map<string, LayerDecision> {
    const next = new Map<string, Fade>();
    const drawn = new Map<string, LayerDecision>();
    for (const [id, to] of targets) {
      const f = this.fades.get(id);
      let g: Fade;
      if (!f) g = { from: to, to, t0: -Infinity };
      else if (sameDecision(f.to, to)) g = f;
      else g = { from: this.at(f, now), to, t0: now };
      next.set(id, g);
      drawn.set(id, this.at(g, now));
    }
    this.fades = next;
    return drawn;
  }

  /** True while any label is still easing at `now`. */
  animating(now: number): boolean {
    for (const f of this.fades.values()) if (now - f.t0 < this.fadeMs) return true;
    return false;
  }

  clear(): void { this.fades.clear(); }
}
