// The light's sprite store (spec 2026-10-25-light-projection-design.md §6):
// the lens and each echo's glowing title, composed ONCE per key on an
// offscreen surface and then reused — one drawImage apiece per frame.
import type { Box } from "./leaf.ts";

export interface SpriteSurface { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D }
export type SurfaceFactory = (w: number, h: number) => SpriteSurface | null;
/** A drawn sprite; (x, y, w, h) in CSS px relative to the label's text anchor. */
export interface StencilSprite { image: CanvasImageSource; x: number; y: number; w: number; h: number }
/** Larger sprites (device px) are skipped: the lens draws live (bounded memory). */
export const MAX_SPRITE_PX = 4_000_000;
/** Total device pixels the cache may hold (~32 MB at 4 B/px); oldest evicted first. */
export const MAX_CACHE_PX = 8_000_000;

/** A cache of sprites composed once per key (lens, echo), in one budget:
 *  LRU past `capacity`, oldest evicted past MAX_CACHE_PX, and a sprite past
 *  MAX_SPRITE_PX is never composed (null, remembered). */
export interface SpriteStore {
  /** The sprite for `key`, composing it on a miss: `compose` paints in CSS px
   *  about the sprite's origin; `bounds` (that origin's coordinates) is what it
   *  covers, rounded outward. Null without a surface or over budget. */
  get(key: string, bounds: Box, dpr: number, compose: (ctx: CanvasRenderingContext2D) => void): StencilSprite | null;
  clear(): void;
  readonly size: number;
  /** Device pixels held by the cached sprites. */
  readonly px: number;
}

export function createSpriteStore(make: SurfaceFactory, capacity = 16): SpriteStore {
  const cache = new Map<string, { sprite: StencilSprite | null; px: number }>();
  let total = 0;
  const evict = (key: string): void => { total -= cache.get(key)!.px; cache.delete(key); };
  return {
    get(key, b, dpr, compose) {
      const hit = cache.get(key);
      if (hit !== undefined) { cache.delete(key); cache.set(key, hit); return hit.sprite; }
      const x = Math.floor(b.minX), y = Math.floor(b.minY);
      const w = Math.ceil(b.maxX) - x, h = Math.ceil(b.maxY) - y;
      const dw = Math.max(1, Math.ceil(w * dpr)), dh = Math.max(1, Math.ceil(h * dpr));
      let sprite: StencilSprite | null = null;
      let px = 0;
      if (dw * dh <= MAX_SPRITE_PX) {
        const s = make(dw, dh);
        if (s) {
          s.ctx.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr);
          compose(s.ctx);
          sprite = { image: s.canvas, x, y, w, h };
          px = dw * dh;
        }
      }
      cache.set(key, { sprite, px });
      total += px;
      while (cache.size > capacity || (total > MAX_CACHE_PX && cache.size > 1)) evict(cache.keys().next().value!);
      return sprite;
    },
    clear() { cache.clear(); total = 0; },
    get size() { return cache.size; },
    get px() { return total; },
  };
}

/** Offscreen surfaces from the overlay's own document (a pop-out has its own). */
export function domSurface(doc: Document): SurfaceFactory {
  return (w, h) => {
    const canvas = doc.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    return ctx ? { canvas, ctx } : null;
  };
}
