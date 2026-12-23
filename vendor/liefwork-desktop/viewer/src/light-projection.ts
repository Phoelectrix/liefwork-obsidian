// The lens as a light projection (spec 2026-10-25-light-projection-design.md
// §1–§4): its pure geometry. The original stays put and glows; the lens is a
// magnified copy of its LeafLabel out along its ray, clear of it; projection
// rays join matching spots on the two; echoes stack off the label's level
// line. No drawing here: text is measured only through the passed `measure`.
import { fileNameColor, labelTextBox, leafBounds, leafLadder, leaflessLabel, leafPlacement, leafRim, leafTextView, type Box, type LabelLike, type LabelMeasure, type Leaf } from "./leaf.ts";
import type { LeafLabel } from "./leaf-draw.ts";
import { lensCeilingFor, lensPx as lensPxOf } from "./light-lens.ts";
import type { PictureBoxOf } from "./pictures.ts";
import type { LightTarget } from "./skeleton-canvas.ts";
import type { CursorLightStyling, StylingConfig } from "./styling.ts";

const PHI = (1 + Math.sqrt(5)) / 2;
/** The lens stays this far inside the light canvas (px). */
const EDGE_MARGIN_PX = 4;
/** An axis whose ray component is below this is skipped by clearance. */
const AXIS_EPS = 0.05;

export type Pt = [number, number];

/** Whether the main pass actually draws this label's text (as drawLeafLabels
 *  decides): allowed, and a ladder text share above zero. Hidden text is never lit. */
export function textIsDrawn(it: Pick<LeafLabel, "textAllowed" | "px" | "lp">, styling: StylingConfig): boolean {
  return it.textAllowed && leafLadder(it.px, styling.leaf, it.lp.kind).text > 0;
}

/** The lens (spec 2026-10-23 §2.1): any label, whatever its size or text
 *  state — the lens makes it readable — and envelope files when enabled. */
export function isStencilable(t: LightTarget, styling: StylingConfig): boolean {
  if (t.kind === "file") return styling.cursorLight.lensEnvelopeFiles;
  return t.kind === "label";
}

export interface ProjectionLayout {
  id: string;
  /** The lens: a copy of the original's item at lensPx (spec §2): sx/sy and rayEnd
   *  moved, alpha 1, textAllowed true, textAlpha 1, culled off, rayAlpha 0,
   *  lens set; color/selected/onPath kept. */
  item: LeafLabel;
  /** The lens's leaf (text-anchor coords) or null for a text-only lens. */
  leaf: Leaf | null;
  lensPx: number;
  /** A picture already at its lens's size: the lens is its name as a file
   *  lief over the picture, with no picture, rays, echoes or outlines. */
  plain: boolean;
  /** The original's px at rest (a picture lens is never smaller than its picture there). */
  restPx: number;
  /** Screen boxes (canvas CSS px), final (after the edge shift). */
  origBox: Box; lensBox: Box;
  /** Original centre and its sway half-extents (each ≥ swayMinReachPx). */
  c0: Pt; ha: number; hc: number;
  /** Lens centre. */
  c: Pt;
  /** The original's ray end: where the lens's rays start, and its swing pivot. */
  pivot: Pt;
  /** Ray unit direction, its normal (d.y, −d.x), and the label's facing. */
  d: Pt; n: Pt; dir: 1 | -1;
  /** Matching spots, screen coords, same length. */
  from: Pt[]; to: Pt[];
  textOnly: boolean;
}

const offsetBox = (b: Box, dx: number, dy: number): Box => ({ minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy });
const unionBox = (a: Box | null, b: Box): Box => a === null ? b
  : { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY) };
const clamp1 = (v: number): number => Math.max(-1, Math.min(1, v));
const overlap = (a: Box, b: Box): boolean => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

/** The level shift that keeps box `b` 4 px inside `canvas` (spec §2): per
 *  axis, back inside the margin; a box wider than the canvas aligns its near
 *  end (by `dir`) horizontally, its top vertically. [0, 0] when already inside. */
