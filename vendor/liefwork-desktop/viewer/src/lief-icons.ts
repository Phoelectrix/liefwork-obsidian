// File-type icons: two sets, "familiar" (a page with a coloured mark, in its own
// colours) and "line" (strokes in the caller's colour); mock-up famIcon and
// lineIcon. They are drawn once per (kind, style, 0.5 px size bucket, colour,
// DPR) onto an offscreen sprite and reused (an LRU like stencil-sprite.ts). The
// familiar set ignores the caller's colour, so its key carries none.
import type { FileType } from "./file-types.ts";
import type { SurfaceFactory } from "./stencil-sprite.ts";

export type IconKind = "doc" | "note" | "sheet" | "pdf" | "code" | "audio" | "archive" | "image" | "video" | "misc";
/** "familiar": a page with a folded corner and a coloured mark, in the set's own
 *  colours; "line": strokes in the caller's colour (mock-up famIcon / lineIcon). */
export type IconStyle = "familiar" | "line";

/** The icon a file takes: by type, with `.pdf` its own (notes → note, docs → doc,
 *  data → sheet; no type or an unknown one → misc). */
export function iconKindOf(t: FileType | undefined, ext: string): IconKind {
  switch (t) {
    case "docs": return ext === "pdf" ? "pdf" : "doc";
    case "notes": return "note";
    case "data": return "sheet";
    case "images": return "image";
    case "audio": return "audio";
    case "video": return "video";
    case "code": return "code";
    case "archives": return "archive";
    default: return "misc";
  }
}

type Ctx = CanvasRenderingContext2D;

/** The familiar set's colours (mock-up famIcon). */
const FAM = {
  page: "#F4F6FA", fold: "#C3CAD6",
  doc: "#2B7DE9", note: "#8FA0BD", sheet: "#1FA463", pdf: "#E5484D", code: "#5F7300",
  audio: "#E0559A", image: "#AD36A7", video: "#8A3DB8",
  box: "#C9A227", lid: "#E7C24A", seam: "#6B5510",
} as const;

const TAU = 6.283185307179586;

/** One icon centred at (cx, cy), `sz` px across, at `alpha`. "familiar" ignores
 *  `col` and uses the set's own colours; "line" draws in `col` only. */
export function drawIcon(ctx: Ctx, kind: IconKind, cx: number, cy: number, sz: number, col: string, style: IconStyle, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  if (style === "familiar") drawFamiliar(ctx, kind, cx - sz / 2, cy - sz / 2, sz); else drawLine(ctx, kind, cx, cy, sz, col);
  ctx.restore();
}

