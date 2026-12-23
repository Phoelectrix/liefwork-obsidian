// viewer/src/light-overlay.ts
// The cursor light's overlay (spec 2026-10-22-cursor-light-design.md §3–§4,
// the lens as a light projection: spec 2026-10-25-light-projection-design.md):
// its own canvas over the skeleton, in the same motion layer and coordinates.
// Per frame: ask the skeleton what is drawn near the cursor (litNear), step
// the light's state, then draw stem pools → glows → the pulses along a
// hovered or selected folder's own stem (branch-pulse.ts) → the held items
// shown by themselves (the selected one's glow and its cover, dark on white:
// spec 2026-11-25-explorer-refinements-design.md, goals 9–10) → per lensed
// target its projection rays → echoes (far → near) → the lens → crystal
// outlines → its path. Then the held lenses (spec 2026-11-24-held-lens-design.md):
// a found and a selected item lensed by block id, with or without the cursor,
// the selected one inside its shaped glow, with no echoes (goal 8). The
// selected item is shown by one of the two, never both (spec
// 2026-11-26-further-refinements-design.md, goals 4–8): itself inverted when
// drawn at selectedLensBelowPx or more, else its lens, inverted too; the
// pointer on it draws no lens, only its echoes about where it is shown. So no
// pulse or cover ever lies over a lens. The main canvas is never redrawn for
// the light; the lens, the selected lens, echoes and the selected glow are
// cached sprites, so only the rays and outlines are stroked live (and the
// selected item's own cover).
import { createCursorLight, glowIntensity, type LightFrame } from "./cursor-light.ts";
import { drawPulsePair, MIN_PULSE_STEM_PX, visibleLength, type PulseStem } from "./branch-pulse.ts";
import { drawLeafLabels, fillLeafText, isFileLief, liefHue, nameFit, nameFontPx, namePips, paintLiefIcon, paintLiefReadout, READOUT_OPACITY } from "./leaf-draw.ts";
import type { Pip } from "./agent-pips.ts";
import { fileNameColor, labelTextBox, leafBounds, leafGeometry, readoutLines, traceLeaf, type Box, type LabelMeasure, type Leaf } from "./leaf.ts";
import { labelFont, labelFontSpec } from "./fonts.ts";
import { createLabelMeasure } from "./label-measure-cache.ts";
import { glowAlpha, glowSprite, paintGlowRings, traceGlowShape } from "./held-glow.ts";
import { luminance } from "./stem-names.ts";
import { fitLine, fitPath, heldLensPx, lensPx, pathPx, selectedNameShown, selectedShowsItself } from "./light-lens.ts";
import { echoPlaces, isStencilable, pictureAtLensSize, projectionLayout, rayPaths, sway, swayPoint, swingLens, textIsDrawn, type ProjectionLayout, type RayPath } from "./light-projection.ts";
// Moved to light-projection.ts; re-exported for existing callers.
export { isStencilable, textIsDrawn };
import { echoSize, echoSprite, lensPaintOptions, lensSprite, lensStyling, lookId, type LensPictures } from "./light-sprites.ts";
import { pictureKeyOf, type PictureAsk, type PictureBoxOf, type PictureSource } from "./pictures.ts";
import type { LightTarget, LightFileTarget, LightLabelTarget } from "./skeleton-canvas.ts";
import { createSpriteStore, domSurface, type SpriteStore, type SurfaceFactory } from "./stencil-sprite.ts";
import { parseHexColor, type StylingConfig } from "./styling.ts";
import { bandPath } from "./wood-path.ts";

export type Lit = LightTarget & { stencilable: boolean; glowable: boolean };

/** What one light frame drew: the pointer's light, then (`held`, `shapedGlows`) the held lenses. */
export interface LightCounts {
  pools: number; glows: number; rays: number; echoes: number; lenses: number; outlines: number; paths: number; captions: number;
  /** Held lenses drawn, selected glows (around a held lens or on an item past
   *  one), the white borders of selected items past a lens (the cover off),
   *  and selected items drawn inverted in their own place. (A hovered item
   *  past a lens draws its echoes alone: counted in `echoes`.) */
  held: number; shapedGlows: number; borders: number; inverted: number;
  /** Pulses drawn along held or hovered folders' stems (two per stem and role). */
  pulses: number;
}
/** What drawLightFrame draws: the pointer's light alone. */
export type PointerCounts = Omit<LightCounts, "held" | "shapedGlows" | "borders" | "inverted" | "pulses">;

/** The light's colour: its own, else the palette's lief accent. */
export function lightColorOf(styling: StylingConfig): string {
  return styling.cursorLight.lightColor || styling.fileLiefColor;
}

/** Hover pointers only, with no button held (a held button is a pan). */
export function acceptsLightPointer(e: { pointerType: string; buttons: number }): boolean {
  return e.pointerType !== "touch" && e.buttons === 0;
}

/** A ray's two strokes: wide and soft under fine (spec §3). */
const RAY_STROKES: readonly (readonly [number, number])[] = [[3, 0.28], [0.7, 1]];

/** One projection ray (spec §3): the quadratic p0 → p1 along a light
 *  gradient (a → 0.22a → 0.6a), then its carry-through fading 0.6a → 0. */
function strokeRay(ctx: CanvasRenderingContext2D, ray: RayPath, rgba: (a: number) => string): void {
  const [x0, y0] = ray.p0, [cx, cy] = ray.ctrl, [x1, y1] = ray.p1, a = ray.alpha;
  const gr = ctx.createLinearGradient(x0, y0, x1, y1);
  gr.addColorStop(0, rgba(a));
  gr.addColorStop(0.5, rgba(0.22 * a));
  gr.addColorStop(1, rgba(0.6 * a));
  ctx.strokeStyle = gr;
  for (const [w, k] of RAY_STROKES) {
    ctx.globalAlpha = k;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }
  if (!ray.through) return;
  const [x2, y2] = ray.through;
  const g2 = ctx.createLinearGradient(x1, y1, x2, y2);
  g2.addColorStop(0, rgba(0.6 * a));
  g2.addColorStop(1, rgba(0));
  ctx.strokeStyle = g2;
  for (const [w, k] of RAY_STROKES) {
    ctx.globalAlpha = k;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
}

export function drawLightFrame(
  ctx: CanvasRenderingContext2D, frame: LightFrame<Lit>, view: { tx: number; ty: number; scale: number },
  dpr: number, styling: StylingConfig, sprites: SpriteStore, measure: LabelMeasure, pathOf?: (blockId: string) => string[],
  /** Where this canvas's top-left sits in the skeleton canvas's CSS px: the
   *  overscan margin when the light canvas covers only the visible viewport. */
  origin: { x: number; y: number } = { x: 0, y: 0 },
  /** The renderer's pictures: a picture lief's lens is its magnified picture with its name. */
  pics?: LensPictures,
  /** A host-supplied line under the lensed node's lens (null → none). */
  captionOf?: (blockId: string) => string | null,
  /** Drawn after the pools and glows, under the pointer's lenses (the
   *  overlay's pulses and the selected item's cover); it sets its own
   *  transform. Called with no cursor too. */
  under?: () => void,
  /** A target whose lens is not drawn but whose echoes are, centred here (the
   *  pointer on the selected item: spec 2026-11-26-further-refinements-design.md,
   *  goal 8); null → its lens as usual. */
  echoesAt?: (id: string) => { x: number; y: number } | null,
): PointerCounts {
  const n: PointerCounts = { pools: 0, glows: 0, rays: 0, echoes: 0, lenses: 0, outlines: 0, paths: 0, captions: 0 };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const cursor = frame.cursor;
  if (!cursor) { under?.(); return n; }
  const cl = styling.cursorLight;
  const light = lightColorOf(styling);
  const [r, g, b] = parseHexColor(cl.stemLightColor || light); // the stem pools
  // Everything below is in the skeleton canvas's CSS px; shift by the origin.
  const ox = -origin.x * dpr, oy = -origin.y * dpr;

  // 1. Stem pools: the stem in light, clipped to a soft disc (world space) —
  // the wood's outer outline filled, or (a wood-off plant) the line re-stroked.
  ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, view.tx * dpr + ox, view.ty * dpr + oy);
  const cwx = (cursor.x - view.tx) / view.scale, cwy = (cursor.y - view.ty) / view.scale;
  for (const { target, I } of frame.glows) {
    if (target.kind !== "stem") continue;
    if (target.whole) {
      // The branch lit whole: its wood in the light colour, no falloff. The
      // bands nest inside the outer outline, so filling it alone is the one
      // even layer (the inner ones would stack their alpha).
      const outline = target.wood?.bands[0];
      if (!outline) continue;
      ctx.globalAlpha = I * cl.glowOpacity;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fill(bandPath(outline));
      n.pools++;
      continue;
    }
    const grad = ctx.createRadialGradient(cwx, cwy, 0, cwx, cwy, cl.radiusPx / view.scale);
    grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.globalAlpha = I * cl.glowOpacity;
    const outline = target.wood?.bands[0];
    if (outline) {
      ctx.fillStyle = grad;
      ctx.fill(bandPath(outline));
      n.pools++;
      continue;
    }
    ctx.strokeStyle = grad;
    ctx.lineWidth = (target.widthPx + 2) / view.scale;
    ctx.lineCap = "round";
    ctx.stroke(target.path);
    n.pools++;
  }

  // 2. Glows: the leaf in light at I × glowOpacity, the text in light at I (screen space).
  ctx.setTransform(dpr, 0, 0, dpr, ox, oy);
  ctx.fillStyle = light;
  let fontKey = "";
  for (const { target, I } of frame.glows) {
    if (target.kind !== "label" || target.undrawn) continue;
    const it = target.item;
    // A file's name keeps its own colour (white, leaf.fileTextColor) in the glow; a folder's takes the light.
    ctx.fillStyle = light;
    if (target.leaf) {
      ctx.globalAlpha = I * cl.glowOpacity;
      ctx.beginPath();
      traceLeaf(ctx, target.leaf, it.sx, it.sy);
      ctx.fill();
    }
    // A picture lief shows no name when lit: only its lens does (spec 2026-10-29 §2.3).
    if (nameShows(target, styling)) {
      const { font, fpx } = nameFont(target, styling);
      if (font !== fontKey) { ctx.font = font; fontKey = font; }
      // At the placement's text alpha: a name faded behind a winner is not re-printed over it.
      ctx.globalAlpha = I * (it.textAlpha ?? 1);
      if (it.lp.kind !== "meristem") ctx.fillStyle = fileNameColor(styling.leaf, light);
      fillName(ctx, target, fpx, measure);
    }
    n.glows++;
  }

  if (under) { under(); ctx.globalAlpha = 1; }

  // 3–7. Per lensed target: drawProjection.
  ctx.setTransform(dpr, 0, 0, dpr, ox, oy);
  const env = lensEnv(ctx, dpr, styling, sprites, measure, origin, pics, pathOf, captionOf);
  for (const { target, ramp } of frame.stencils) {
    if (!(ramp > 0)) continue;
    const L0 = projectionLayout(target, styling, measure, env.rect, pics?.picOf);
    if (!L0) continue;
    const I = frame.glows.find((x) => x.target.id === target.id)?.I ?? glowIntensity(target.d, cl.radiusPx);
    const at = echoesAt?.(target.id) ?? null;
    drawProjection(ctx, env, L0, cursor, I, ramp, n, at ? { anchorAt: at } : {});
    if (!at) n.lenses++;
  }
  ctx.globalAlpha = 1;
  return n;
}