function keepInside(b: Box, dir: 1 | -1, canvas: { x?: number; y?: number; w: number; h: number }): Pt {
  const fit = (min: number, max: number, a: number, z: number, alignMin: boolean): number => {
    if (max - min > z - a) return alignMin ? a - min : z - max;
    return min < a ? a - min : max > z ? z - max : 0;
  };
  const x0 = (canvas.x ?? 0) + EDGE_MARGIN_PX, x1 = (canvas.x ?? 0) + canvas.w - EDGE_MARGIN_PX;
  const y0 = (canvas.y ?? 0) + EDGE_MARGIN_PX, y1 = (canvas.y ?? 0) + canvas.h - EDGE_MARGIN_PX;
  return [fit(b.minX, b.maxX, x0, x1, dir > 0), fit(b.minY, b.maxY, y0, y1, true)];
}

/** The shift t ≥ 0 along the unit d at which `b`, moved by d·t, no longer
 *  overlaps `a` (both relative to the same origin): per axis with
 *  |d_axis| ≥ 0.05 the shift that separates them on that axis, the least of
 *  those. 0 when they already don't overlap. */
export function clearance(a: Box, b: Box, d: Pt): number {
  if (!overlap(a, b)) return 0;
  let t = Infinity;
  const axis = (dc: number, aMin: number, aMax: number, bMin: number, bMax: number): void => {
    if (Math.abs(dc) < AXIS_EPS) return;
    const s = dc > 0 ? (aMax - bMin) / dc : (bMax - aMin) / -dc;
    t = Math.min(t, Math.max(0, s));
  };
  axis(d[0], a.minX, a.maxX, b.minX, b.maxX);
  axis(d[1], a.minY, a.maxY, b.minY, b.maxY);
  return Number.isFinite(t) ? t : 0;
}

/** Spots on a leaf's rim (spec §3), offset by (ox, oy): the tip, then the
 *  (top, bottom) border pair at axis fraction u = φ^(−k), k = 1 … perEdge − 1 —
 *  dense near the petiole, sparse toward the tip. */
export function rimSpots(leaf: Leaf, ox: number, oy: number, perEdge: number): Pt[] {
  const tip = leafRim(leaf, 1);
  const out: Pt[] = [[ox + (tip.top[0] + tip.bottom[0]) / 2, oy + (tip.top[1] + tip.bottom[1]) / 2]];
  for (let k = 1; k < perEdge; k++) {
    const r = leafRim(leaf, Math.pow(PHI, -k));
    out.push([ox + r.top[0], oy + r.top[1]], [ox + r.bottom[0], oy + r.bottom[1]]);
  }
  return out;
}

/** Spots on a text box (spec §3): the (top, bottom) pair at
 *  x = near + dir·w·φ^(−k), k = 0 … min(perEdge, 6) − 1, then the near-end pair. */
export function boxSpots(box: Box, dir: 1 | -1, perEdge: number): Pt[] {
  const w = box.maxX - box.minX;
  const near = dir > 0 ? box.minX : box.maxX;
  const out: Pt[] = [];
  for (let k = 0; k < Math.min(perEdge, 6); k++) {
    const x = near + dir * w * Math.pow(PHI, -k);
    out.push([x, box.minY], [x, box.maxY]);
  }
  out.push([near, box.minY], [near, box.maxY]);
  return out;
}

// Rim spots in text-anchor coordinates, per (perEdge, the whole leaf): the key
// is the leaf's every field — its shape and slots included — so no stale spots.
const rimMemo = new Map<string, Pt[]>();
function cachedRim(leaf: Leaf, ox: number, oy: number, perEdge: number): Pt[] {
  const k = `${perEdge}|${JSON.stringify(leaf)}`;
  let local = rimMemo.get(k);
  if (!local) {
    if (rimMemo.size >= 256) rimMemo.clear();
    local = rimSpots(leaf, 0, 0, perEdge);
    rimMemo.set(k, local);
  }
  return local.map(([x, y]) => [x + ox, y + oy]);
}