function drawFamiliar(ctx: Ctx, kind: IconKind, x: number, y: number, s: number): void {
  const sw = Math.max(0.8, s * 0.085);
  ctx.lineWidth = sw; ctx.lineCap = "butt"; ctx.lineJoin = "miter";
  if (kind === "archive") {
    const bx = x + s * 0.08, by = y + s * 0.2, bw = s * 0.84, bh = s * 0.72;
    ctx.fillStyle = FAM.box; ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(bx, by, bw, bh, s * 0.08); else ctx.rect(bx, by, bw, bh);
    ctx.fill();
    ctx.fillStyle = FAM.lid; ctx.fillRect(bx, by, bw, s * 0.2);
    ctx.strokeStyle = FAM.seam; ctx.setLineDash([sw, sw]);
    ctx.beginPath(); ctx.moveTo(x + s / 2, y + s * 0.4); ctx.lineTo(x + s / 2, y + s * 0.76); ctx.stroke();
    return;
  }
  const w = s * 0.78, h = s, f = s * 0.26, x0 = x + (s - w) / 2, y0 = y;
  ctx.fillStyle = FAM.page; ctx.beginPath();
  ctx.moveTo(x0, y0); ctx.lineTo(x0 + w - f, y0); ctx.lineTo(x0 + w, y0 + f); ctx.lineTo(x0 + w, y0 + h); ctx.lineTo(x0, y0 + h); ctx.closePath(); ctx.fill();
  ctx.fillStyle = FAM.fold; ctx.beginPath();
  ctx.moveTo(x0 + w - f, y0); ctx.lineTo(x0 + w - f, y0 + f); ctx.lineTo(x0 + w, y0 + f); ctx.closePath(); ctx.fill();
  const lx = x0 + w * 0.18, lw = w * 0.64;
  switch (kind) {
    case "sheet": {
      ctx.strokeStyle = FAM.sheet; ctx.strokeRect(lx, y0 + h * 0.42, lw, h * 0.42);
      ctx.beginPath(); ctx.moveTo(lx, y0 + h * 0.63); ctx.lineTo(lx + lw, y0 + h * 0.63);
      ctx.moveTo(lx + lw / 2, y0 + h * 0.42); ctx.lineTo(lx + lw / 2, y0 + h * 0.84); ctx.stroke();
      break;
    }
    case "code": {
      const cy = y0 + h * 0.62, a = h * 0.14;
      ctx.strokeStyle = FAM.code; ctx.beginPath();
      ctx.moveTo(lx + lw * 0.32, cy - a); ctx.lineTo(lx + lw * 0.02, cy); ctx.lineTo(lx + lw * 0.32, cy + a);
      ctx.moveTo(lx + lw * 0.68, cy - a); ctx.lineTo(lx + lw * 0.98, cy); ctx.lineTo(lx + lw * 0.68, cy + a); ctx.stroke();
      break;
    }
    case "audio": {
      const nx = x0 + w * 0.4, ny = y0 + h * 0.74;
      ctx.fillStyle = FAM.audio; ctx.beginPath(); ctx.arc(nx, ny, h * 0.1, 0, TAU); ctx.fill();
      ctx.strokeStyle = FAM.audio; ctx.beginPath();
      ctx.moveTo(nx + h * 0.09, ny); ctx.lineTo(nx + h * 0.09, ny - h * 0.34); ctx.lineTo(nx + h * 0.09 + w * 0.26, ny - h * 0.28); ctx.stroke();
      break;
    }
    case "pdf":
      ctx.fillStyle = FAM.pdf; ctx.fillRect(x0, y0 + h * 0.52, w, h * 0.3);
      break;
    case "image": {
      ctx.fillStyle = FAM.image; ctx.beginPath();
      ctx.moveTo(lx, y0 + h * 0.84); ctx.lineTo(lx + lw * 0.38, y0 + h * 0.58); ctx.lineTo(lx + lw * 0.62, y0 + h * 0.74);
      ctx.lineTo(lx + lw * 0.8, y0 + h * 0.62); ctx.lineTo(lx + lw, y0 + h * 0.84); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(lx + lw * 0.74, y0 + h * 0.46, h * 0.07, 0, TAU); ctx.fill();
      break;
    }
    case "video":
      ctx.fillStyle = FAM.video; ctx.beginPath();
      ctx.moveTo(lx + lw * 0.2, y0 + h * 0.46); ctx.lineTo(lx + lw * 0.86, y0 + h * 0.65); ctx.lineTo(lx + lw * 0.2, y0 + h * 0.84); ctx.closePath(); ctx.fill();
      break;
    default: { // doc, note, misc: three lines
      ctx.strokeStyle = kind === "doc" ? FAM.doc : FAM.note; ctx.beginPath();
      ctx.moveTo(lx, y0 + h * 0.46); ctx.lineTo(lx + lw, y0 + h * 0.46);
      ctx.moveTo(lx, y0 + h * 0.62); ctx.lineTo(lx + lw, y0 + h * 0.62);
      ctx.moveTo(lx, y0 + h * 0.78); ctx.lineTo(lx + lw * 0.6, y0 + h * 0.78); ctx.stroke();
    }
  }
}