/** Whether a label's name is drawn on the main canvas, as the main pass
 *  decides: at or above its kind's text floor (a folder's name down to
 *  meristemTextFloorPx), its text not laddered away, and not a picture lief
 *  (whose name shows only in its lens). */
function nameShows(t: LightLabelTarget, styling: StylingConfig): boolean {
  const it = t.item;
  const floorPx = it.lp.kind === "meristem" ? styling.leaf.meristemTextFloorPx : styling.leaf.textFloorPx;
  return it.fontPx >= floorPx && textIsDrawn(it, styling) && t.leaf?.shape !== "picture";
}

/** A label's name font as the main pass draws it: its face, at its drawn size. */
function nameFont(t: LightLabelTarget, styling: StylingConfig): { font: string; fpx: number } {
  const spec = labelFontSpec(t.item.lp, styling), fpx = nameFontPx(t.item, t.leaf !== null);
  return { font: labelFont(spec.weight, fpx, spec.italic, spec.family), fpx };
}

/** A label's name at its own place, in the context's font, colour and alpha;
 *  a file lief's held to its lief's width, as the main pass draws it. */
function fillName(ctx: CanvasRenderingContext2D, t: LightLabelTarget, fpx: number, measure: LabelMeasure): void {
  const it = t.item;
  fillLeafText(ctx, it.lp, t.leaf !== null, fpx, it.sx, it.sy, 0, "", t.leaf && isFileLief(t.leaf) ? nameFit(measure(it.lp), it.px) : undefined);
}

/** What drawProjection needs besides the layout: this frame's canvas, look and hosts. */
interface LensEnv {
  styling: StylingConfig; sprites: SpriteStore; measure: LabelMeasure; dpr: number;
  /** The light canvas's rect in the skeleton's CSS px: the lens stays inside it. */
  rect: { x: number; y: number; w: number; h: number };
  pics: LensPictures | undefined;
  light: string; rgba: (a: number) => string;
  pathOf: ((blockId: string) => string[]) | undefined;
  captionOf: ((blockId: string) => string | null) | undefined;
}

function lensEnv(ctx: CanvasRenderingContext2D, dpr: number, styling: StylingConfig, sprites: SpriteStore, measure: LabelMeasure,
  origin: { x: number; y: number }, pics?: LensPictures, pathOf?: (blockId: string) => string[], captionOf?: (blockId: string) => string | null): LensEnv {
  const light = lightColorOf(styling);
  const [r, g, b] = parseHexColor(light);
  const rect = { x: origin.x, y: origin.y, w: ctx.canvas.width / dpr, h: ctx.canvas.height / dpr };
  // The lens's pictures with this frame's view: a hovered picture is capped at 0.9 of its shorter side.
  const picsV: LensPictures | undefined = pics ? { ...pics, viewShort: Math.min(rect.w, rect.h) } : undefined;
  return { styling, sprites, measure, dpr, rect, pics: picsV, light, rgba: (a) => `rgba(${r},${g},${b},${a})`, pathOf, captionOf };
}

/** How drawProjection draws one target, besides its layout. */
interface ProjectionOptions {
  /** Drawn under the lens (the selected lens's glow). */
  beforeLens?: ((L: ProjectionLayout) => void) | undefined;
  /** false: no echoes (the selected lens, which is still: goal 8 of spec
   *  2026-11-25-explorer-refinements-design.md). Default true. */
  echoes?: boolean;
  /** The echoes alone, as if the (undrawn) lens were centred here: the
   *  pointer on the selected item (spec 2026-11-26-further-refinements-design.md,
   *  goal 8) — no lens, rays, outlines, path or caption. */
  anchorAt?: { x: number; y: number };
  /** Draws the lens in place of its sprite; false → the sprite after all
   *  (the selected lens, inverted: goal 6). */
  drawLens?: ((L: ProjectionLayout) => boolean) | undefined;
}

/** A layout moved by (dx, dy), whole: its lens, its spots and its centre. */
function shiftLayout(L: ProjectionLayout, dx: number, dy: number): ProjectionLayout {
  const b = L.lensBox;
  return {
    ...L,
    item: { ...L.item, sx: L.item.sx + dx, sy: L.item.sy + dy, rayEndX: L.item.rayEndX + dx, rayEndY: L.item.rayEndY + dy },
    lensBox: { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy },
    c: [L.c[0] + dx, L.c[1] + dy],
    to: L.to.map(([x, y]): [number, number] => [x + dx, y + dy]),
  };
}

/** The lens's layout as drawn for `point`: "swing" moves it on its arc (a
 *  plain lens rests on its picture: no swing). */
function swungLayout(L0: ProjectionLayout, point: { x: number; y: number }, cl: StylingConfig["cursorLight"], rect: LensEnv["rect"]): ProjectionLayout {
  return cl.projectionMotion === "swing" && !L0.plain ? swingLens(L0, sway(L0, point), cl, rect) : L0;
}

/** One lensed target (spec 2026-10-25 §6), in screen space: its rays, echoes
 *  far → near, the lens sprite at its ramp, the crystal outlines, then (a
 *  folder, showPath) its path above it and the host's caption. The lens is at
 *  the full ramp whatever the placement's text alpha: it is what reveals a
 *  covered, faded or culled name. `point` is the pointer (or, for a held lens,
 *  the point its sway stands for); `o` as ProjectionOptions. */