/** Whether a picture lief is already at its lens's size (founder, 19 November
 *  2026): its lens picture would be no larger than its picture at rest. Its
 *  lens is then its name alone, as an ordinary file lief laid over the
 *  picture (no copy of the picture over itself). False for anything else. */
export function pictureAtLensSize(lp: LabelLike, px: number, cl: StylingConfig["cursorLight"], picOf: PictureBoxOf | undefined, viewShort: number): boolean {
  const rest = picOf?.(lp, px, false);
  if (!rest) return false;
  const lens = picOf!(lp, lensPxOf(px, cl, lp.kind === "lief"), { viewShort, restPx: px });
  return !!lens && Math.max(lens.w, lens.h) <= Math.max(rest.w, rest.h) + 0.5;
}

/** The projection of a lensed label or envelope file (null for a stem, or a
 *  file while envelope files take no lens). `canvas` is the light canvas's
 *  rect in the target's coordinates (skeleton canvas CSS px); the lens is
 *  kept 4 px inside it. `picOf` (the renderer's picture box): a media lief's
 *  lens is its picture at pictures.lensPx (capped by the canvas), its name in a band under
 *  it (spec 2026-10-29 §3); absent → text liefs. */
export function projectionLayout(t: LightTarget, styling: StylingConfig, measure: LabelMeasure,
  canvas: { x?: number; y?: number; w: number; h: number }, picOf?: PictureBoxOf, forcePx?: number): ProjectionLayout | null {
  if (t.kind === "stem" || !isStencilable(t, styling)) return null;
  const cl = styling.cursorLight;
  const perEdge = Math.max(1, Math.round(cl.raysPerEdge));
  const lp = t.kind === "label" ? t.item.lp : t.lp;
  const m = measure(lp);
  const px = t.kind === "label" ? t.item.px : 0;
  const rx = t.kind === "label" ? t.item.rayEndX : t.ax;
  const ry = t.kind === "label" ? t.item.rayEndY : t.ay;

  // The lens's size and leaf (spec §2): the theme's look with icons and readout
  // on, and the lens's own picture (with its name band) for a picture lief.
  const viewShort = Math.min(canvas.w, canvas.h);
  // A picture already at its lens's size: the lens is its name as a file lief
  // (no picture), no larger than the text lens's ceiling, laid over it.
  const plain = t.kind === "label" && pictureAtLensSize(lp, px, cl, picOf, viewShort);
  const lief = lp.kind === "lief";
  const wanted = forcePx ?? lensPxOf(px, cl, lief);
  const lpx = plain ? Math.min(wanted, lensCeilingFor(cl, lief)) : wanted;
  const lensLook = { ...styling.look, icons: true, readout: true, lens: true };
  const place = leaflessLabel(lp.kind) ? null : leafPlacement(lp, lpx, styling.leaf, measure, lensLook, plain ? null : picOf?.(lp, lpx, { viewShort, restPx: px }));
  const leaf = place?.leaf ?? null;
  // A picture lief's name is its lens's band (never beside it), and the main pass prints none.
  const picture = leaf?.shape === "picture";
  const dir: 1 | -1 = leaf ? leaf.dir : lp.anchorH === "right" ? -1 : 1;

  // The ray direction.
  let d: Pt;
  if (t.kind === "label") d = [t.item.rayUx, t.item.rayUy];
  else {
    const dx = lp.anchorX - lp.nodeX, dy = lp.anchorY - lp.nodeY, len = Math.hypot(dx, dy);
    d = len > 0 ? [dx / len, dy / len] : [dir, 0];
  }
  const n: Pt = [d[1], -d[0]];

  // What the main pass paints of the original (spec §1).
  const leafDrawn = t.kind === "label" && t.leaf !== null && !t.undrawn && px >= 1;
  const textDrawn = t.kind === "label" && t.leaf?.shape !== "picture" && textIsDrawn(t.item, styling) && !t.item.culled && (t.item.textAlpha ?? 1) > 0 && px >= 1;
  let origBox: Box | null = null;
  let origText: Box | null = null;
  if (t.kind === "label") {
    if (leafDrawn) origBox = offsetBox(leafBounds(t.leaf!), t.item.sx, t.item.sy);
    if (textDrawn) { origText = offsetBox(labelTextBox(t.leaf ? leafTextView(lp) : lp, px, m), t.item.sx, t.item.sy); origBox = unionBox(origBox, origText); }
  }
  const painted = origBox !== null;
  const A: Box = origBox ?? { minX: rx, maxX: rx, minY: ry, maxY: ry };

  // The lens's text anchor relative to its ray end, and its box there.
  let tdx: number, tdy: number;
  if (place) { tdx = place.textDx; tdy = place.textDy; }
  else if (t.kind === "label" && px > 0) { tdx = (t.item.sx - rx) * lpx / px; tdy = (t.item.sy - ry) * lpx / px; }
  else { tdx = 0; tdy = 0; } // the main pass's leafless offset
  const lensText = offsetBox(labelTextBox(leaf ? leafTextView(lp) : lp, lpx, m), tdx, tdy);
  const B0 = !leaf ? lensText : picture ? offsetBox(leafBounds(leaf), tdx, tdy) : unionBox(offsetBox(leafBounds(leaf), tdx, tdy), lensText);

  // Placement: out along d past clearance plus the gap, then shifted level inside the canvas.
  const D = clearance(offsetBox(A, -rx, -ry), B0, d) + cl.lensGapPx;
  let ex = rx + d[0] * D, ey = ry + d[1] * D;
  if (plain) {
    // Over the picture: centred on its part in view, at that part's foot.
    const cx0 = canvas.x ?? 0, cy0 = canvas.y ?? 0;
    const vx0 = Math.max(A.minX, cx0), vx1 = Math.min(A.maxX, cx0 + canvas.w), vy1 = Math.min(A.maxY, cy0 + canvas.h);
    ex = (vx0 + vx1) / 2 - (B0.minX + B0.maxX) / 2;
    ey = vy1 - 0.6 * lpx - B0.maxY;
  }
  const [fx, fy] = keepInside(offsetBox(B0, ex, ey), dir, canvas);
  ex += fx; ey += fy;
  const lensBox = offsetBox(B0, ex, ey);
  const sx = ex + tdx, sy = ey + tdy;

  // The lens item.
  // An envelope file takes fileNameColor(styling.leaf, lp.color): the main pass's agent tint (agentLabel) is not reachable from the light target.
  const base: LeafLabel = t.kind === "label" ? { ...t.item }
    : { lp, weight: 0, sx, sy, rayEndX: ex, rayEndY: ey, rayUx: d[0], rayUy: d[1], rayWidthPx: 0, rayAlpha: 0,
        fontPx: 0, px: 0, alpha: 1, color: lp.kind === "meristem" ? lp.color : fileNameColor(styling.leaf, lp.color), textAllowed: true, selected: false };
  delete base.culled;
  const item: LeafLabel = {
    ...base, sx, sy, rayEndX: ex, rayEndY: ey, px: lpx, fontPx: Math.max(1, Math.round(lpx)),
    alpha: 1, textAllowed: true, textAlpha: 1, rayAlpha: 0, lens: true,
  };

  // Matching spots (spec §3): one rule for both, chosen by what the original paints.
  const rimRule = leafDrawn && leaf !== null;
  const boxRule = !rimRule && painted;
  let to: Pt[];
  if (rimRule || (!painted && leaf)) to = cachedRim(leaf!, sx, sy, perEdge);
  else to = boxSpots(lensText.minX === lensText.maxX ? lensBox : offsetBox(lensText, ex, ey), dir, perEdge);
  let from: Pt[];
  if (rimRule && t.kind === "label") from = cachedRim(t.leaf!, t.item.sx, t.item.sy, perEdge);
  else if (boxRule) from = boxSpots(origText ?? A, dir, perEdge);
  else from = to.map((): Pt => [rx, ry]);

  const w = A.maxX - A.minX, h = A.maxY - A.minY;
  return {
    id: t.id, item, leaf, lensPx: lpx, restPx: px, origBox: A, lensBox,
    c0: [(A.minX + A.maxX) / 2, (A.minY + A.maxY) / 2],
    ha: Math.max(cl.swayMinReachPx, (w * Math.abs(d[0]) + h * Math.abs(d[1])) / 2),
    hc: Math.max(cl.swayMinReachPx, (w * Math.abs(n[0]) + h * Math.abs(n[1])) / 2),
    c: [(lensBox.minX + lensBox.maxX) / 2, (lensBox.minY + lensBox.maxY) / 2],
    pivot: [rx, ry], d, n, dir, from, to, textOnly: leaf === null, plain,
  };
}