function drawLine(ctx: Ctx, kind: IconKind, cx: number, cy: number, sz: number, col: string): void {
  const h = sz / 2, lw = Math.max(1, sz * 0.09), x = cx - h, y = cy - h;
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
  // The mock-up's lineIcon: butt caps and miter joins, except the page outline's round join;
  // the kept image and video drawings stay round.
  const soft = kind === "image" || kind === "video";
  ctx.lineCap = soft ? "round" : "butt";
  ctx.lineJoin = soft || !(kind === "sheet" || kind === "code" || kind === "archive" || kind === "audio") ? "round" : "miter";
  const rr = (x0: number, y0: number, w: number, hh: number, r: number): void => {
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x0, y0, w, hh, r); else ctx.rect(x0, y0, w, hh);
  };
  ctx.beginPath();
  switch (kind) {
    case "sheet":
      ctx.rect(x + sz * 0.1, y + sz * 0.14, sz * 0.8, sz * 0.72); ctx.stroke(); ctx.beginPath();
      ctx.moveTo(x + sz * 0.1, y + sz * 0.5); ctx.lineTo(x + sz * 0.9, y + sz * 0.5);
      ctx.moveTo(x + sz * 0.5, y + sz * 0.14); ctx.lineTo(x + sz * 0.5, y + sz * 0.86); ctx.stroke();
      break;
    case "code":
      ctx.moveTo(x + sz * 0.38, y + sz * 0.22); ctx.lineTo(x + sz * 0.1, y + sz * 0.5); ctx.lineTo(x + sz * 0.38, y + sz * 0.78);
      ctx.moveTo(x + sz * 0.62, y + sz * 0.22); ctx.lineTo(x + sz * 0.9, y + sz * 0.5); ctx.lineTo(x + sz * 0.62, y + sz * 0.78); ctx.stroke();
      break;
    case "archive":
      ctx.rect(x + sz * 0.1, y + sz * 0.2, sz * 0.8, sz * 0.26); ctx.stroke(); ctx.beginPath();
      ctx.rect(x + sz * 0.1, y + sz * 0.54, sz * 0.8, sz * 0.26); ctx.stroke();
      break;
    case "audio":
      for (const [dx, up] of [[0.2, 0.2], [0.4, 0.5], [0.6, 0.34], [0.8, 0.44]] as const) {
        ctx.moveTo(x + dx * sz, y + sz * 0.7); ctx.lineTo(x + dx * sz, y + sz * (0.7 - up));
      }
      ctx.stroke();
      break;
    case "image": { // the existing line icon, kept
      const w = sz * 0.82, hh = sz * 0.64;
      rr(cx - w / 2, cy - hh / 2, w, hh, sz * 0.1); ctx.stroke(); ctx.beginPath();
      ctx.moveTo(cx - w / 2, cy + hh * 0.3); ctx.lineTo(cx - w * 0.12, cy - hh * 0.05); ctx.lineTo(cx + w * 0.1, cy + hh * 0.18);
      ctx.lineTo(cx + w * 0.28, cy + hh * 0.02); ctx.lineTo(cx + w / 2, cy + hh * 0.26); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + w * 0.2, cy - hh * 0.2, sz * 0.07, 0, TAU); ctx.fill();
      break;
    }
    case "video": { // the existing line icon, kept
      const w = sz * 0.82, hh = sz * 0.62;
      rr(cx - w / 2, cy - hh / 2, w, hh, sz * 0.12); ctx.stroke(); ctx.beginPath();
      ctx.moveTo(cx - sz * 0.1, cy - sz * 0.16); ctx.lineTo(cx + sz * 0.18, cy); ctx.lineTo(cx - sz * 0.1, cy + sz * 0.16); ctx.closePath(); ctx.fill();
      break;
    }
    default: { // doc, note, pdf, misc: the page outline with its folded corner
      const w = sz * 0.72, x0 = x + (sz - w) / 2, f = sz * 0.24;
      ctx.moveTo(x0, y); ctx.lineTo(x0 + w - f, y); ctx.lineTo(x0 + w, y + f); ctx.lineTo(x0 + w, y + sz); ctx.lineTo(x0, y + sz); ctx.closePath(); ctx.stroke();
    }
  }
}

