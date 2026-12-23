// The selected item's glow (spec 2026-11-24-held-lens-design.md, item 9): the
// yellow selection glow in the shape of the held lens (or, an item already
// past a held lens, of the item itself), drawn on the light canvas; grown off
// the shape and soft (spec 2026-11-25-explorer-refinements-design.md, goal
// 10). Its breathing is a slow alpha on the glow alone; the main canvas is
// never redrawn for it.
//
// The soft falloff is built from plain fills and strokes, never a shadow or a
// filter (the Safari 15.6 web view must draw it): rings of the grown shape,
// outermost first, each at the alpha that makes their stack follow a blurred
// edge. They are composed once per shape, size, grow, blur, colour and dpr
// into a sprite (the lens's sprite store, its eviction); each frame only blits
// it at the breath's alpha.
import { traceLeaf, type Box, type Leaf } from "./leaf.ts";
import type { SpriteStore, StencilSprite } from "./stencil-sprite.ts";

/** One breath, in and out (ms): 1.6 s each way. */
const BREATH_MS = 3200;
const GLOW_MIN = 0.55;
const GLOW_MAX = 0.9;

/** The glow's alpha at `tMs`: a triangle wave 0.55 → 0.9 → 0.55 over one
 *  breath; held at 0.9 under reduced motion. */
export function glowAlpha(tMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return GLOW_MAX;
  const half = BREATH_MS / 2;
  const p = ((tMs % BREATH_MS) + BREATH_MS) % BREATH_MS;
  const k = p <= half ? p / half : (BREATH_MS - p) / half;
  return GLOW_MIN + (GLOW_MAX - GLOW_MIN) * k;
}

/** The path the glow follows, offset by (sx, sy): the leaf's own outline when
 *  there is one, else `box` (in the same coordinates as the leaf) as a rounded
 *  rectangle with ends of half its height. */
export function traceGlowShape(ctx: CanvasRenderingContext2D, leaf: Leaf | null, box: Box, sx: number, sy: number): void {
  if (leaf) { traceLeaf(ctx, leaf, sx, sy); return; }
  const x = sx + box.minX, y = sy + box.minY, w = box.maxX - box.minX, h = box.maxY - box.minY;
  const r = Math.max(0, Math.min(h / 2, w / 2));
  if (typeof ctx.roundRect === "function") { ctx.roundRect(x, y, w, h, r); return; }
  // No roundRect: the same rectangle from arcs.
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The glow's shape grown by `grow` px on every side, offset by (sx, sy), in
 *  the context's current fill colour and shadow: the shape filled, then (grow
 *  > 0) its outline stroked 2 × grow wide with round joins, which is the shape
 *  with its outline pushed out by `grow` everywhere. */
export function paintGrownShape(ctx: CanvasRenderingContext2D, leaf: Leaf | null, box: Box, sx: number, sy: number, grow: number): void {
  ctx.beginPath();
  traceGlowShape(ctx, leaf, box, sx, sy);
  ctx.fill();
  if (!(grow > 0)) return;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 2 * grow;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** How far the glow reaches past the shape (CSS px): the grown edge, then
 *  three of the blur's standard deviations (half the blur) beyond it. */
export function glowReach(grow: number, blur: number): number {
  return Math.max(0, grow) + 1.5 * Math.max(0, blur);
}

/** erfc(x), to 1.5e-7 (Abramowitz & Stegun 7.1.26). */
function erfc(x: number): number {
  const z = Math.abs(x), t = 1 / (1 + 0.3275911 * z);
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z);
  return x >= 0 ? y : 2 - y;
}

/** The glow's strength `d` CSS px out from the shape, 0 … 1: the grown
 *  shape's edge blurred (a Gaussian of σ = blur / 2, as a canvas shadow
 *  of that blur); a hard edge at `grow` when blur is 0. */
export function glowProfile(d: number, grow: number, blur: number): number {
  const sigma = Math.max(0, blur) / 2;
  if (!(sigma > 0)) return d <= grow ? 1 : 0;
  return 0.5 * erfc((d - grow) / (sigma * Math.SQRT2));
}