/** Where the cursor sits relative to the original (spec "Cursor coordinates"):
 *  along and across its ray, each normalised by its half-extent and clamped to ±1. */
export function sway(L: ProjectionLayout, cursor: { x: number; y: number }): { along: number; across: number } {
  const vx = cursor.x - L.c0[0], vy = cursor.y - L.c0[1];
  return {
    along: clamp1((vx * L.d[0] + vy * L.d[1]) / L.ha),
    across: clamp1((vx * L.n[0] + vy * L.n[1]) / L.hc),
  };
}

/** The inverse of `sway`: the screen point whose sway is `at` (x along, y across), for |at| <= 1. */
export function swayPoint(L: ProjectionLayout, at: { x: number; y: number }): { x: number; y: number } {
  const a = at.x * L.ha, b = at.y * L.hc;
  return { x: L.c0[0] + a * L.d[0] + b * L.n[0], y: L.c0[1] + a * L.d[1] + b * L.n[1] };
}

const rot = (v: Pt, a: number): Pt => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];

/** The lens swings ("swing" motion): its ray end turns θ = lensArcDeg × across
 *  about the pivot (the original's ray end) and the whole lens translates by
 *  that move — level, never rotated — then is kept 4 px inside the canvas.
 *  Should the swung lens overlap the original, θ is halved (up to 4 times),
 *  else the lens stays. Pure: a new layout; θ = 0 returns an equal one. */
