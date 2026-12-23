// The lens and echo sprites (spec 2026-10-25-light-projection-design.md §2,
// §4, §6): the lens (opaque ground body, halo, lief, icon, text, readout) and
// an echo's glowing title, each composed ONCE per key into the sprite store
// and then drawn with one drawImage per frame.
import { LABEL_LINE_HEIGHT } from "./label-text.ts";
import { labelLines, readoutLines, traceLeaf, type Box, type LabelLike, type LabelMeasure } from "./leaf.ts";
import { drawLeafLabels, fillLeafText, liefHue, nameFontPx, type LeafLabel, type PaintOptions } from "./leaf-draw.ts";
import { labelFontOf, labelFontSpec } from "./fonts.ts";
import type { ProjectionLayout } from "./light-projection.ts";
import type { PictureBoxOf, PictureSource } from "./pictures.ts";
import type { SpriteStore, StencilSprite } from "./stencil-sprite.ts";
import type { StylingConfig } from "./styling.ts";

/** Room for the edge stroke and glyph overhang (CSS px). */
const PAD = 2;
/** A text-only lens's halo, and an echo's glow (CSS px), as spec §2 / §4. */
const TEXT_HALO_EM = 0.55;
const ECHO_BLUR_PX = 6;
/** A text-only lens's plate (cursorLight.lensBackdrop): how far it reaches
 *  past the name, and how soft its edge is (× the lens text). */
const BACKDROP_GROW_EM = 0.3;
const BACKDROP_BLUR_EM = 0.45;

const lensStylingMemo = new WeakMap<StylingConfig, StylingConfig>();
/** The lens's styling: the theme's look with icons and readout on (spec §2),
 *  one object per styling so the font and shape memos keep hitting. */
export function lensStyling(styling: StylingConfig): StylingConfig {
  let s = lensStylingMemo.get(styling);
  if (!s) { s = { ...styling, look: { ...styling.look, icons: true, readout: true, lens: true } }; lensStylingMemo.set(styling, s); }
  return s;
}

const lookIdMemo = new WeakMap<StylingConfig, string>();
/** A stable identity of what a sprite's drawing reads from the styling (the
 *  look, the lief's shape and colours, the label face): equal themes give the
 *  same string, so a fresh-but-equal styling object hits the cache. */
export function lookId(styling: StylingConfig): string {
  let id = lookIdMemo.get(styling);
  if (id === undefined) {
    id = JSON.stringify([
      styling.look, styling.leaf, styling.glass, styling.labelWeight, styling.labelStrokePx, styling.selectionGlow,
      styling.dotGlyphRadiusEm, styling.frond.stem, styling.projection.pathLight, styling.projection.ray,
    ]);
    lookIdMemo.set(styling, id);
  }
  return id;
}

/** The renderer's pictures, for the lens (spec 2026-10-29 §3): the picture
 *  box (the lens's: pictures.lensPx, capped by `viewShort`, the view's shorter
 *  side in CSS px; absent → no cap) and the host's bitmaps. */
export interface LensPictures { picOf: PictureBoxOf; source?: PictureSource | undefined; viewShort?: number | undefined }

/** The painter's picture box for the lens item: the lens's box (`restPx`: the original's px at rest). */
function lensPicOf(pics: LensPictures, restPx: number): (lp: LabelLike, px: number) => { w: number; h: number } | null | undefined {
  const viewShort = pics.viewShort ?? Infinity;
  return (lp, px) => pics.picOf(lp, px, { viewShort, restPx });
}

/** The lens's paint options: its pictures, when it has them (`restPx`: the original's px at rest). */
export function lensPaintOptions(measure: LabelMeasure, dpr: number, pics: LensPictures | undefined, restPx: number): PaintOptions {
  return pics ? { measure, dpr, pic: lensPicOf(pics, restPx), pictures: pics.source } : { measure, dpr };
}

const quarter = (v: number): number => Math.round(v * 4) / 4;
const pad = (b: Box, p: number): Box => ({ minX: b.minX - p, minY: b.minY - p, maxX: b.maxX + p, maxY: b.maxY + p });

/** The lens sprite; (x, y) relative to L.item's text anchor (sx, sy). Null
 *  over budget (the caller draws the lens live, without its halo). A
 *  picture lens (`pics`) paints its picture at the best bitmap held, keyed by
 *  that bitmap's width: a sharper one arriving rebuilds the sprite. */
