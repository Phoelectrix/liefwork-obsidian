// The overview underlay (smooth-zoom step 2, step 0): a kept picture of the
// whole coral, shown around the frozen picture while the camera moves, so a
// zoom out or a long pan never opens onto empty background.
//
// Stages (founder, 18 November 2026: zooming out from deep inside an envelope
// filled the screen with that envelope's colour — the whole-coral picture,
// magnified hundreds of times): every settled frame that does NOT hold the
// whole coral is kept too, one per zoom step (STAGE_STEP), at most MAX_STAGES,
// the newest at a step replacing the older. During motion the sharpest picture
// that covers each part of the screen is shown: the whole coral first, then the
// stages coarse to fine, each clearing what it covers before it is drawn.
//
// No extra render: after a redraw at rest that holds the whole coral, the
// skeleton canvas is copied as it is. At rest the underlay is hidden, so frames
// at rest are unchanged. During motion it is clipped to OUTSIDE the frozen
// picture's rectangle, so the two never double up.
import type { Bounds } from "../../src/types.ts";
import { compositeMotionTransform, type CompositeDelta } from "./pan-zoom-math.ts";

export interface View { tx: number; ty: number; scale: number }

/** Stages are kept one per this zoom factor (a newer capture within it replaces the older). */
export const STAGE_STEP = 2;
/** At most this many stages (each a copy of the canvas at CSS-px resolution). */
export const MAX_STAGES = 5;
/** A kept picture magnified more than this is not shown: blown up hundreds of
 *  times, one pixel of an envelope fills the screen with its colour (founder,
 *  18 November 2026), which misleads more than the plain background does. */
export const MAX_MAGNIFY = 8;
export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** True when `b`, projected through `view` (world → px), lies inside a w×h box. */
export function holdsWhole(view: View, w: number, h: number, b: Bounds): boolean {
  const x0 = b.min.x * view.scale + view.tx;
  const y0 = b.min.y * view.scale + view.ty;
  const x1 = b.max.x * view.scale + view.tx;
  const y1 = b.max.y * view.scale + view.ty;
  return x0 >= 0 && y0 >= 0 && x1 <= w && y1 <= h;
}

/** Whether a new whole-coral capture at `scale` replaces the kept one: always
 *  when none is kept or it is stale (the plant changed), else only when it is
 *  at least as sharp. */
export function shouldReplace(kept: { scale: number; stale: boolean } | null, scale: number): boolean {
  return kept === null || kept.stale || scale > kept.scale;
}

/** The stage list after keeping a capture at `scale` (newest last): it replaces
 *  any stage within STAGE_STEP of its scale, and past MAX_STAGES the oldest
 *  goes. Pure: returns the kept stages' new order and the evicted ones. */
export function keepStage<T extends { scale: number }>(stages: T[], fresh: T): { kept: T[]; dropped: T[] } {
  const near = (a: number, b: number): boolean => Math.abs(Math.log(a / b)) < Math.log(STAGE_STEP);
  const dropped = stages.filter((s) => near(s.scale, fresh.scale));
  let kept = [...stages.filter((s) => !near(s.scale, fresh.scale)), fresh];
  if (kept.length > MAX_STAGES) { dropped.push(...kept.slice(0, kept.length - MAX_STAGES)); kept = kept.slice(kept.length - MAX_STAGES); }
  return { kept, dropped };
}

/** Where the frozen picture sits on screen: the canvas (cw×ch, placed at
 *  (-mx, -my) in the motion layer) under the composite delta `d`. */
export function frozenRect(d: CompositeDelta, mx: number, my: number, cw: number, ch: number): Rect {
  const x0 = d.wx - d.a * mx;
  const y0 = d.wy - d.a * my;
  return { x0, y0, x1: x0 + d.a * cw, y1: y0 + d.a * ch };
}

/** True when `r` covers the whole w×h viewport (nothing for the underlay to fill). */
export function coversViewport(r: Rect, w: number, h: number): boolean {
  return r.x0 <= 0 && r.y0 <= 0 && r.x1 >= w && r.y1 >= h;
}

/** A CSS clip-path showing a w×h box except the rectangle `r`: the outer box
 *  clockwise, then the hole counter-clockwise through a zero-width bridge, so
 *  it holds under either fill rule. */
export function outsideRectClip(w: number, h: number, r: Rect): string {
  const p = (x: number, y: number): string => `${round(x)}px ${round(y)}px`;
  // The hole is 1 px smaller each side, so the two pictures overlap at the
  // seam rather than leave a hairline of background.
  r = { x0: r.x0 + 1, y0: r.y0 + 1, x1: r.x1 - 1, y1: r.y1 - 1 };
  return (
    "polygon(" +
    [p(0, 0), p(w, 0), p(w, h), p(0, h), p(0, 0),
      p(r.x0, r.y0), p(r.x0, r.y1), p(r.x1, r.y1), p(r.x1, r.y0), p(r.x0, r.y0), p(0, 0)].join(", ") +
    ")"
  );
}

const round = (v: number): number => Math.round(v * 10) / 10;