export function swingLens(L: ProjectionLayout, s: { along: number; across: number }, cl: CursorLightStyling,
  canvas: { x?: number; y?: number; w: number; h: number }): ProjectionLayout {
  const th = (cl.lensArcDeg * Math.PI / 180) * s.across;
  const [px, py] = L.pivot;
  const v: Pt = [L.item.rayEndX - px, L.item.rayEndY - py];
  for (let k = 0; k <= 4 && th !== 0; k++) {
    const r = rot(v, th / Math.pow(2, k));
    let dx = r[0] - v[0], dy = r[1] - v[1];
    const [fx, fy] = keepInside(offsetBox(L.lensBox, dx, dy), L.dir, canvas);
    dx += fx; dy += fy;
    const lensBox = offsetBox(L.lensBox, dx, dy);
    if (overlap(L.origBox, lensBox)) continue;
    return {
      ...L,
      item: { ...L.item, sx: L.item.sx + dx, sy: L.item.sy + dy, rayEndX: L.item.rayEndX + dx, rayEndY: L.item.rayEndY + dy },
      lensBox, c: [L.c[0] + dx, L.c[1] + dy],
      to: L.to.map(([x, y]): Pt => [x + dx, y + dy]),
    };
  }
  return { ...L };
}

/** The centre of an echo, its scale and alpha. */
export interface EchoPlace { x: number; y: number; scale: number; alpha: number }

/** The echoes (spec §4), far → near per side: off the label's level line at
 *  an angle that swings with `along`, clear of the lens box, φ^(−i/2) scaled. */
