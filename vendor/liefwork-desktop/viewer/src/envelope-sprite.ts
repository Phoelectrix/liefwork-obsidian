// Envelope sprites: a stained-glass envelope (bands clipped to its outline) is
// baked ONCE per (envelope, look, zoom bucket) on an offscreen surface and
// stamped with one drawImage per frame (mock-up bench 998-1013: a stamp is a
// small fraction of a redraw). Follows stencil-sprite.ts: an LRU in device
// pixels that never evicts a sprite stamped in the current frame (so a working
// set larger than the cap settles: what does not fit paints live). A miss never blocks the frame: it returns null, queues the bake for
// the next idle moment, and the caller draws the spectrum edge alone until the
// sprite lands (onBaked then asks for a redraw, once the whole queue drained:
// a redraw per idle slice on a big tree was a chain of full redraws, the
// zoomed-in pan freeze of 25 Oct).
//
// Alignment: a sprite covers the envelope's world bounds (minX, minY, bw, bh).
// Bucket b has scale s = 2^(b/2). `get` is given w = bw s and h = bh s (CSS px
// at the bucket's scale) and the bake maps that rectangle onto the whole
// bitmap, so `draw` paints in those CSS px; the caller's draw then applies
// scale(s) . translate(-minX, -minY) and paints in WORLD coordinates. Sprite
// pixel (u, v) is therefore world (minX + u / (dpr k s), minY + v / (dpr k s)),
// with k <= 1 the resolution the size cap forces. The caller stamps it under
// its own world->screen transform with drawImage(image, minX, minY, bw, bh),
// which maps the whole bitmap back onto those bounds whatever the live zoom or k.
import type { SurfaceFactory } from "./stencil-sprite.ts";

export interface EnvelopeSprite { image: CanvasImageSource; px: number }
export interface EnvelopeSpriteOptions {
  /** Run `fn` on a later idle frame (default: requestIdleCallback, else setTimeout).
   *  `fn` takes a `timeRemaining()` (ms) and bakes only while it stays positive,
   *  re-scheduling the rest; omitting it bakes everything queued. A slice that
   *  starts with no time left (an idle callback fired by its timeout on a busy
   *  thread, or the setTimeout fallback) bakes for MIN_BAKE_BUDGET_MS instead. */
  schedule?: (fn: (timeRemaining?: () => number) => void) => void;
  /** Called once the queue has drained and some bake landed: the host repaints. */
  onBaked?: () => void;
  /** The clock the minimum budget is measured on (default performance.now). */
  now?: () => number;
}
export interface EnvelopeSprites {
  /** The baked sprite; null (a bake queued) on a miss; "live" when it cannot be
   *  cached (does not fit beside this frame's sprites, or no surface): the caller
   *  paints it directly. On a miss at a new zoom bucket the nearest cached bucket
   *  of the same envelope is returned (stale but aligned: it is stamped over the
   *  envelope's world bounds) while the exact one bakes. `w`, `h` are the
   *  envelope's size in CSS px at the bucket's scale; `draw` paints it in those
   *  CSS px (origin top-left) on a context already scaled to the bitmap. */
  get(key: string, zoomBucket: number, draw: (ctx: CanvasRenderingContext2D) => void, w: number, h: number, dpr: number): EnvelopeSprite | "live" | null;
  /** Start a frame: sprites stamped from here on are safe from eviction until the next call. */
  beginFrame(): void;
  clear(): void;
  /** False when no offscreen canvas can be made: the caller paints directly. */
  readonly enabled: boolean;
  readonly size: number;
  /** Device pixels held. */
  readonly px: number;
}

/** Zoom buckets are powers of sqrt(2). */
export function zoomBucket(scale: number): number { return Math.round(Math.log2(Math.max(scale, 1e-9)) * 2); }
export function bucketScale(bucket: number): number { return 2 ** (bucket / 2); }

/** How many buckets either side a stale sprite may come from. */
const STALE_RADIUS = 6;
/** The budget (ms) of a slice that has no idle time: a timed-out idle
 *  callback (0 ms left) or the setTimeout fallback (no requestIdleCallback,
 *  e.g. WKWebView). Bounded, so the main thread still breathes between slices;
 *  above one bake, so a busy thread is not one sprite per 200 ms timeout. */
export const MIN_BAKE_BUDGET_MS = 8;

const defaultSchedule = (fn: (timeRemaining?: () => number) => void): void => {
  const g = globalThis as { requestIdleCallback?: (cb: (d: { timeRemaining(): number; didTimeout?: boolean }) => void, o?: { timeout: number }) => number };
  if (typeof g.requestIdleCallback === "function") {
    g.requestIdleCallback((d) => fn(d.didTimeout ? () => 0 : () => d.timeRemaining()), { timeout: 200 });
  } else setTimeout(() => fn(() => 0), 0); // no idle time known: the minimum budget
};