export interface OverviewUnderlay {
  /** Copy `src` (the skeleton canvas, drawn at `view` in its own CSS px). A
   *  frame holding the whole coral `content` becomes the overview when it is
   *  the sharpest since the last change; any other frame is kept as a stage.
   *  Returns what it was kept as, or false. */
  capture(src: HTMLCanvasElement, view: View, content: Bounds): "overview" | "stage" | false;
  /** The plant or styling changed: the overview is still shown until a new
   *  whole-coral capture replaces it, at any scale; the stages are dropped
   *  (their layout is gone). */
  markStale(): void;
  /** A composite is live: show the kept pictures at `current` (viewport px),
   *  clipped to outside the frozen picture `frozen`, in a vw×vh viewport. */
  show(current: View, frozen: Rect, vw: number, vh: number): void;
  hide(): void;
  /** Whether a whole-coral overview is kept (tests, dev reads). */
  hasCapture(): boolean;
  /** How many stages are kept (tests, dev reads). */
  stageCount(): number;
  destroy(): void;
}

/** A kept picture: its own bitmap, the view mapping world to its CSS px, and its CSS size. */
interface Kept { canvas: HTMLCanvasElement; view: View; scale: number; cw: number; ch: number; stale: boolean }

/** Install the underlay as the container's next child (put the motion layer
 *  after it, so it paints under the coral and over the atmosphere). */
export function installOverviewUnderlay(container: HTMLElement): OverviewUnderlay {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const wrap = doc.createElement("div");
  wrap.className = "lw-overview-underlay";
  wrap.style.cssText = "position:absolute; inset:0; overflow:hidden; pointer-events:none; visibility:hidden;";
  // The one on-screen canvas, viewport-sized; every motion frame composes the
  // kept pictures into it.
  const canvas = doc.createElement("canvas");
  canvas.style.cssText = "position:absolute; left:0; top:0;";
  wrap.appendChild(canvas);
  container.appendChild(wrap);

  let overview: Kept | null = null;
  let stages: Kept[] = [];
  let shown = false;
  let attempts = 0;

  /** Copy `src` into `dst` (or a new canvas) at `res` canvas px per CSS px. */
  const copy = (src: HTMLCanvasElement, cw: number, ch: number, res: number, dst?: HTMLCanvasElement): HTMLCanvasElement | null => {
    const c = dst ?? doc.createElement("canvas");
    const w = Math.max(1, Math.round(cw * res)), h = Math.max(1, Math.round(ch * res));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } // resizing clears it
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, w, h);
    if (w === src.width && h === src.height) ctx.drawImage(src, 0, 0);
    else ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, w, h);
    return c;
  };

  const release = (k: Kept): void => { k.canvas.width = 0; k.canvas.height = 0; };

  return {
    capture(src, view, content) {
      attempts++;
      wrap.dataset.captureAttempts = String(attempts); // a read for tests
      const cw = src.clientWidth, ch = src.clientHeight;
      if (cw <= 0 || ch <= 0 || src.width <= 0 || src.height <= 0) return false;
      if (holdsWhole(view, cw, ch, content)) {
        if (!shouldReplace(overview, view.scale)) return false;
        // The overview keeps the source's own resolution (it is magnified most).
        const c = copy(src, cw, ch, src.width / cw, overview?.canvas);
        if (!c) return false;
        overview = { canvas: c, view: { ...view }, scale: view.scale, cw, ch, stale: false };
        return "overview";
      }
      // A stage: CSS-px resolution (it is shown smaller than or near its own size).
      const c = copy(src, cw, ch, 1);
      if (!c) return false;
      const { kept, dropped } = keepStage(stages, { canvas: c, view: { ...view }, scale: view.scale, cw, ch, stale: false });
      dropped.forEach(release);
      stages = kept;
      return "stage";
    },
    markStale() {
      if (overview) overview.stale = true;
      stages.forEach(release);
      stages = [];
    },
    show(current, frozen, vw, vh) {
      if ((!overview && stages.length === 0) || coversViewport(frozen, vw, vh)) {
        if (shown) { wrap.style.visibility = "hidden"; shown = false; }
        return;
      }
      const dpr = Math.min(2, win?.devicePixelRatio || 1);
      const W = Math.max(1, Math.round(vw * dpr)), H = Math.max(1, Math.round(vh * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // Coarse to fine: the whole coral, then the stages by scale. Each stage
      // first clears the screen it covers, so a coarser picture never shows
      // through a finer one's empty space.
      const order = [...(overview ? [overview] : []), ...[...stages].sort((a, b) => a.scale - b.scale)];
      let drawn = 0;
      for (const k of order) {
        const d = compositeMotionTransform(k.view, current);
        const x0 = d.wx, y0 = d.wy, x1 = d.wx + d.a * k.cw, y1 = d.wy + d.a * k.ch;
        if (x1 <= 0 || y1 <= 0 || x0 >= vw || y0 >= vh) continue; // off screen
        if (d.a > MAX_MAGNIFY) continue; // blown up past reading: a wash of one colour
        if (k !== overview) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr); }
        const r = (k.cw / k.canvas.width) * d.a * dpr; // the copy's px → device px
        ctx.setTransform(r, 0, 0, r, d.wx * dpr, d.wy * dpr);
        ctx.drawImage(k.canvas, 0, 0);
        drawn++;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (drawn === 0) {
        if (shown) { wrap.style.visibility = "hidden"; shown = false; }
        return;
      }
      const clip = outsideRectClip(vw, vh, frozen);
      wrap.style.clipPath = clip;
      wrap.style.setProperty("-webkit-clip-path", clip); // older WebKit
      if (!shown) { wrap.style.visibility = "visible"; shown = true; }
    },
    hide() {
      if (!shown) return;
      wrap.style.visibility = "hidden";
      shown = false;
    },
    hasCapture: () => overview !== null,
    stageCount: () => stages.length,
    destroy() {
      wrap.remove();
      if (overview) release(overview);
      stages.forEach(release);
      overview = null;
      stages = [];
    },
  };
}