function drawProjection(ctx: CanvasRenderingContext2D, env: LensEnv, L0: ProjectionLayout, point: { x: number; y: number },
  I: number, ramp: number, n: Pick<LightCounts, "rays" | "echoes" | "outlines" | "paths" | "captions">,
  o: ProjectionOptions = {}): void {
  const { styling, sprites, measure, dpr, rect, light, rgba, pathOf, captionOf } = env;
  const cl = styling.cursorLight;
  const s = sway(L0, point);
  const echoes = o.echoes ?? true;
  const anchor = o.anchorAt;
  // "swing": the lens moves on its arc (the same sprite, at the moved anchor); its echoes and rays follow.
  // (A plain lens rests on its picture: no swing, rays, echoes or outlines.) Anchored: the lens is
  // centred on the anchor instead, still; its echoes still swing with the sway.
  const L = anchor ? shiftLayout(L0, anchor.x - L0.c[0], anchor.y - L0.c[1]) : swungLayout(L0, point, cl, rect);
  const lensPics = L.plain ? undefined : env.pics;
  const box = L.lensBox;

  // Rays, under the lens. A text-only lens has no body to hide them: they
  // are clipped out of its box (the canvas rect minus the box, even-odd).
  const rays = L.plain || anchor ? [] : rayPaths(L, s, cl, I, ramp);
  if (rays.length > 0) {
    if (L.textOnly) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.rect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
      ctx.clip("evenodd");
    }
    ctx.lineCap = "round";
    for (const ray of rays) { strokeRay(ctx, ray, rgba); n.rays++; }
    if (L.textOnly) ctx.restore();
  }

  // Echoes, far → near: one cached glowing title, scaled about each centre.
  const size = echoSize(L, measure);
  const places = L.plain || !echoes ? [] : echoPlaces(L, s, point, size.w, size.h, cl, I, ramp);
  if (places.length > 0) {
    const color = cl.echoColor === "own" ? liefHue(L.item, styling) : light;
    const esp = echoSprite(sprites, L, styling, color, measure, dpr);
    if (esp) {
      for (const p of places) {
        ctx.globalAlpha = p.alpha;
        ctx.drawImage(esp.image, p.x + esp.x * p.scale, p.y + esp.y * p.scale, esp.w * p.scale, esp.h * p.scale);
        n.echoes++;
      }
    }
  }

  if (anchor) return; // the echoes alone

  o.beforeLens?.(L);

  // The lens: drawn by the caller (the selected lens), else its sprite, else
  // (over budget) the lief drawn live, no halo.
  if (!o.drawLens?.(L)) {
    const sp = lensSprite(sprites, L, styling, light, measure, dpr, lensPics);
    if (sp) {
      ctx.globalAlpha = ramp;
      ctx.drawImage(sp.image, L.item.sx + sp.x, L.item.sy + sp.y, sp.w, sp.h);
    } else {
      drawLeafLabels(ctx, [{ ...L.item, alpha: ramp }], lensStyling(styling), lensPaintOptions(measure, dpr, lensPics, L.restPx));
    }
  }

  // Crystal outlines (a body only): the body's path scaled 1 + 0.09j about
  // its centre and shifted j × the glint, away from the cursor.
  const outlines = L.leaf && !L.plain ? Math.max(0, Math.round(cl.outlines)) : 0;
  if (L.leaf && outlines > 0) {
    const gk = -0.6 * cl.glintPx;
    const gx = gk * (s.along * L.d[0] + s.across * L.n[0]), gy = gk * (s.along * L.d[1] + s.across * L.n[1]);
    const lb = leafBounds(L.leaf);
    const cx = (lb.minX + lb.maxX) / 2 + L.item.sx, cy = (lb.minY + lb.maxY) / 2 + L.item.sy;
    ctx.strokeStyle = light;
    for (let j = 1; j <= outlines; j++) {
      const k = 1 + 0.09 * j;
      ctx.save();
      ctx.translate(cx + gx * j, cy + gy * j);
      ctx.scale(k, k);
      ctx.translate(-cx, -cy);
      ctx.lineWidth = 1 / k;
      ctx.globalAlpha = 0.42 * Math.pow(0.6, j - 1) * ramp;
      ctx.beginPath();
      traceLeaf(ctx, L.leaf, L.item.sx, L.item.sy);
      ctx.stroke();
      ctx.restore();
      n.outlines++;
    }
  }

  // The path, above the lens box, at its near edge (by anchorH).
  const lp = L.item.lp;
  let pathBelow: boolean | null = null; // where this lens's path line went (null: none drawn)
  if (cl.showPath && pathOf && lp.kind === "meristem") {
    const names = pathOf(lp.blockId);
    if (names.length > 1) { // one name only repeats the lens text
      const ppx = pathPx(L.lensPx);
      const anchor = lp.anchorH;
      const spec = labelFontSpec({ kind: "lief" }, styling);
      ctx.font = labelFont(spec.weight, ppx, false, spec.family);
      ctx.fillStyle = light;
      ctx.globalAlpha = ramp;
      ctx.textAlign = anchor === "right" ? "right" : anchor === "center" ? "center" : "left";
      ctx.textBaseline = "alphabetic";
      const x = anchor === "right" ? box.maxX : anchor === "center" ? L.c[0] : box.minX;
      // Above the lens, or below it when the lens is pinned to the top margin and the line would leave the canvas.
      const below = box.minY - ppx < rect.y;
      ctx.fillText(fitPath(names, 3 * (box.maxX - box.minX), ppx, measure({ kind: "lief" })), x, below ? box.maxY + ppx : box.minY - 0.3 * ppx);
      pathBelow = below;
      n.paths++;
    }
  }

  // The host's caption: one line below the lens box (above it when below would leave the canvas),
  // in the path's font, colour and anchoring, clamped to the path's width. Independent of showPath and
  // of the lensed kind; it never shares the path line's y.
  const caption = captionOf?.(lp.blockId);
  if (caption) {
    const ppx = pathPx(L.lensPx);
    const anchor = lp.anchorH;
    const spec = labelFontSpec({ kind: "lief" }, styling);
    ctx.font = labelFont(spec.weight, ppx, false, spec.family);
    ctx.fillStyle = light;
    ctx.globalAlpha = ramp;
    ctx.textAlign = anchor === "right" ? "right" : anchor === "center" ? "center" : "left";
    ctx.textBaseline = "alphabetic";
    const x = anchor === "right" ? box.maxX : anchor === "center" ? L.c[0] : box.minX;
    // Below the box, one line further out when the path's line is there too; above it when that
    // would leave the canvas (then clear of a path line drawn above).
    const belowY = box.maxY + ppx + (pathBelow === true ? ppx : 0);
    const y = belowY <= rect.y + rect.h ? belowY : box.minY - 0.3 * ppx - (pathBelow === false ? ppx : 0);
    const text = fitLine(caption, 3 * (box.maxX - box.minX), ppx, measure({ kind: "lief" }));
    ctx.fillText(text, x, y);
    n.captions++;
  }
}

/** A held lens's two roles (spec 2026-11-24-held-lens-design.md): the search
 *  result under the pointer, and the selected item. */
export type HeldRole = "found" | "selected";

/** What a role holds: the block, its world position (for a label too small to
 *  paint), the sway (x along, y across, each -1 … 1; absent → still), and the
 *  target to lens when the skeleton has none for the block. */
export interface HeldSpec { id: string; near?: { x: number; y: number }; at?: { x: number; y: number }; fallback?: LightFileTarget }

/** One held lens to draw this frame. `lensPx` null: the item is already past a
 *  held lens (no lens; a selected one takes its glow on its own shape). `glow`:
 *  the selected glow's breath alpha (0: none). */
export interface HeldDraw {
  role: HeldRole; target: LightLabelTarget | LightFileTarget; lensPx: number | null;
  ramp: number; glow: number; at?: { x: number; y: number };
  /** A selected item besides the held lens's own: covered in place (glow and
   *  inverted cover) and nothing more — no lens, echoes or pulses. */
  other?: true;
}

/** The held target as its lens copy is drawn: unselected and unpinned (the yellow is the glow around it). */
function asUnselected(t: LightLabelTarget | LightFileTarget): LightLabelTarget | LightFileTarget {
  if (t.kind !== "label" || (!t.item.selected && !t.item.pinned)) return t;
  const item = { ...t.item, selected: false };
  delete item.pinned;
  return { ...t, item };
}

/** The white border of a held item past a lens (items 3 and 10), CSS px. */
const HELD_BORDER_PX = 1.5;

/** The selected glow's blur is at most this × selectedGlowBlurEm (CSS px):
 *  a huge item past its lens does not ask for a huge blur. */
const GLOW_BLUR_CAP_PX = 28;

/** The selected glow's grow and blur (CSS px) for text drawn at `textPx`. */
export function glowSize(textPx: number, styling: StylingConfig): { grow: number; blur: number } {
  const cl = styling.cursorLight;
  const grow = Math.max(0, cl.selectedGlowGrowEm * textPx);
  const blur = Math.max(0, cl.selectedGlowBlurEm * Math.min(textPx, GLOW_BLUR_CAP_PX));
  return { grow, blur };
}

/** The selected glow (item 9 of the held-lens spec; goal 10 of spec
 *  2026-11-25-explorer-refinements-design.md): the shape grown by
 *  `selectedGlowGrowEm` × `textPx` and blurred by `selectedGlowBlurEm` ×
 *  `textPx` (glowSize), in the selection colour, the shape itself cut out of
 *  it, so the glow lies around the shape, never over it. One cached sprite
 *  per shape (held-glow.ts), blitted at the breath's alpha; with no surface
 *  (no DOM) its rings are drawn live. */
function drawShapedGlow(ctx: CanvasRenderingContext2D, leaf: Leaf | null, box: Box, sx: number, sy: number,
  color: string, alpha: number, textPx: number, env: LensEnv): void {
  const { grow, blur } = glowSize(textPx, env.styling);
  const sp = glowSprite(env.sprites, leaf, box, grow, blur, color, env.dpr);
  if (sp) {
    ctx.globalAlpha = alpha;
    ctx.drawImage(sp.image, sx + sp.x, sy + sp.y, sp.w, sp.h);
    return;
  }
  const r = env.rect;
  paintGlowRings(ctx, leaf, box, sx, sy, grow, blur, color, alpha, env.dpr, { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h });
}

/** The inverted cover's two colours (goal 9): on a dark coral a white ground
 *  (selectionBorder) and the ink (selectedInk, else the background); on a
 *  light one (background luminance above 0.5) the reverse, so it reads: an
 *  ink-dark ground (selectedInk, else INVERT_DARK) and the background. */
export function invertColors(styling: StylingConfig): { ground: string; ink: string } {
  const bg = styling.background.color, ink = styling.cursorLight.selectedInk;
  if (luminance(bg) > 0.5) return { ground: ink ?? INVERT_DARK, ink: bg };
  return { ground: styling.selectionBorder, ink: ink ?? bg };
}
/** The cover's ground on a light coral with no selectedInk. */
const INVERT_DARK = "#16203C";