export function lensSprite(store: SpriteStore, L: ProjectionLayout, styling: StylingConfig, light: string,
  measure: LabelMeasure, dpr: number, pics?: LensPictures): StencilSprite | null {
  const it = L.item;
  const ls = lensStyling(styling);
  const cl = styling.cursorLight;
  const ground = styling.atmosphere.ground;
  // lensPx to ¼ px: a zoom does not re-compose every frame (the sprite drawn
  // at its own size is within ⅛ px). The readout (size, date) and the icon's
  // type are keyed so a changed file shows.
  const readout = `${readoutLines(it.lp, "organic").join("/")}/${readoutLines(it.lp, "retro").join("/")}`;
  // A picture lens: its box (the dims may arrive after the first lens) and the bitmap held for it.
  const pl = L.leaf?.shape === "picture" ? L.leaf : null;
  const bmp = pl ? pics?.source?.bitmap(pl.path, Math.max(pl.L, 2 * pl.b - pl.caption) * dpr) : undefined;
  const picKey = pl ? `|pic:${quarter(pl.L)}x${quarter(2 * pl.b)}:${(bmp as { width?: number } | undefined)?.width ?? 0}` : "";
  const key = `lens|${L.id}|${it.lp.label}|${it.lp.anchorH}|${it.lp.anchorV}|${quarter(L.lensPx)}|${it.color}|${liefHue(it, ls)}|${it.selected}|${it.onPath === true}|${readout}|${it.lp.fileType ?? ""}|${it.lp.ext ?? ""}|${light}|${ground}|${cl.lensHaloEm}|${cl.lensBackdrop}|${lookId(styling)}|${dpr}${picKey}`;
  const blur = (L.leaf ? cl.lensHaloEm : TEXT_HALO_EM) * L.lensPx;
  const bounds = pad({ minX: L.lensBox.minX - it.sx, maxX: L.lensBox.maxX - it.sx, minY: L.lensBox.minY - it.sy, maxY: L.lensBox.maxY - it.sy },
    Math.ceil(2 * blur) + PAD);
  return store.get(key, bounds, dpr, (ctx) => {
    const at0: LeafLabel = { ...it, sx: 0, sy: 0, rayEndX: it.rayEndX - it.sx, rayEndY: it.rayEndY - it.sy };
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.shadowColor = light;
    ctx.shadowBlur = blur * dpr; // shadows ignore the transform: device px
    if (L.leaf) {
      // The opaque body (whatever bodyOpacity) and, behind it, the halo.
      ctx.fillStyle = ground;
      ctx.beginPath();
      traceLeaf(ctx, L.leaf, 0, 0);
      ctx.fill();
    } else {
      const fpx = nameFontPx(at0, false);
      if (cl.lensBackdrop > 0) {
        // The plate: the name's box grown by a little, its edge blurred out
        // within the sprite's own margin (2 × blur), under the glow.
        const b = L.lensBox, grow = BACKDROP_GROW_EM * L.lensPx;
        const x = b.minX - it.sx - grow, y = b.minY - it.sy - grow;
        const w = b.maxX - b.minX + 2 * grow, h = b.maxY - b.minY + 2 * grow;
        // The fill lies over its own shadow, so each takes the share that
        // together come to the opacity asked.
        ctx.globalAlpha = 1 - Math.sqrt(1 - Math.min(1, cl.lensBackdrop));
        ctx.fillStyle = ground;
        ctx.shadowColor = ground;
        ctx.shadowBlur = BACKDROP_BLUR_EM * L.lensPx * dpr;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, Math.min(w, h) / 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.shadowColor = light;
        ctx.shadowBlur = blur * dpr;
      }
      ctx.font = labelFontOf(labelFontSpec(it.lp, ls), fpx);
      ctx.fillStyle = light;
      fillLeafText(ctx, it.lp, false, fpx, 0, 0, 0);
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
    drawLeafLabels(ctx, [at0], ls, lensPaintOptions(measure, dpr, pics, L.restPx));
  });
}

/** An echo's sprite: the lens's title, every line it wraps to, centred on
 *  (0, 0) at the lens's font size, in `color` with a soft glow. (x, y)
 *  relative to the echo centre. */
export function echoSprite(store: SpriteStore, L: ProjectionLayout, styling: StylingConfig, color: string,
  measure: LabelMeasure, dpr: number): StencilSprite | null {
  const lp = L.item.lp;
  const { fpx, lines, halfW, halfH } = echoMetrics(L, measure);
  const lineH = fpx * LABEL_LINE_HEIGHT;
  const n = lines.length;
  const key = `echo|${L.id}|${lp.label}|${fpx}|${color}|${lookId(styling)}|${dpr}`;
  const bounds = pad({ minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH }, Math.ceil(2 * ECHO_BLUR_PX) + PAD);
  return store.get(key, bounds, dpr, (ctx) => {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.font = labelFontOf(labelFontSpec(lp, styling), fpx);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = ECHO_BLUR_PX * dpr;
    for (let i = 0; i < n; i++) ctx.fillText(lines[i]!, 0, (i - (n - 1) / 2) * lineH + 0.3 * fpx);
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
  });
}

/** An echo's title box, unpadded and centred on (0, 0): its font px, lines
 *  and half extents. Glyphs run 0.8 em above the baseline to 0.2 below
 *  (labelTextBox): each baseline sits 0.3 em under its line's centre. */
function echoMetrics(L: ProjectionLayout, measure: LabelMeasure): { fpx: number; lines: string[]; halfW: number; halfH: number } {
  const lp = L.item.lp;
  const fpx = nameFontPx(L.item, L.leaf !== null);
  const lines = labelLines(lp);
  const m = measure(lp);
  let halfW = 0;
  for (const line of lines) halfW = Math.max(halfW, m(line, fpx) / 2);
  const halfH = ((lines.length - 1) * fpx * LABEL_LINE_HEIGHT) / 2 + 0.5 * fpx;
  return { fpx, lines, halfW, halfH };
}

/** The echo's title size (CSS px, before its scale): what echoPlaces clears the lens by. */
export function echoSize(L: ProjectionLayout, measure: LabelMeasure): { w: number; h: number } {
  const e = echoMetrics(L, measure);
  return { w: 2 * e.halfW, h: 2 * e.halfH };
}