interface Entry { sprite: EnvelopeSprite | null; px: number; live: boolean; used: number }

export function createEnvelopeSprites(make: SurfaceFactory, capPx: number, opts: EnvelopeSpriteOptions = {}): EnvelopeSprites {
  const schedule = opts.schedule ?? defaultSchedule;
  const now = opts.now ?? (() => performance.now());
  // One sprite may take at most a quarter of the cap: a huge envelope bakes at a lower resolution.
  const perSprite = Math.max(1, Math.floor(capPx / 4));
  const cache = new Map<string, Entry>();
  let total = 0;
  let epoch = 0;
  let frame = 0;
  let queue: { id: string; epoch: number; draw: (ctx: CanvasRenderingContext2D) => void; w: number; h: number; dpr: number }[] = [];
  const queued = new Set<string>();
  let scheduled = false;
  // Some bake landed since the last onBaked (reported when the queue drains).
  let landed = false;
  let probe: boolean | undefined;
  const idOf = (key: string, b: number, dpr: number): string => `${key}|${b}|${dpr}`;
  const touch = (id: string, e: Entry): void => { e.used = frame; cache.delete(id); cache.set(id, e); };

  const bake = (job: (typeof queue)[number]): void => {
    let k = 1;
    let dw = Math.max(1, Math.ceil(job.w * job.dpr)), dh = Math.max(1, Math.ceil(job.h * job.dpr));
    if (dw * dh > perSprite) {
      k = Math.sqrt(perSprite / (dw * dh));
      dw = Math.max(1, Math.floor(job.w * job.dpr * k)); dh = Math.max(1, Math.floor(job.h * job.dpr * k));
    }
    const px = dw * dh;
    // Make room: oldest first, but never a sprite stamped this frame (evicting
    // one would only re-queue it next frame: a bake/redraw loop).
    for (const [id, e] of cache) {
      if (total + px <= capPx) break;
      if (e.used === frame) continue;
      total -= e.px;
      cache.delete(id);
    }
    if (total + px > capPx) { cache.set(job.id, { sprite: null, px: 0, live: true, used: frame }); return; }
    const s = make(dw, dh);
    if (!s) { cache.set(job.id, { sprite: null, px: 0, live: true, used: frame }); return; }
    // Bitmap pixel per CSS px of the bucket: exactly the bitmap over the envelope's CSS size.
    s.ctx.setTransform(dw / Math.max(job.w, 1e-6), 0, 0, dh / Math.max(job.h, 1e-6), 0, 0);
    job.draw(s.ctx);
    cache.set(job.id, { sprite: { image: s.canvas, px }, px, live: false, used: frame });
    total += px;
  };
  const flush = (timeRemaining?: () => number): void => {
    scheduled = false;
    // No idle time at the start (timed out / fallback): bake for the minimum budget.
    const t0 = now();
    const left = timeRemaining === undefined ? null
      : timeRemaining() > 0 ? timeRemaining
      : () => MIN_BAKE_BUDGET_MS - (now() - t0);
    while (queue.length > 0) {
      const job = queue.shift()!;
      queued.delete(job.id);
      if (job.epoch !== epoch) continue;
      bake(job);
      landed = true;
      if (left && left() <= 0) break;
    }
    if (queue.length > 0) {
      if (!scheduled) { scheduled = true; schedule(flush); }
      return;
    }
    if (landed) { landed = false; opts.onBaked?.(); }
  };

  return {
    get(key, zoomBucketIdx, draw, w, h, dpr) {
      const id = idOf(key, zoomBucketIdx, dpr);
      const hit = cache.get(id);
      if (hit !== undefined) { touch(id, hit); return hit.live ? "live" : hit.sprite; }
      if (!queued.has(id)) {
        queued.add(id);
        queue.push({ id, epoch, draw, w, h, dpr });
        if (!scheduled) { scheduled = true; schedule(flush); }
      }
      for (let d = 1; d <= STALE_RADIUS; d++) {
        for (const b of [zoomBucketIdx - d, zoomBucketIdx + d]) {
          const sid = idOf(key, b, dpr);
          const e = cache.get(sid);
          if (e && e.sprite) { touch(sid, e); return e.sprite; }
        }
      }
      return null;
    },
    beginFrame() { frame++; },
    clear() { cache.clear(); total = 0; epoch++; queue = []; queued.clear(); landed = false; },
    get enabled() { return probe ??= make(1, 1) !== null; },
    get size() { return cache.size; },
    get px() { return total; },
  };
}