/** A selected label's own shape (item-relative): its lief; a folder's name
 *  (no lief) takes the lief's shape (spec 2026-11-26-further-refinements-design.md,
 *  goal 5; or the pill in any theme, by cursorLight.selectedFolderShape) — the theme's file lief fitted around its name's box at the size
 *  the name is drawn, by the lief drawing's own geometry (its corner radius
 *  and padding). Only the selected item takes it; `box` is the shape's bounds. */
function selectedShapeOf(t: LightLabelTarget, styling: StylingConfig, measure: LabelMeasure, pips: readonly Pip[] = pipsOf(t)): { leaf: Leaf | null; box: Box } {
  if (t.leaf) return { leaf: t.leaf, box: leafBounds(t.leaf) };
  const it = t.item;
  // A tinted folder's frame encloses its pips too (spec: a selected folder
  // with terminals keeps its colour and pips).
  const text = withPips(labelTextBox(it.lp, it.fontPx, measure(it.lp)), pips);
  // A centred name (the root title) is laid out as a left-anchored one.
  // The pill whatever the theme, when asked (cursorLight.selectedFolderShape).
  const liefStyle = styling.cursorLight.selectedFolderShape === "pill" && styling.leaf.shape !== "pill" ? { ...styling.leaf, shape: "pill" as const } : styling.leaf;
  const leaf = leafGeometry(text, it.lp.anchorH === "right" ? "right" : "left", liefStyle, it.fontPx);
  return leaf ? { leaf, box: leafBounds(leaf) } : { leaf: null, box: text };
}

/** A tinted folder's pips as the main canvas drew them (the target's, from
 *  its last redraw), item-relative; [] for a lief or an untinted folder. */
function pipsOf(t: LightLabelTarget): Pip[] {
  if (t.leaf || t.item.lp.kind !== "meristem" || !t.pips || t.pips.length === 0) return [];
  const { sx, sy } = t.item;
  return t.pips.map((p) => ({ ...p, cx: p.cx - sx, cy: p.cy - sy }));
}

/** A box grown to enclose the pips (item-relative). */
function withPips(b: Box, pips: readonly Pip[]): Box {
  let { minX, maxX, minY, maxY } = b;
  for (const p of pips) {
    minX = Math.min(minX, p.cx - p.r); maxX = Math.max(maxX, p.cx + p.r);
    minY = Math.min(minY, p.cy - p.r); maxY = Math.max(maxY, p.cy + p.r);
  }
  return { minX, maxX, minY, maxY };
}

/** The selected lens's pips (item-relative to the lens's item): the held
 *  target's pip colours laid out past the lens's name at its size, as the main
 *  canvas lays them out past the name (namePips). [] when it has none. */
function lensPipsOf(L: ProjectionLayout, colors: readonly string[], measure: LabelMeasure): Pip[] {
  if (colors.length === 0 || L.leaf || L.item.lp.kind !== "meristem") return [];
  const it = L.item;
  return namePips({ lp: it.lp, sx: 0, sy: 0 }, nameFontPx(it, false), measure(it.lp), colors);
}

/** Whether a label can take the inverted cover: drawn, and its name drawn
 *  (selectedNameShown: at or above its text floor, not laddered or faded
 *  away, not a picture lief, which stays as it is). */
function coverable(t: LightLabelTarget, styling: StylingConfig): boolean {
  return !t.undrawn && selectedNameShown(t.item, t.leaf, styling);
}

/** The selected item inverted (goal 9 of spec
 *  2026-11-25-explorer-refinements-design.md), over what lies under it: a
 *  ground in its selected shape (selectedShapeOf) and, in the ink
 *  (invertColors), a file lief's icon, its name and its readout re-drawn by
 *  the main pass's own routines at their own places, sizes, faces and
 *  fitting. A tinted folder (with `pips`) keeps its colour: its name in the
 *  first pip's colour, its pips drawn on the cover in their own colours where
 *  the main canvas drew them (so agentPipAt's hits stay true), its frame
 *  widened to enclose them. The same routine draws the selected lens (goal 6 of spec
 *  2026-11-26), given the lens's item. None when its name is not drawn, nor
 *  for a picture lief. Returns whether it drew. */