/** At most this many rings (a cached sprite: the cost is paid once). */
const GLOW_RINGS_MAX = 48;
/** About one ring per this many device px of reach. */
const GLOW_RING_DEVICE_PX = 1.5;

/** The rings that stack to the profile × `peak`, outermost first: ring j is
 *  the shape grown by `r`, at alpha `a`; the band between two radii is under
 *  every ring at least that wide, so its alpha is 1 − Π(1 − a) over them. */
export function glowRings(grow: number, blur: number, peak: number, devicePx: number): { r: number; a: number }[] {
  const reach = glowReach(grow, blur);
  if (!(reach > 0) || !(peak > 0)) return [];
  const count = Math.min(GLOW_RINGS_MAX, Math.max(1, Math.ceil((reach * devicePx) / GLOW_RING_DEVICE_PX)));
  const out: { r: number; a: number }[] = [];
  let prev = 0; // the alpha already laid by the wider rings
  for (let j = count; j >= 1; j--) {
    const r = (reach * j) / count;
    const v = Math.min(1, peak * glowProfile(reach * (j - 0.5) / count, grow, blur));
    // What this ring adds over the rings outside it.
    const a = v <= prev ? 0 : 1 - prev >= 1e-6 ? 1 - (1 - v) / (1 - prev) : 0;
    if (a > 0) { out.push({ r, a: Math.min(1, a) }); prev = 1 - (1 - prev) * (1 - Math.min(1, a)); }
  }
  return out;
}

/** The glow painted as rings about the shape offset by (sx, sy), in `color`,
 *  its strength `peak` × the profile, cut out of the shape itself (clipped to
 *  `area` minus the shape, even-odd) so it lies around the shape, never on it. */
export function paintGlowRings(ctx: CanvasRenderingContext2D, leaf: Leaf | null, box: Box, sx: number, sy: number,
  grow: number, blur: number, color: string, peak: number, devicePx: number, area: Box): void {
  const rings = glowRings(grow, blur, peak, devicePx);
  if (rings.length === 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.minX, area.minY, area.maxX - area.minX, area.maxY - area.minY);
  traceGlowShape(ctx, leaf, box, sx, sy);
  ctx.clip("evenodd");
  ctx.fillStyle = color;
  for (const { r, a } of rings) {
    ctx.globalAlpha = a;
    paintGrownShape(ctx, leaf, box, sx, sy, r);
  }
  ctx.restore();
}

/** A glow sprite past this many device px is composed at a lower resolution
 *  (it is soft: the loss does not show), so it always fits the store. */
const GLOW_SPRITE_MAX_PX = 1_000_000;

/** The glow about a shape (item-relative: `leaf`, else `box` as a rounded
 *  box), composed once per shape, grow, blur, colour and dpr into `store`;
 *  null when it reaches nowhere or there is no surface (no DOM). Its (x, y,
 *  w, h) are relative to the item's anchor, as a lens sprite's. */
export function glowSprite(store: SpriteStore, leaf: Leaf | null, box: Box, grow: number, blur: number, color: string, dpr: number): StencilSprite | null {
  const reach = glowReach(grow, blur);
  if (!(reach > 0)) return null;
  const bounds: Box = { minX: box.minX - reach, maxX: box.maxX + reach, minY: box.minY - reach, maxY: box.maxY + reach };
  const area = (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY);
  const spriteDpr = area * dpr * dpr > GLOW_SPRITE_MAX_PX ? Math.sqrt(GLOW_SPRITE_MAX_PX / area) : dpr;
  const shape = leaf ? JSON.stringify(leaf) : `${box.minX},${box.minY},${box.maxX},${box.maxY}`;
  const key = `glow|${shape}|${grow}|${blur}|${color}|${spriteDpr}`;
  return store.get(key, bounds, spriteDpr, (ctx) => paintGlowRings(ctx, leaf, box, 0, 0, grow, blur, color, 1, spriteDpr, bounds));
}