// ── Sprites ────────────────────────────────────────────────────────────────
/** A drawn icon; (x, y, w, h) in CSS px relative to the icon's centre. */
export interface Sprite { image: CanvasImageSource; x: number; y: number; w: number; h: number }
export interface IconSprites {
  /** The icon `kind` drawn `px` across (bucketed to 0.5 px) in `color`, or null
   *  when no surface can be made (draw it as vectors instead). */
  get(kind: string, style: IconStyle, px: number, color: string, dpr: number): Sprite | null;
  clear(): void;
  readonly size: number;
}

/** Icons are cached per 0.5 px of size. */
export const ICON_BUCKET_PX = 0.5;
const MAX_ENTRIES = 512;

/** The icon sprite cache: an LRU (oldest first out) holding at most `capPx`
 *  device pixels of sprites and MAX_ENTRIES of them. A look change never shows
 *  a stale icon: the style, and for the line set the colour, are in the key, and the canvas makes a
 *  fresh cache per mount. */
export function createIconSprites(surface: SurfaceFactory, capPx: number): IconSprites {
  const cache = new Map<string, { sprite: Sprite | null; px: number }>();
  let total = 0;
  const evict = (key: string): void => { total -= cache.get(key)!.px; cache.delete(key); };
  return {
    get(kind, style, px, color, dpr) {
      const sz = Math.max(ICON_BUCKET_PX, Math.round(px / ICON_BUCKET_PX) * ICON_BUCKET_PX);
      const key = `${kind}|${style}|${sz}|${style === "familiar" ? "" : color}|${dpr}`;
      const hit = cache.get(key);
      if (hit !== undefined) { cache.delete(key); cache.set(key, hit); return hit.sprite; }
      // Half-extent: the widest recipe (0.5·sz) plus the widest stroke's half, and a pixel.
      const e = Math.ceil(0.5 * sz + 0.7 * Math.max(1, 0.09 * sz) + 1);
      const d = Math.max(1, Math.ceil(2 * e * dpr));
      let sprite: Sprite | null = null;
      let dpx = 0;
      const s = d * d <= capPx ? surface(d, d) : null;
      if (s) {
        s.ctx.setTransform(dpr, 0, 0, dpr, e * dpr, e * dpr);
        drawIcon(s.ctx, kind as IconKind, 0, 0, sz, color, style, 1);
        sprite = { image: s.canvas, x: -e, y: -e, w: 2 * e, h: 2 * e };
        dpx = d * d;
      }
      cache.set(key, { sprite, px: dpx });
      total += dpx;
      while (cache.size > MAX_ENTRIES || (total > capPx && cache.size > 1)) evict(cache.keys().next().value!);
      return sprite;
    },
    clear() { cache.clear(); total = 0; },
    get size() { return cache.size; },
  };
}

/** Draw an icon: from its sprite when the cache gives one, else as vectors. */
export function paintIcon(
  ctx: Ctx, sprites: IconSprites | undefined, kind: IconKind, style: IconStyle,
  cx: number, cy: number, sz: number, color: string, alpha: number, dpr: number,
): void {
  const sp = sprites?.get(kind, style, sz, color, dpr) ?? null;
  if (!sp) { drawIcon(ctx, kind, cx, cy, sz, color, style, alpha); return; }
  // The sprite holds the bucketed size: scale it to the size asked for.
  const sb = Math.max(ICON_BUCKET_PX, Math.round(sz / ICON_BUCKET_PX) * ICON_BUCKET_PX), k = sz / sb;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sp.image, cx + sp.x * k, cy + sp.y * k, sp.w * k, sp.h * k);
}