function drawInverted(ctx: CanvasRenderingContext2D, t: LightLabelTarget, styling: StylingConfig, measure: LabelMeasure, alpha: number,
  /** A tinted folder's pips, item-relative (default: the target's own). */
  pips: readonly Pip[] = pipsOf(t)): boolean {
  const it = t.item;
  // A name faded behind a winner (0 < textAlpha < 1) is still covered
  // opaque: selection wins over the placement's fade.
  if (!coverable(t, styling)) return false;
  const { ground, ink } = invertColors(styling);
  const { font, fpx } = nameFont(t, styling);
  const shape = selectedShapeOf(t, styling, measure, pips);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ground;
  ctx.beginPath();
  traceGlowShape(ctx, shape.leaf, shape.box, it.sx, it.sy);
  ctx.fill();
  const file = t.leaf && isFileLief(t.leaf) ? t.leaf : null;
  // No icon sprites here: the icon is drawn as vectors, in the ink (so the dpr is not read).
  if (file) paintLiefIcon(ctx, it, file, styling.look, undefined, ink, alpha, 1);
  ctx.globalAlpha = alpha;
  ctx.font = font;
  // A tinted folder's name keeps its first pip's colour (its agent tint).
  ctx.fillStyle = pips[0]?.color ?? ink;
  fillName(ctx, t, fpx, measure);
  if (file) paintLiefReadout(ctx, it, file, styling, ink, alpha * READOUT_OPACITY, (f) => { ctx.font = f; });
  // Its pips, each in its own colour, where the main canvas drew them.
  for (const p of pips) {
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(it.sx + p.cx, it.sy + p.cy, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  return true;
}

/** The lens's item as a label target (for its cover). */
const lensTarget = (L: ProjectionLayout): LightLabelTarget => ({ kind: "label", id: L.id, d: 0, under: true, leaf: L.leaf, item: L.item });

/** Room for the cover's edge and glyph overhang in its sprite (CSS px). */
const COVER_SPRITE_PAD = 2;

/** The selected lens, inverted (spec 2026-11-26-further-refinements-design.md,
 *  goal 6): the item's own cover (drawInverted) at the lens's size, in the
 *  lens's look, opaque at the full ramp. Composed once per key into a sprite
 *  and blitted, as the plain lens is; with no surface, drawn live. False
 *  when the lens cannot take a cover (a picture lens): its plain sprite then. */
function drawInvertedLens(ctx: CanvasRenderingContext2D, env: LensEnv, L: ProjectionLayout, ramp: number, pips: readonly Pip[] = []): boolean {
  const ls = lensStyling(env.styling);
  const t = lensTarget(L);
  if (!coverable(t, ls)) return false;
  const it = L.item;
  const { box } = selectedShapeOf(t, ls, env.measure, pips);
  const { ground, ink } = invertColors(ls);
  const readout = `${readoutLines(it.lp, "organic").join("/")}/${readoutLines(it.lp, "retro").join("/")}`;
  // The pips' colours and layout (lens-relative, so still frame to frame).
  const pipKey = pips.map((p) => `${p.color}@${p.cx},${p.cy},${p.r}`).join(";");
  const key = `invlens|${L.id}|${it.lp.label}|${it.lp.anchorH}|${it.lp.anchorV}|${Math.floor(L.lensPx * 4) / 4}|${ground}|${ink}|${readout}|${it.lp.fileType ?? ""}|${it.lp.ext ?? ""}|${lookId(ls)}|${ls.cursorLight.selectedFolderShape}|${env.dpr}|${pipKey}`;
  const p = COVER_SPRITE_PAD;
  const bounds: Box = { minX: box.minX - p, maxX: box.maxX + p, minY: box.minY - p, maxY: box.maxY + p };
  const sp = env.sprites.get(key, bounds, env.dpr, (c) => {
    drawInverted(c, { ...t, item: { ...it, sx: 0, sy: 0, rayEndX: it.rayEndX - it.sx, rayEndY: it.rayEndY - it.sy } }, ls, env.measure, 1, pips);
  });
  if (sp) {
    ctx.globalAlpha = ramp;
    ctx.drawImage(sp.image, it.sx + sp.x, it.sy + sp.y, sp.w, sp.h);
    return true;
  }
  return drawInverted(ctx, t, ls, env.measure, ramp, pips);
}

/** A held label's own shape as it stands (item-relative): the selected one's
 *  selected shape (selectedShapeOf); else its lief's bounds, or (a folder)
 *  its name's box at the size the name is drawn. */
function heldShapeOf(role: HeldRole, t: LightLabelTarget, styling: StylingConfig, measure: LabelMeasure): { leaf: Leaf | null; box: Box } {
  if (role === "selected") return selectedShapeOf(t, styling, measure);
  return { leaf: t.leaf, box: t.leaf ? leafBounds(t.leaf) : labelTextBox(t.item.lp, t.item.fontPx, measure(t.item.lp)) };
}

/** The selected item's lens size (spec 2026-11-26-further-refinements-design.md,
 *  goal 4): null — shown by itself — by the one shared rule
 *  (selectedShowsItself, which the main canvas's selected styling reads
 *  too); else the pointer's lens rule (lensPx). So it is exactly one of the
 *  two at every size. An envelope file is always lensed. */
export function selectedLensPx(target: LightLabelTarget | LightFileTarget, styling: StylingConfig): number | null {
  const cl = styling.cursorLight;
  if (target.kind === "label" && selectedShowsItself(target.item, target.leaf, target.undrawn === true, styling)) return null;
  const lp = target.kind === "label" ? target.item.lp : target.lp;
  return lensPx(target.kind === "label" ? target.item.px : 0, cl, lp.kind === "lief");
}

/** Whether a held role draws anything: a lens, or (past one) its border on a label. */
const heldDraws = (target: LightLabelTarget | LightFileTarget, lensPxValue: number | null): boolean =>
  lensPxValue !== null || target.kind === "label";

type HeldMore = { origin?: { x: number; y: number }; pics?: LensPictures | undefined; pathOf?: ((blockId: string) => string[]) | undefined; captionOf?: ((blockId: string) => string | null) | undefined };
const glowOf = (h: HeldDraw): number => (h.role === "selected" && h.glow > 0 ? h.glow * h.ramp : 0);

/** The held lenses, after the pointer's own targets (on a canvas drawLightFrame
 *  has just cleared): drawHeldItems, then drawHeldLensPass. The overlay itself
 *  draws the items under the pointer's lens and the lenses over it. */
export function drawHeldLenses(ctx: CanvasRenderingContext2D, held: readonly HeldDraw[], dpr: number, styling: StylingConfig,
  sprites: SpriteStore, measure: LabelMeasure, n: LightCounts, more: HeldMore = {}): void {
  drawHeldItems(ctx, held, dpr, styling, sprites, measure, n, more);
  drawHeldLensPass(ctx, held, dpr, styling, sprites, measure, n, more);
}

/** The held items shown by themselves (no lens), under every lens: the
 *  selected one's glow on its selected shape, then (selectedInvert) its
 *  inverted cover, else the white border. A found item past a held lens draws
 *  nothing here when it has echoes (drawHeldLensPass, drawPastLensEchoes),
 *  else the white border on its own shape. A
 *  held item with a lens is not drawn here:
 *  the selected one is its inverted lens alone (never both: spec
 *  2026-11-26-further-refinements-design.md, goal 4). */
export function drawHeldItems(ctx: CanvasRenderingContext2D, held: readonly HeldDraw[], dpr: number, styling: StylingConfig,
  sprites: SpriteStore, measure: LabelMeasure, n: Pick<LightCounts, "shapedGlows" | "borders" | "inverted">, more: HeldMore = {}): void {
  if (held.length === 0) return;
  const origin = more.origin ?? { x: 0, y: 0 };
  const env = lensEnv(ctx, dpr, styling, sprites, measure, origin, more.pics, more.pathOf, more.captionOf);
  ctx.setTransform(dpr, 0, 0, dpr, -origin.x * dpr, -origin.y * dpr);
  for (const h of held) {
    if (!(h.ramp > 0) || h.target.kind !== "label" || h.lensPx !== null) continue;
    const { item, leaf } = h.target;
    const shape = heldShapeOf(h.role, h.target, styling, measure);
    const glow = glowOf(h);
    if (glow > 0) {
      // No lens; the item's own shape glows, sized by its own drawn text (its blur bounded).
      drawShapedGlow(ctx, shape.leaf, shape.box, item.sx, item.sy, styling.selectionGlow, glow, nameFontPx(item, leaf !== null), env);
      n.shapedGlows++;
    }
    if (h.role === "selected" && styling.cursorLight.selectedInvert && drawInverted(ctx, h.target, styling, measure, h.ramp)) {
      n.inverted++;
      continue;
    }
    // A hover role past a held lens takes its echoes (drawHeldLensPass), not a
    // border; with none to draw (a lief: echoCountLief 0, or its echo sprite
    // too large), the border, so it always has a mark.
    if (h.role !== "selected" && pastLensHasEchoes(env, pastLensLayout(env, h.target))) continue;
    // A lief the lens holds and the main canvas styles selected (past the
    // old held-lens size) already has this border there (leaf-draw's
    // selected border): not stroked twice.
    if (leaf && item.lensHeld && item.selected) continue;
    ctx.save();
    ctx.beginPath();
    traceGlowShape(ctx, shape.leaf, shape.box, item.sx, item.sy);
    ctx.globalAlpha = h.ramp;
    ctx.strokeStyle = styling.selectionBorder;
    ctx.lineWidth = HELD_BORDER_PX;
    ctx.lineJoin = "miter";
    ctx.stroke();
    ctx.restore();
    n.borders++;
  }
  ctx.globalAlpha = 1;
}

/** A held lens's layout, unswayed (its copy drawn unselected and unpinned). */
function heldLayout(h: HeldDraw, env: LensEnv): ProjectionLayout | null {
  return h.lensPx === null ? null : projectionLayout(asUnselected(h.target), env.styling, env.measure, env.rect, env.pics?.picOf, h.lensPx);
}

/** The held lenses: each drawn as the pointer's lens is, at its forced size,
 *  swayed by its `at`; the selected one inside its shaped glow, inverted
 *  (selectedInvert; drawInvertedLens) and with no echoes; a found item past a
 *  held lens: its echoes alone (drawPastLensEchoes). Found before
 *  selected, after the pointer's lenses: the selected lens lies on top. */
export function drawHeldLensPass(ctx: CanvasRenderingContext2D, held: readonly HeldDraw[], dpr: number, styling: StylingConfig,
  sprites: SpriteStore, measure: LabelMeasure, n: LightCounts, more: HeldMore = {}): void {
  if (held.length === 0) return;
  const origin = more.origin ?? { x: 0, y: 0 };
  const env = lensEnv(ctx, dpr, styling, sprites, measure, origin, more.pics, more.pathOf, more.captionOf);
  ctx.setTransform(dpr, 0, 0, dpr, -origin.x * dpr, -origin.y * dpr);
  for (const h of held) {
    if (!(h.ramp > 0)) continue;
    if (h.lensPx === null && h.role !== "selected" && h.target.kind === "label") { drawPastLensEchoes(ctx, env, h, h.target, n); continue; }
    const L0 = heldLayout(h, env);
    if (!L0) continue;
    const glow = glowOf(h);
    const sel = h.role === "selected";
    const point = swayPoint(L0, h.at ?? { x: 0, y: 0 });
    // A tinted selected folder's lens carries its pips, laid out at the lens's size.
    const pipColors = sel && h.target.kind === "label" ? pipsOf(h.target).map((p) => p.color) : [];
    drawProjection(ctx, env, L0, point, 1, h.ramp, n, {
      echoes: !sel,
      beforeLens: glow > 0 ? (L) => {
        const { sx, sy } = L.item;
        // The glow around the lens as drawn: its cover's shape when inverted, else its lief or its box.
        const inverted = sel && styling.cursorLight.selectedInvert && coverable(lensTarget(L), lensStyling(styling));
        const b = L.lensBox;
        const shape = inverted ? selectedShapeOf(lensTarget(L), lensStyling(styling), measure, lensPipsOf(L, pipColors, measure))
          : { leaf: L.leaf, box: { minX: b.minX - sx, maxX: b.maxX - sx, minY: b.minY - sy, maxY: b.maxY - sy } };
        drawShapedGlow(ctx, shape.leaf, shape.box, sx, sy, styling.selectionGlow, glow, L.lensPx, env);
        n.shapedGlows++;
      } : undefined,
      drawLens: sel && styling.cursorLight.selectedInvert ? (L) => drawInvertedLens(ctx, env, L, h.ramp, lensPipsOf(L, pipColors, measure)) : undefined,
    });
    n.held++;
  }
  ctx.globalAlpha = 1;
}

/** A hover-held label past a held lens (an Explorer row on a large name,
 *  e.g. the root's): no lens and no border, only its echoes, as if an undrawn
 *  lens at the label's own drawn size sat centred over its own shape, swayed
 *  by the row as a hover-held lens's echoes are (drawProjection's anchorAt). */
function drawPastLensEchoes(ctx: CanvasRenderingContext2D, env: LensEnv, h: HeldDraw, t: LightLabelTarget,
  n: Pick<LightCounts, "rays" | "echoes" | "outlines" | "paths" | "captions">): void {
  const L0 = pastLensLayout(env, t);
  if (!L0 || !pastLensHasEchoes(env, L0)) return;
  const { box } = heldShapeOf(h.role, t, env.styling, env.measure);
  const anchorAt = { x: t.item.sx + (box.minX + box.maxX) / 2, y: t.item.sy + (box.minY + box.maxY) / 2 };
  drawProjection(ctx, env, L0, swayPoint(L0, h.at ?? { x: 0, y: 0 }), 1, h.ramp, n, { anchorAt });
}

/** The undrawn lens of a label past a held lens: at its own drawn size. */
function pastLensLayout(env: LensEnv, t: LightLabelTarget): ProjectionLayout | null {
  return projectionLayout(asUnselected(t), env.styling, env.measure, env.rect, env.pics?.picOf, nameFontPx(t.item, t.leaf !== null));
}

/** Whether that lens has echoes to draw: not a plain picture lens, an echo
 *  count above 0 for its kind, and an echo sprite within budget (cached, so
 *  asking twice a frame composes once). */
function pastLensHasEchoes(env: LensEnv, L: ProjectionLayout | null): boolean {
  if (!L || L.plain) return false;
  const cl = env.styling.cursorLight;
  if (Math.round(L.item.lp.kind === "meristem" ? cl.echoCountFolder : cl.echoCountLief) <= 0) return false;
  const color = cl.echoColor === "own" ? liefHue(L.item, env.styling) : env.light;
  return echoSprite(env.sprites, L, env.styling, color, env.measure, env.dpr) !== null;
}

/** Where the selected item is shown this frame, in the skeleton canvas's CSS
 *  px: its selected shape's centre when shown by itself, else its lens's
 *  centre as drawn. The pointer's echoes on it centre here (goal 8). */
function selectedShownAt(h: HeldDraw, env: LensEnv): { x: number; y: number } | null {
  if (h.lensPx === null) {
    if (h.target.kind !== "label") return null;
    const { box } = selectedShapeOf(h.target, env.styling, env.measure);
    return { x: h.target.item.sx + (box.minX + box.maxX) / 2, y: h.target.item.sy + (box.minY + box.maxY) / 2 };
  }
  const L0 = heldLayout(h, env);
  if (!L0) return null;
  const L = swungLayout(L0, swayPoint(L0, h.at ?? { x: 0, y: 0 }), env.styling.cursorLight, env.rect);
  return { x: L.c[0], y: L.c[1] };
}

export interface LightOverlayOptions {
  canvas: HTMLCanvasElement;
  /** The skeleton canvas: the overlay reads its backing-store size and DPR. */
  source: HTMLCanvasElement;
  /** The skeleton canvas's overscan factor (CANVAS_OVERSCAN): the source is
   *  this many times the visible viewport, centred. The light canvas covers
   *  only the viewport (its CSS box is the viewport), so its bitmap is the
   *  source's / overscan and it draws shifted by the overscan margin. Default
   *  1: the light canvas covers the whole source. */
  overscan?: number;
  skeleton: {
    litNear(sx: number, sy: number, radiusPx: number, heldId?: string): LightTarget[];
    fileNear?(sx: number, sy: number, radiusPx: number, heldId?: string): LightFileTarget[];
    /** The light has let go (leave, reset — not a gesture's suspend): the
     *  skeleton forgets its held branch (the click's exit hold). */
    releaseLight?(): void;
    /** The target a held lens lenses for this block (at d 0, under): a label
     *  of the last redraw, else an envelope file; null when it has neither. */
    heldTargetOf?(blockId: string, near?: { x: number; y: number }): LightLabelTarget | LightFileTarget | null;
    /** The selected blocks besides the held one, in selection order; absent → none. */
    selectedOthers?(): readonly string[];
    /** A folder's own stem as drawn, in the skeleton canvas's CSS px, for its
     *  branch pulses; null for a file, the root folder or a stem not drawn.
     *  Absent → no pulses. */
    heldStemOf?(blockId: string): PulseStem | null;
    view(): { tx: number; ty: number; scale: number };
    /** The skeleton's text-width source; absent → the overlay measures with its own canvas. */
    measure?: LabelMeasure;
  };
  styling: StylingConfig;
  win: Window;
  surface?: SurfaceFactory;
  /** Client point → world, read once per frame (never per raw pointermove). */
  clientToWorld?: (clientX: number, clientY: number) => { x: number; y: number };
  /** A folder's path names (spec 2026-10-23 §3); absent → no path is drawn. */
  pathOf?: (blockId: string) => string[];
  /** A line drawn under the lens of the lensed block; absent → none. */
  captionOf?: (blockId: string) => string | null;
  now?: () => number;
  onFrameTimed?: (ms: number) => void;
  /** The renderer's picture box (the skeleton's picOf) and the host's
   *  pictures (spec 2026-10-29 §3): a media lief's lens is its magnified
   *  picture with its name, asked for once each time it is newly lensed.
   *  Absent → text lenses. */
  picOf?: PictureBoxOf;
  pictures?: PictureSource;
  /** prefers-reduced-motion: the selected glow holds still. Absent → false. */
  reducedMotion?: () => boolean;
}

export interface LightOverlay {
  readonly canvas: HTMLCanvasElement;
  lastFrameMs: number;
  /** The cursor, in WORLD coordinates. */
  move(worldX: number, worldY: number): void;
  /** The raw client point; converted to world once, inside the next frame
   *  (needs the `clientToWorld` option). */
  moveClient(clientX: number, clientY: number): void;
  leave(): void;
  suspend(): void;
  onMainRedraw(): void;
  /** The pictures have news (a bitmap or dims arrived): redraw the light as
   *  it is — no suspend, no sprite clear, no fresh asks. A lens sprite is
   *  keyed by its picture box and held bitmap width, so a sharper bitmap or
   *  new dims rebuild it; the stale sprite ages out of the store's budget. */
  refresh(): void;
  reset(): void;
  /** Hold (or, null, let go) a role's lens on a block: drawn with or without
   *  the pointer, kept through leave, suspend and reset. */
  hold(role: HeldRole, spec: HeldSpec | null): void;
  /** The coral is at rest (no motion in flight, the settle done): the held
   *  lenses fade in over cursorLight.rampMs. */
  settled(): void;
  /** Where a role's point of light belongs, in the skeleton canvas's CSS px
   *  (the label's ray end, the file's anchor), and whether a lens is drawn for
   *  it; null when the role is empty or its block has no target. */
  heldPoint(role: HeldRole): { sx: number; sy: number; lens: boolean } | null;
  /** What the last drawn frame drew. */
  readonly lastCounts: LightCounts;
  destroy(): void;
}

const HELD_ROLES: readonly HeldRole[] = ["found", "selected"];
/** At most this many selected items besides the held one are covered; the
 *  rest keep the main canvas's selected look. */
const MAX_SELECTED_OTHERS = 24;
/** The selected glow's breathing: at most one light frame per this many ms. */
const BREATH_FRAME_MS = 80;
const NO_COUNTS: LightCounts = { pools: 0, glows: 0, rays: 0, echoes: 0, lenses: 0, outlines: 0, paths: 0, captions: 0, held: 0, shapedGlows: 0, borders: 0, inverted: 0, pulses: 0 };
/** The branch pulses move: at most one light frame per this many ms (~30 fps). */
const PULSE_FRAME_MS = 33;

/** One pair of pulses to draw this frame: a folder's stem, its role's colour,
 *  its fade (the held ramp, or the pointer lens's), and the time its pulses
 *  have run (ms; 0: at the stem's two ends). */
interface PulseDraw { stem: PulseStem; rgb: [number, number, number]; ramp: number; elapsed: number }

export function installLightOverlay(o: LightOverlayOptions): LightOverlay {
  const { canvas, source, skeleton, styling, win } = o;
  const ctx = canvas.getContext("2d");
  const now = o.now ?? (() => win.performance.now());
  const light = createCursorLight<Lit>(() => styling.cursorLight);
  const sprites = createSpriteStore(o.surface ?? domSurface(canvas.ownerDocument));
  // No context draws nothing, so its measure is never read.
  const measure: LabelMeasure = skeleton.measure ?? (ctx ? createLabelMeasure(ctx, () => styling) : () => () => 0);
  let world: { x: number; y: number } | null = null;
  let pending: { x: number; y: number } | null = null;
  let raf: number | null = null;
  /** True when the last frame painted anything beyond a clear. */
  let drawn = false;
  let sizeW = -1, sizeH = -1, dpr = 1;
  const overscan = o.overscan !== undefined && o.overscan >= 1 ? o.overscan : 1;
  /** The light bitmap (the viewport's) and its origin in the source's CSS px. */
  let bmW = 0, bmH = 0;
  let origin = { x: 0, y: 0 };
  const pics: LensPictures | undefined = o.picOf ? { picOf: o.picOf, source: o.pictures } : undefined;
  /** The ids lensed last frame: a newly lensed picture lief asks for its picture once. */
  let lensed = new Set<string>();
  /** Ask for the newly lensed picture liefs' pictures at the lens's size (spec §3, §4: lens priority). */
  const askLensPictures = (stencils: readonly { target: LightTarget; lensPx?: number }[], viewShort: number): void => {
    const current = new Set<string>();
    const asks: PictureAsk[] = [];
    for (const { target, lensPx: forcePx } of stencils) {
      if (target.kind === "stem") continue;
      current.add(target.id);
      if (lensed.has(target.id) || !o.picOf || !o.pictures) continue;
      const lp = target.kind === "label" ? target.item.lp : target.lp;
      const restPx = target.kind === "label" ? target.item.px : 0;
      if (target.kind === "label" && pictureAtLensSize(lp, restPx, styling.cursorLight, o.picOf, viewShort)) continue; // its lens is its name alone: nothing to ask
      const box = o.picOf(lp, forcePx ?? lensPx(restPx, styling.cursorLight, lp.kind === "lief"), { viewShort, restPx });
      const key = pictureKeyOf(lp);
      if (!box || !key) continue;
      const ask: PictureAsk = { path: key, video: lp.fileType === "video", devicePx: Math.max(box.w, box.h) * dpr, dimsOnly: false, priority: "lens" };
      const v = lp.modifiedAt !== undefined ? Date.parse(lp.modifiedAt) : NaN;
      if (Number.isFinite(v)) ask.v = v;
      asks.push(ask);
    }
    lensed = current;
    if (asks.length > 0) o.pictures!.want(asks);
  };

  /** A frame asked for by a timer alone (the pulses, the glow's breath): the
   *  pointer has not moved and the coral has not redrawn, so the last
   *  frame's targets stand (no litNear / fileNear). Any other ask clears it. */
  let timerOnly = false;
  const schedule = (): void => { timerOnly = false; if (raf === null) raf = win.requestAnimationFrame(frame); };
  /** The targets near the pointer at the last search. */
  let lastNear: Lit[] = [];
  // Hidden while suspended for a gesture: an invisible canvas is not a second
  // composited layer riding the motion layer through the pan.
  let hidden = false;
  const setHidden = (h: boolean): void => {
    if (h === hidden) return;
    hidden = h;
    if (canvas.style) canvas.style.visibility = h ? "hidden" : "";
  };
  /** Follow the source's backing store: the dpr, the light bitmap and its origin. */
  const syncSize = (): void => {
    if (source.width === sizeW && source.height === sizeH) return;
    sizeW = source.width; sizeH = source.height;
    const cw = source.clientWidth;
    dpr = cw > 0 ? source.width / cw : 1;
    // The viewport is the centred 1/overscan of the source (mountPlant's CSS;
    // the skeleton's redraw offsets by the same margin).
    // The bitmap is the light canvas's own CSS box × dpr (its box is the
    // motion layer's, which need not be exactly source / overscan); no
    // layout yet (0) → the source's share.
    bmW = canvas.clientWidth > 0 ? Math.round(canvas.clientWidth * dpr) : Math.round(source.width / overscan);
    bmH = canvas.clientHeight > 0 ? Math.round(canvas.clientHeight * dpr) : Math.round(source.height / overscan);
    const m = (overscan - 1) / (2 * overscan);
    origin = { x: (source.width / dpr) * m, y: (source.height / dpr) * m };
  };

  // The held lenses: per role its spec and when its fade-in began (null: dark,
  // waiting for a settle). `atRest`: no suspend or reset since the last settle.
  const roles: Record<HeldRole, HeldSpec | null> = { found: null, selected: null };
  const heldSince: Record<HeldRole, number | null> = { found: null, selected: null };
  let atRest = true;
  let wakeTimer: ReturnType<Window["setTimeout"]> | null = null;
  /** The pointer's lensed folders' first frame, by id (their pulses start then). */
  const pointerSince = new Map<string, number>();
  const reducedMotion = (): boolean => o.reducedMotion?.() ?? false;
  const anyHeld = (): boolean => roles.found !== null || roles.selected !== null;
  /** The found lens yields to the selected one on the same item (one lens, yellow). */
  const yields = (role: HeldRole): boolean => role === "found" && roles.selected !== null && roles.selected.id === roles.found?.id;
  const heldRamp = (role: HeldRole, t: number): number => {
    const t0 = heldSince[role];
    if (t0 === null) return 0;
    const ms = styling.cursorLight.rampMs;
    return ms > 0 ? Math.min(1, Math.max(0, (t - t0) / ms)) : 1;
  };
  type Place = { spec: HeldSpec; target: LightLabelTarget | LightFileTarget; sx: number; sy: number; onScreen: boolean; lensPx: number | null };
  /** Each role's place as last found, with the view and bitmap it was found
   *  for: it stands until the next main redraw, hold or camera change, so a
   *  pulse-only frame does no target lookup. */
  const places: Record<HeldRole, { place: Place | null; key: string } | null> = { found: null, selected: null };
  /** The selected items besides the held one that show the cover, as last
   *  found for the view and bitmap: rebuilt only on a main redraw (a
   *  selection change redraws it), a hold of the selected role, or a camera
   *  change — never per frame. */
  let others: { list: LightLabelTarget[]; key: string } | null = null;
  const forgetPlaces = (): void => { places.found = null; places.selected = null; others = null; };
  const placeKey = (): string => { const v = skeleton.view(); return `${v.tx},${v.ty},${v.scale},${sizeW},${sizeH}`; };
  /** A role's target this frame, its point, its lens size (null: already big)
   *  and whether it is on the light canvas: its point, or (already big, a
   *  label) any of its own shape. */
  const placeOf = (role: HeldRole): Place | null => {
    syncSize();
    const key = placeKey();
    const kept = places[role];
    if (kept && kept.key === key) return kept.place;
    const place = findPlace(role);
    places[role] = { place, key };
    return place;
  };
  const findPlace = (role: HeldRole): Place | null => {
    const spec = roles[role];
    if (!spec) return null;
    const target = skeleton.heldTargetOf?.(spec.id, spec.near) ?? spec.fallback ?? null;
    if (!target) return null;
    const label = target.kind === "label";
    const lp = label ? target.item.lp : target.lp;
    const sx = label ? target.item.rayEndX : target.ax, sy = label ? target.item.rayEndY : target.ay;
    const w = bmW / dpr, h = bmH / dpr;
    // The selected item: itself or its lens by its drawn size (goal 4 of spec
    // 2026-11-26); a found one: a lens unless past one.
    const lensPxValue = role === "selected" ? selectedLensPx(target, styling) : heldLensPx(label ? target.item.px : 0, styling.cursorLight, lp.kind === "lief");
    let onScreen: boolean;
    if (lensPxValue === null && label) {
      const b = heldShapeOf(role, target, styling, measure).box, x = target.item.sx, y = target.item.sy;
      onScreen = x + b.maxX >= origin.x && x + b.minX <= origin.x + w && y + b.maxY >= origin.y && y + b.minY <= origin.y + h;
    } else onScreen = sx >= origin.x && sx <= origin.x + w && sy >= origin.y && sy <= origin.y + h;
    return { spec, target, sx, sy, onScreen, lensPx: lensPxValue };
  };
  /** Every selected item besides the held one shows the inverted look in
   *  place, by the holder's own routines (drawInverted, the glow sprite):
   *  the first MAX_SELECTED_OTHERS that are drawn labels with their name
   *  shown (coverable; never a picture) and on the light canvas. With
   *  selectedInvert off, none: the main canvas's selected look as before. */
  const othersOf = (): LightLabelTarget[] => {
    if (!styling.cursorLight.selectedInvert || !skeleton.selectedOthers || !skeleton.heldTargetOf) return [];
    syncSize();
    const key = placeKey();
    if (others && others.key === key) return others.list;
    const list: LightLabelTarget[] = [];
    const w = bmW / dpr, h = bmH / dpr;
    const holder = roles.selected?.id;
    for (const id of skeleton.selectedOthers().slice(0, MAX_SELECTED_OTHERS)) {
      if (id === holder) continue;
      const t = skeleton.heldTargetOf(id);
      if (!t || t.kind !== "label" || !coverable(t, styling)) continue;
      const b = selectedShapeOf(t, styling, measure).box, x = t.item.sx, y = t.item.sy;
      if (x + b.maxX >= origin.x && x + b.minX <= origin.x + w && y + b.maxY >= origin.y && y + b.minY <= origin.y + h) list.push(t);
    }
    others = { list, key };
    return list;
  };
  /** A light frame in `ms`, for the glow's breath or the pulses: a timer-only frame. */
  const wake = (ms: number): void => {
    if (wakeTimer !== null) return;
    wakeTimer = win.setTimeout(() => {
      wakeTimer = null;
      if (raf === null) { timerOnly = true; raf = win.requestAnimationFrame(frame); }
    }, ms);
  };

  /** This frame's pulse pairs (branchPulse, at rest, no reduced motion): the
   *  selected folder's in the selected colour; the found folder's and the
   *  pointer's lensed folder's (one pair when they are the same) in the hover
   *  colour. Each pair runs from the time its role took the folder (the held
   *  fade's start, or the pointer's first frame on it), so it starts at the
   *  stem's two ends; a folder hovered and selected at the same moment runs
   *  its hover pair half a length on, so the two pairs never lie on each
   *  other. Only a folder with at least MIN_PULSE_STEM_PX of stem on screen. */
  const pulsesOf = (f0: LightFrame<Lit>, t: number): PulseDraw[] => {
    const cl = styling.cursorLight;
    if (!cl.branchPulse || !atRest || reducedMotion() || !skeleton.heldStemOf) { pointerSince.clear(); return []; }
    const hovered = new Map<string, { ramp: number; since: number }>();
    const seen = new Set<string>();
    for (const { target, ramp } of f0.stencils) {
      if (target.kind !== "label" || target.item.lp.kind !== "meristem" || !(ramp > 0)) continue;
      seen.add(target.id);
      if (!pointerSince.has(target.id)) pointerSince.set(target.id, t);
      const prev = hovered.get(target.id);
      hovered.set(target.id, { ramp: Math.max(ramp, prev?.ramp ?? 0), since: pointerSince.get(target.id)! });
    }
    for (const id of pointerSince.keys()) if (!seen.has(id)) pointerSince.delete(id);
    // The found role: its hold's start stands for the pair (one pair with the pointer's).
    const found = roles.found, foundRamp = heldRamp("found", t);
    if (found && foundRamp > 0) hovered.set(found.id, { ramp: Math.max(foundRamp, hovered.get(found.id)?.ramp ?? 0), since: heldSince.found! });
    const rect = { x: origin.x, y: origin.y, w: bmW / dpr, h: bmH / dpr };
    const out: PulseDraw[] = [];
    const add = (id: string, color: string, ramp: number, elapsed: number): void => {
      const stem = skeleton.heldStemOf!(id);
      if (stem && visibleLength(stem.pts, rect) >= MIN_PULSE_STEM_PX) out.push({ stem, rgb: parseHexColor(color), ramp, elapsed });
    };
    const sel = roles.selected, selRamp = heldRamp("selected", t);
    const selSince = sel && selRamp > 0 ? heldSince.selected! : null;
    if (sel && selSince !== null) add(sel.id, cl.branchPulseSelectedColor, selRamp, t - selSince);
    for (const [id, h] of hovered) {
      const together = sel?.id === id && selSince !== null && Math.abs(h.since - selSince) < PULSE_FRAME_MS;
      add(id, cl.branchPulseHoverColor, h.ramp, t - h.since + (together ? cl.branchPulseMs / 2 : 0));
    }
    return out;
  };

  function frame(): void {
    raf = null;
    if (!ctx) return;
    const t0 = now();
    syncSize();
    if (canvas.width !== bmW || canvas.height !== bmH) {
      canvas.width = bmW;
      canvas.height = bmH;
      drawn = false; // resizing the bitmap cleared it
    }
    if (pending && o.clientToWorld) world = o.clientToWorld(pending.x, pending.y);
    pending = null;
    const view = skeleton.view();
    let near: Lit[] = [];
    const reuse = timerOnly;
    timerOnly = false;
    if (world && reuse) near = lastNear;
    else if (world) {
      const sx = world.x * view.scale + view.tx, sy = world.y * view.scale + view.ty;
      light.move(sx, sy);
      near = skeleton.litNear(sx, sy, styling.cursorLight.radiusPx, light.current ?? undefined)
        .map((t) => ({ ...t, stencilable: isStencilable(t, styling), glowable: !(t.kind === "label" && t.undrawn) }) as Lit);
      if (styling.cursorLight.lensEnvelopeFiles && skeleton.fileNear) {
        for (const file of skeleton.fileNear(sx, sy, styling.cursorLight.radiusPx, light.current ?? undefined)) {
          near.push({ ...file, stencilable: true, glowable: false });
        }
      }
    }
    lastNear = near;
    const t = now();
    const f0 = light.update(near, t);
    // The held lenses: on screen, faded in by their ramp. The pointer's own
    // lens never doubles a held one (one lens shows: the held one).
    const held: HeldDraw[] = [];
    let heldRamping = false;
    for (const role of HELD_ROLES) {
      if (yields(role)) continue;
      const p = placeOf(role);
      if (!p || !p.onScreen || !heldDraws(p.target, p.lensPx)) continue;
      const ramp = heldRamp(role, t);
      if (heldSince[role] !== null && ramp < 1) heldRamping = true;
      if (!(ramp > 0)) continue;
      const draw: HeldDraw = { role, target: p.target, lensPx: p.lensPx, ramp, glow: role === "selected" ? glowAlpha(t, reducedMotion()) : 0 };
      if (p.spec.at) draw.at = p.spec.at;
      held.push(draw);
    }
    // The other selected items: covered in place, fading with the held one.
    const otherRamp = heldRamp("selected", t);
    if (otherRamp > 0) {
      const list = othersOf();
      if (list.length > 0 && otherRamp < 1) heldRamping = true;
      const glow = glowAlpha(t, reducedMotion());
      for (const target of list) held.push({ role: "selected", target, lensPx: null, ramp: otherRamp, glow, other: true });
    }
    // Only a held lens drawn this frame stands for the pointer's (not a big
    // item's border, not a held lens dark between a suspend and a settle).
    // The selected item drawn this frame, by itself or by its lens, keeps the
    // pointer's target for its echoes alone, about where it is shown (goal 8
    // of spec 2026-11-26-further-refinements-design.md).
    const selDraw = held.find((h) => h.role === "selected" && !h.other) ?? null;
    const heldIds = new Set(held.flatMap((h) => (h.lensPx === null || h.role === "selected" ? [] : [h.target.id])));
    const f = heldIds.size > 0 ? { ...f0, stencils: f0.stencils.filter((x) => !heldIds.has(x.target.id)) } : f0;
    let selAt: { x: number; y: number } | null | undefined;
    const echoesAt = selDraw ? (id: string): { x: number; y: number } | null => {
      if (id !== selDraw.target.id) return null;
      if (selAt === undefined) selAt = selectedShownAt(selDraw, lensEnv(ctx, dpr, styling, sprites, measure, origin, pics));
      return selAt;
    } : undefined;
    const pulses = pulsesOf(f0, t);
    const lensedHeld = held.flatMap((h) => (h.lensPx === null ? [] : [{ target: h.target, lensPx: h.lensPx }]));
    // The pointer's lens on the selected item is not drawn: no picture to ask for it.
    const pointerLensed = selDraw ? f.stencils.filter((x) => x.target.id !== selDraw.target.id) : f.stencils;
    askLensPictures([...pointerLensed, ...lensedHeld], Math.min(ctx.canvas.width, ctx.canvas.height) / dpr);
    // Nothing lit and nothing to clear: touch nothing — a cursor alone draws
    // nothing, and a clear would still re-raster and re-composite the layer.
    if (f.glows.length === 0 && f.stencils.length === 0 && held.length === 0 && pulses.length === 0 && !drawn) {
      overlay.lastCounts = NO_COUNTS;
      if (f.needsFrame || heldRamping) schedule();
      return;
    }
    const heldN = { held: 0, shapedGlows: 0, borders: 0, inverted: 0, pulses: 0 };
    const more = { origin, pics, pathOf: o.pathOf, captionOf: o.captionOf };
    // The pulses and the held items (the selected item's glow and cover), in
    // the skeleton canvas's CSS px, under the pointer's lens and every held
    // lens: a lens over the selected item is never covered by them.
    const under = (): void => {
      if (pulses.length > 0) {
        const cl = styling.cursorLight;
        ctx.setTransform(dpr, 0, 0, dpr, -origin.x * dpr, -origin.y * dpr);
        for (const p of pulses) heldN.pulses += drawPulsePair(ctx, p.stem, p.elapsed, cl.branchPulseMs, cl.branchPulseWidth, p.rgb, p.ramp);
      }
      drawHeldItems(ctx, held, dpr, styling, sprites, measure, heldN, more);
    };
    const n: LightCounts = { ...drawLightFrame(ctx, f, view, dpr, styling, sprites, measure, o.pathOf, origin, pics, o.captionOf, under, echoesAt), ...heldN };
    drawHeldLensPass(ctx, held, dpr, styling, sprites, measure, n, more);
    drawn = n.pools + n.glows + n.rays + n.echoes + n.lenses + n.outlines + n.paths + n.captions + n.held + n.shapedGlows + n.borders + n.inverted + n.pulses > 0;
    overlay.lastCounts = n;
    overlay.lastFrameMs = now() - t0;
    o.onFrameTimed?.(overlay.lastFrameMs);
    if (f.needsFrame || heldRamping) schedule();
    // The pulses move (~30 fps), the selected glow breathes: a light frame
    // now and then, never the main canvas.
    else if (n.pulses > 0) wake(PULSE_FRAME_MS);
    else if (n.shapedGlows > 0 && !reducedMotion()) wake(BREATH_FRAME_MS);
  }

  function darkenHeld(): void {
    atRest = false;
    heldSince.found = null;
    heldSince.selected = null;
  }

  const overlay: LightOverlay & { lastCounts: LightCounts } = {
    canvas,
    lastFrameMs: 0,
    move(x, y) { world = { x, y }; pending = null; setHidden(false); schedule(); },
    moveClient(cx, cy) { pending = { x: cx, y: cy }; setHidden(false); schedule(); },
    leave() { world = null; pending = null; light.leave(); skeleton.releaseLight?.(); if (drawn) schedule(); },
    // Not released here: suspend runs on the pointerdown before every click,
    // and that click keeps the light's held branch (its exit hold).
    // The held roles stay; their lenses go dark until the next settle.
    suspend() { world = null; pending = null; light.suspend(); darkenHeld(); setHidden(true); if (drawn) schedule(); },
    onMainRedraw() { forgetPlaces(); if (world || pending || drawn || (atRest && anyHeld())) schedule(); },
    refresh() { forgetPlaces(); if (world || pending || drawn || (atRest && anyHeld())) schedule(); },
    reset() { world = null; pending = null; light.suspend(); darkenHeld(); forgetPlaces(); skeleton.releaseLight?.(); sprites.clear(); if (drawn) schedule(); },
    hold(role, spec) {
      const prev = roles[role];
      roles[role] = spec;
      places[role] = null;
      if (role === "selected") others = null;
      // A new item fades in at once while at rest (a hover does not wait for a
      // settle); the same item keeps its fade (only its sway moved).
      if (!spec) heldSince[role] = null;
      else if (!prev || prev.id !== spec.id) heldSince[role] = atRest ? now() : null;
      if (spec && atRest) setHidden(false);
      if (drawn || (spec && atRest)) schedule();
    },
    settled() {
      atRest = true;
      if (!anyHeld()) return;
      const t = now();
      for (const role of HELD_ROLES) if (roles[role] && heldSince[role] === null) heldSince[role] = t;
      setHidden(false);
      schedule();
    },
    heldPoint(role) {
      const p = placeOf(role);
      if (!p) return null;
      return { sx: p.sx, sy: p.sy, lens: p.lensPx !== null && p.onScreen && !yields(role) };
    },
    lastCounts: NO_COUNTS,
    destroy() {
      if (raf !== null) win.cancelAnimationFrame(raf);
      raf = null;
      if (wakeTimer !== null) win.clearTimeout(wakeTimer);
      wakeTimer = null;
      canvas.remove();
    },
  };
  return overlay;
}