export function echoPlaces(L: ProjectionLayout, s: { along: number; across: number }, cursor: { x: number; y: number },
  echoW: number, echoH: number, cl: CursorLightStyling, I: number, ramp: number): EchoPlace[] {
  const count = Math.max(0, Math.round(L.item.lp.kind === "meristem" ? cl.echoCountFolder : cl.echoCountLief));
  if (count === 0) return [];
  const thDeg = cl.echoFollow ? cl.echoSwingMinDeg + (cl.echoSwingMaxDeg - cl.echoSwingMinDeg) * (s.along + 1) / 2 : cl.echoAngleDeg;
  const th = (thDeg * Math.PI) / 180;
  const base: Pt = [L.dir, 0];
  const up = rot(base, -L.dir * th), down = rot(base, L.dir * th);
  let dirs: Pt[];
  if (cl.echoSides === "both") dirs = [up, down];
  else if (cl.echoSides === "one") dirs = [up];
  else dirs = [(up[0] * (cursor.x - L.c[0]) + up[1] * (cursor.y - L.c[1])) < 0 ? up : down];
  const bw = L.lensBox.maxX - L.lensBox.minX, bh = L.lensBox.maxY - L.lensBox.minY;
  const out: EchoPlace[] = [];
  for (const e of dirs) {
    const h = Math.min(
      Math.abs(e[0]) > AXIS_EPS ? (bw + echoW) / 2 / Math.abs(e[0]) : Infinity,
      Math.abs(e[1]) > AXIS_EPS ? (bh + echoH) / 2 / Math.abs(e[1]) : Infinity,
    );
    for (let i = count; i >= 1; i--) {
      const dist = h + cl.echoFirstEm * L.lensPx + cl.echoSpacingEm * L.lensPx * (i - 1);
      out.push({
        x: L.c[0] + e[0] * dist, y: L.c[1] + e[1] * dist,
        scale: Math.pow(PHI, -i / 2), alpha: 0.55 * Math.pow(0.6, i - 1) * I * ramp,
      });
    }
  }
  return out;
}

/** One projection ray: a quadratic p0 → p1 bowed through ctrl, then a
 *  carry-through from p1 to `through` (null when it has no length). */
export interface RayPath { p0: Pt; ctrl: Pt; p1: Pt; through: Pt | null; alpha: number }

/** The projection rays (spec §3), one per matching spot; [] when rays are off.
 *  "sway": bowed by raySwayPx × across, the carry-through swung by
 *  raySwingDeg × along. "swing" (the lens moves instead): straight — ctrl the
 *  midpoint, the carry-through continuing p0 → p1. */
export function rayPaths(L: ProjectionLayout, s: { along: number; across: number }, cl: CursorLightStyling, I: number, ramp: number): RayPath[] {
  if (!cl.rays) return [];
  const alpha = cl.rayStrength * I * ramp;
  const swayMode = cl.projectionMotion === "sway";
  const bow = swayMode ? cl.raySwayPx * s.across : 0;
  const swing = swayMode ? (cl.raySwingDeg * s.along * Math.PI) / 180 : 0;
  const out: RayPath[] = [];
  for (let i = 0; i < L.from.length; i++) {
    const p0 = L.from[i]!, p1 = L.to[i]!;
    const ctrl: Pt = [(p0[0] + p1[0]) / 2 + L.n[0] * bow, (p0[1] + p1[1]) / 2 + L.n[1] * bow];
    const side = Math.sign((p1[0] - L.c[0]) * L.n[0] + (p1[1] - L.c[1]) * L.n[1]) || 1;
    const len = cl.rayThroughPx * (1 + 0.45 * s.across * side);
    let through: Pt | null = null;
    if (len > 0) {
      // The end tangent (p1 − ctrl): along p1 − p0 when the ray is straight.
      const tx = p1[0] - ctrl[0], ty = p1[1] - ctrl[1], tl = Math.hypot(tx, ty);
      const u = rot(tl > 0 ? [tx / tl, ty / tl] : L.d, swing);
      through = [p1[0] + u[0] * len, p1[1] + u[1] * len];
    }
    out.push({ p0, ctrl, p1, through, alpha });
  }
  return out;
}
