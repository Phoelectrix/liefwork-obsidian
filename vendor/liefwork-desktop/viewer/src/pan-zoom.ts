import type { Bounds } from "../../src/types.ts";
import { exceedsDragThreshold, shouldSuppressClick } from "./interaction-logic.ts";
import { computeFitTransform, computeFitTransformWithExtents, minZoomForFit, clampPanToBounds, TITLE_FIT_MARGIN_PX, type FitExtent, type Insets } from "./fit.ts";
import {
  foldWheelDeltas,
  compositeMotionTransform,
  clientPointToWorld,
  type CompositeDelta,
} from "./pan-zoom-math.ts";

const DRAG_THRESHOLD_PX = 4;
// Gap between the plant bounds and chrome edges, in px. Keeps fitted plants
// from hugging the studio panel or HUD when a branch is selected.
const CHROME_MARGIN_PX = 16;

interface ViewState {
  tx: number;
  ty: number;
  scale: number;
}

/** A frame's reading floor: the frame lands at least at `scale`, but never
 *  past the fit of `within` (so it never crops those bounds). A branch frame
 *  passes it so its sibling floor yields to the branch's own files reading. */
export type ReadFloor = { scale: number; within: Bounds };

export type PanZoomHandle = {
  /** Re-fit the camera. If focusBounds provided, focus on that; otherwise
   *  reset focus to the full plant and fit. */
  refit(focusBounds?: Bounds): void;
  /** Animated re-fit. Tweens the camera from its current transform to the
   *  transform that fits focusBounds into the viewport, over durationMs using
   *  an easeInOutCubic curve. Cancels any previous animation in progress.
   *  `whole`: focusBounds frame the whole plant, so the fit also keeps the
   *  plant's folder titles in (opts.fitExtents), as Full View does.
   *  `maxScale`: this frame's own ceiling (a branch frame's, from its own
   *  titles), used in place of opts.frameMaxZoom but never under it.
   *  `read`: a reading floor (ReadFloor), under the ceiling like minScale. */
  refitAnimated(focusBounds: Bounds, durationMs?: number, minScale?: number, whole?: boolean, maxScale?: number, read?: ReadFloor): void;
  /** Eased framing move that lands `world` at the viewport centre refitAnimated
   *  centres on (chrome insets included), at `scale` (held under the frame cap
   *  as a fit is, or under `maxScale` as refitAnimated's). The same tween as
   *  refitAnimated, far moves included; owns the camera. */
  frameAt(world: { x: number; y: number }, scale: number, durationMs?: number, maxScale?: number): void;
  /** "Rail-cam" animated move: the focal point travels ALONG the given
   *  world-space polyline (arc-length parameterised) instead of a straight line,
   *  while the scale eases from the current transform to the fit of
   *  `targetBounds`. Used to fly the camera along the coral's stems (current
   *  node → common ancestor → target) so deep-branch moves never cut across
   *  empty space. Cancels any in-flight tween; a <2-point path falls back to
   *  refitAnimated. `maxScale` and `read` as refitAnimated's. */
  flyAlongPath(path: { x: number; y: number }[], targetBounds: Bounds, durationMs?: number, maxScale?: number, read?: ReadFloor): void;
  /** Eased zoom by `factor` (>1 zooms in) about `anchorClient` (default: the
   *  viewport centre), whose world point stays fixed. Rides the composite/settle
   *  path; clamped to the zoom floor, the manual zoom ceiling and the pan bounds.
   *  Cancels any in-flight tween and owns the camera. */
  zoomBy(factor: number, anchorClient?: { x: number; y: number }, durationMs?: number): void;
  /** Eased pan by screen px: positive dx moves the view right (reveals what is
   *  to the right), positive dy moves it down. Same ride/clamps as zoomBy. */
  panBy(dxPx: number, dyPx: number, durationMs?: number): void;
  /** Continuous camera motion in rAF. vx/vy are viewport sides per second,
   *  zoomPerSec a factor per second (1 = none) about anchorClient (default
   *  centre). Call again to change it live; null eases to a stop over ~150 ms. */
  setMotion(m: { vx: number; vy: number; zoomPerSec: number; anchorClient?: { x: number; y: number } } | null): void;
  /** Eased move to an exact transform (centre-focal interpolation, as
   *  refitAnimated). Leaves camera ownership alone. `ignoreFloor` skips only
   *  the zoom floor for this animation; the pan clamp and the manual ceiling stay. */
  animateTo(target: { tx: number; ty: number; scale: number }, durationMs: number, opts?: { ignoreFloor?: boolean }): void;
  /** Update the immutable plant bounds (called after each plant rebuild).
   *  By default resets activeBounds to the new plant and refits immediately.
   *  With { preserveView: true } it keeps the current camera (re-clamped to the
   *  new bounds) instead of refitting — used for same-plant rebuilds.
   *  `reclamp: false` (with preserveView) only stores the bounds and the new
   *  floor: the camera is not moved now, and the next move or fit honours them. */
  setPlantBounds(newBounds: Bounds, opts?: { preserveView?: boolean; reclamp?: boolean }): void;
  /** Fit the whole plant again against `newBounds`, for a host whose fit
   *  inputs changed under an unmoved camera (the title face arriving): only
   *  while the camera still holds a whole-plant fit — the first fit or a
   *  reflow's, Full View, a dblclick fit, or a whole refitAnimated (the
   *  host's Fit), with no gesture, framing, scripted or restored camera since
   *  — and the viewport is usable. A held fit at rest is fitted again at once
   *  (no easing, the fit itself) and true is returned (its commit redraws); a
   *  whole refitAnimated still in flight is re-aimed at the new target and
   *  lands there (false: the landing redraws). Otherwise nothing changes. */
  refitHeldWholeFit(newBounds: Bounds): boolean;
  /** Snap the camera to an arbitrary transform and commit it to the world <g>
   *  immediately (sharp, settled) — fires onCommit + onTransformChange so a
   *  sibling canvas layer redraws at the new transform in the same tick. Used
   *  by the film camera in canvas mode. Not clamped: scripted shots position
   *  freely, matching SVG-mode applyFilmTransform. */
  setTransform(tx: number, ty: number, scale: number): void;
  /** Mark the camera as user/host-owned: stop auto-fitting on pane reflow /
   *  window resize. Call when a node is clicked (before the host opens its HUD)
   *  so the HUD-open resize can't auto-fit over the framing that follows. */
  ownCamera(): void;
  /** Whether a real user GESTURE (pan, wheel zoom, pinch) has placed the
   *  camera — deliberately narrower than the internal owned state, which any
   *  host framing or the per-click ownCamera() also sets. Cleared when Full
   *  View resumes auto-fit. Hosts use this to skip camera moves the reader
   *  didn't ask for (an owned camera is already preserved through reflows). */
  isCameraUserOwned(): boolean;
  /** Update the fit padding used by subsequent fits/refits (site `?dev` panel).
   *  Does not move the camera — the next fit, frame or resize picks it up. */
  setFitPadding(padding: number): void;
  /** Update how far past Full View the camera may pull back (a multiple of the
   *  full-view frame). Unlike setFitPadding this takes effect AT ONCE: the floor
   *  is recomputed and the camera re-clamped, so lowering the limit while the
   *  camera sits beyond it pulls it back in rather than leaving the coral
   *  outside its own limit until the next fit. */
  setZoomOutMax(zoomOutMax: number): void;
  /** Update the trackpad-pinch gain (dev panel). Takes effect on the next wheel
   *  event; there is no camera state to re-clamp. */
  setPinchZoomGain(gain: number): void;
  /** A finger's wobble (the phone form). null (the default): every pointer
   *  pans, and has its trailing click swallowed, from DRAG_THRESHOLD_PX, as
   *  always. A number: an interaction whose first pointer is a touch does so
   *  only from that many px; a mouse or a pen keeps DRAG_THRESHOLD_PX. A
   *  value that is not a finite number >= 0 counts as null. Takes effect on
   *  the next first pointer down. */
  setTouchSlop(px: number | null): void;
  /** Map a client point to world coordinates. Correct even mid-motion: during
   *  the settle window / frame tween the motion layer carries a live CSS
   *  transform, so the svg's gBCR is shifted+scaled by the composite delta —
   *  this inverts through the PAINTED wrapper against the settled transform
   *  instead of naively inverting the live state (which would be off by the
   *  wrapper translation). Use this for hit-testing canvas-rendered content. */
  clientToWorld(clientX: number, clientY: number): { x: number; y: number };
  /** Remove the window resize listener + ResizeObserver and cancel any
   *  in-flight animation. Call on mount teardown so a closed pop-out window
   *  leaves no listeners behind. */
  destroy(): void;
};

export interface PanZoomOptions {
  /** Canvas-mode node hit-test for the dblclick camera reset: blocks rendered
   *  on a sibling canvas have no DOM, so `closest('[data-block-id]')` can never
   *  match — the host injects this instead. Return true when a node (not empty
   *  space) is under the client point; the whole-plant refit is then skipped so
   *  double-clicking a node doesn't yank the camera. */
  isNodeAt?: (clientX: number, clientY: number) => boolean;
  /** False: a resize of the window or the element neither refits nor moves the camera (a still's fixed
   *  camera: its host never changes size). Default true. */
  followResize?: boolean;
  /** Symmetric fit padding (fraction of the available viewport), passed
   *  through from `styling.camera.fitPadding`. Defaults to 0.12 (today's
   *  hardcoded value) when absent, so a default-configured caller sees no
   *  behaviour change. */
  fitPadding?: number;
  /** Extra viewport inset in CSS px on every side, read at each fit — the
   *  host reserves room for screen-space label offsets the world bounds can't
   *  express (the meristem screen lift, skeleton-canvas meristemLiftInsetPx). */
  extraInsetPx?: () => number;
  /** The whole plant's folder titles as screen-anchored boxes (fit.ts
   *  FitExtent: a world anchor and the px the title's box reaches from it at
   *  its largest drawn size), read at each whole-plant fit (the first fit,
   *  Full View, a dblclick, refitAnimated(..., whole) and the zoom floor). With
   *  it those fits solve for the titles exactly (computeFitTransformWithExtents)
   *  and leave out `extraInsetPx`, which only stood in for them; focused
   *  framings keep the inset. `at`: the bounds-only fit's scale (no label
   *  inset) and the viewport: no title-aware fit is larger, so titles sized
   *  there bound the sizes they are drawn at under the solved fit. */
  fitExtents?: (at: { scale: number; width: number; height: number }) => readonly FitExtent[];
  /** How far past Full View the camera may be pulled back, as a multiple of the
   *  full-view frame — `styling.camera.zoomOutMax`. Unset falls back to the
   *  shipped default (2), so every surface pulls back the same distance. */
  zoomOutMax?: number;
  /** How much harder a trackpad pinch zooms than a two-finger scroll of the
   *  same delta — `styling.camera.pinchZoomGain`. Unset falls back to the
   *  shipped default, so every surface pinches alike. */
  pinchZoomGain?: number;
  /** Ceiling on the zoom any FIT or FRAME may land at, queried live at each
   *  framing call so it tracks knob changes with no re-plumbing. Framing
   *  near-zero bounds (a brand-new one-lief branch) otherwise fits at 20–30×.
   *  Caps automatic framing only; manual zoom has its own ceiling (userMaxZoom).
   *  A branch frame may carry its own, higher one (refitAnimated, frameAt,
   *  flyAlongPath `maxScale`); the whole-plant fits and the zoom floor use this. */
  frameMaxZoom?: () => number;
  /** Ceiling on MANUAL zoom (wheel, pinch, zoomBy, animateTo), read live.
   *  The host's value is used as given (it may pass 200×); absent, junk or
   *  ≤ 0 = the bare 200× ceiling. */
  userMaxZoom?: () => number;
  /** Called on a double-click on empty space just before its whole-plant
   *  refit, so a host can first restore its real plant bounds (the desktop
   *  mount ends an opening frame's box here). */
  beforeFullViewDblClick?: () => void;
  /** Called on every viewport resize (window resize or a reflow the
   *  ResizeObserver sees), with the new layout size, before the resize's own
   *  fit or re-clamp. A view returned is adopted as the camera (owning it, as
   *  setTransform does), then re-clamped and applied in the same single redraw;
   *  null leaves the resize as it would be. The desktop mount re-applies its
   *  opening frame here. */
  onViewportResize?: (viewport: { width: number; height: number }) => { tx: number; ty: number; scale: number } | null;
  /** Called each time the composited motion transform is written (with the
   *  delta and the live view) and once when it is cleared (null). The desktop
   *  mount shows its overview underlay around the frozen picture here. */
  onComposite?: (delta: CompositeDelta | null, current: { tx: number; ty: number; scale: number }) => void;
  /** Redraw during motion when a redraw is cheap (read live). Off or absent:
   *  motion always stretches the frozen picture and redraws once at rest.
   *  On: a motion frame redraws (commits) when the last redraw took at most
   *  LIVE_REDRAW_MAX_MS of script and its whole frame (raster included) kept
   *  to one display frame; up to PERIODIC_REDRAW_MAX_MS it redraws now and
   *  then (at most a quarter of the time); above that, only at rest. */
  liveMotion?: () => boolean;
  /** Called after a commit when nothing is in flight: no tween, no settle
   *  timer, not compositing, no live motion. Not called from a far move's
   *  redraws on the way, nor from a live-motion redraw: only when the view is
   *  at rest. It follows the host's own onTransformChange for the same commit.
   *  It can fire synchronously inside installPanZoom (the initial fit),
   *  before the handle is returned. */
  onSettled?: () => void;
}

/** A redraw this cheap (ms of script) runs on every motion frame. */
export const LIVE_REDRAW_MAX_MS = 8;

/** A framing move (refitAnimated) whose zoom changes by this factor or more,
 *  in or out, is a FAR move: geometric zoom, a longer run and redraws on the way. */
export const FAR_FRAME_RATIO = 4;
/** A far move redraws when its frozen picture is stretched (or shrunk) past
 *  this factor, or carried this share of the viewport's shorter side. */
export const FAR_REDRAW_STRETCH = 2;
export const FAR_REDRAW_SHIFT = 0.4;
/** When a redraw costs more than FAR_SLOW_REDRAW_MS, the stretch allowed is this. */
export const FAR_REDRAW_STRETCH_SLOW = 3;
export const FAR_SLOW_REDRAW_MS = 80;
/** A far move's duration: the plain one plus FAR_FRAME_MS_PER_DOUBLING for
 *  each doubling of zoom past FAR_FRAME_RATIO, up to FAR_FRAME_MAX_MS. */
export const FAR_FRAME_MS_PER_DOUBLING = 300;
export const FAR_FRAME_MAX_MS = 2000;
export function farFrameMs(baseMs: number, ratio: number): number {
  const extra = Math.max(0, Math.log2(ratio / FAR_FRAME_RATIO)) * FAR_FRAME_MS_PER_DOUBLING;
  return Math.min(Math.max(baseMs, FAR_FRAME_MAX_MS), baseMs + extra);
}
/** Up to this cost a redraw runs now and then during motion. */
export const PERIODIC_REDRAW_MAX_MS = 40;
/** A redraw's whole frame (its start to the next animation frame) longer
 *  than this overran the display frame: the frame, not the script, is then
 *  its cost. Between one 60 Hz frame (16.7) and two (33.3). */
export const FRAME_OVERRUN_MS = 24;
/** A periodic redraw waits this many times its own cost, and at least
 *  PERIODIC_REDRAW_MIN_GAP_MS, since the last one. */
export const PERIODIC_REDRAW_GAP = 4;
export const PERIODIC_REDRAW_MIN_GAP_MS = 120;

type Pt = { x: number; y: number };

/** Densify a polyline into a smooth CENTRIPETAL Catmull-Rom curve through every
 *  input point (Barry-Goldman form, alpha = 0.5). Centripetal parameterisation
 *  is loop- and cusp-free even for unevenly spaced points with sharp angles — so
 *  the camera rounds the coral's fishbone corners gracefully, with no overshoot
 *  wiggle, while still threading each node (tied to the geometry). Coincident
 *  points are dropped first (a rebuild can leave the start on top of a waypoint);
 *  <3 distinct points → returned unchanged (a single segment is already
 *  straight). */
function catmullRomDensify(input: Pt[], samplesPerSeg = 16, alpha = 0.5): Pt[] {
  // Drop consecutive duplicates so knot spacings never collapse to zero.
  const pts: Pt[] = [];
  for (const p of input) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) pts.push(p);
  }
  if (pts.length < 3) return pts;

  const clamp = (i: number): Pt => pts[Math.max(0, Math.min(pts.length - 1, i))]!;
  const knot = (t: number, a: Pt, b: Pt): number => t + Math.pow(Math.hypot(b.x - a.x, b.y - a.y), alpha);
  const lerp = (a: Pt, b: Pt, ta: number, tb: number, t: number): Pt => {
    if (tb - ta <= 1e-9) return a;
    const f = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  };

  const out: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = clamp(i - 1), p1 = clamp(i), p2 = clamp(i + 1), p3 = clamp(i + 2);
    const t0 = 0;
    const t1 = knot(t0, p0, p1);
    const t2 = knot(t1, p1, p2);
    const t3 = knot(t2, p2, p3);
    const isLast = i === pts.length - 2;
    const count = samplesPerSeg + (isLast ? 1 : 0);
    for (let s = 0; s < count; s++) {
      const t = t1 + ((t2 - t1) * s) / samplesPerSeg;
      const a1 = lerp(p0, p1, t0, t1, t);
      const a2 = lerp(p1, p2, t1, t2, t);
      const a3 = lerp(p2, p3, t2, t3, t);
      const b1 = lerp(a1, a2, t0, t2, t);
      const b2 = lerp(a2, a3, t1, t3, t);
      out.push(lerp(b1, b2, t1, t2, t));
    }
  }
  return out;
}

/** Densify a single quadratic Bézier (start → control → end) into a polyline.
 *  Unlike a Catmull-Rom through the same three points, a quadratic Bézier has
 *  strictly monotonic curvature — it bows ONE way toward the control and never
 *  overshoots or S-curves. That makes it the smoothest camera arc with the
 *  fewest changes of direction: a single graceful bend (or a near-straight glide
 *  when the three points are roughly collinear). */
function quadBezierDensify(p0: Pt, p1: Pt, p2: Pt, samples = 48): Pt[] {
  const out: Pt[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = s / samples;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return out;
}

/** How far the camera bows toward its (junction) control point on a framing
 *  move: 1 = the full geometry-tied bow, 0 = a straight glide. Lower = gentler.
 *  Applied by pulling the control point toward the start→target chord midpoint,
 *  so the path keeps its bend direction but loses the loop. */
const CAMERA_BOW = 0.45;

/** Ease a Bézier control point toward the chord midpoint by `CAMERA_BOW`, so a
 *  far-off junction gives a gentle bend rather than a loop. */
function gentleControl(p0: Pt, ctrl: Pt, p2: Pt): Pt {
  const mx = (p0.x + p2.x) / 2;
  const my = (p0.y + p2.y) / 2;
  return { x: mx + CAMERA_BOW * (ctrl.x - mx), y: my + CAMERA_BOW * (ctrl.y - my) };
}

/** Install pan (drag) + zoom (wheel) on an SVG, applying the combined transform
 *  to a child <g>. Auto-fits the given bounds to the viewport on install.
 *  Emits the full transform on every change so sibling layers (canvas skin,
 *  etc.) can stay in sync. */
/** `camera.zoomOutMax` (a multiple of the full-view frame) → the margin factor
 *  `minZoomForFit` takes. Below 1 is refused: a floor ABOVE the fit scale would
 *  wedge the camera inside the plant, with Full View itself unreachable.
 *
 *  The unset fallback is the SHIPPED default, not the historical 1.25 — Studio
 *  (main.ts) and the standalone public viewer (public.ts) install pan-zoom
 *  without camera options, and a third silent value is exactly the kind of
 *  drift `camera` was config-gated to end. */
const DEFAULT_ZOOM_OUT_MAX = 2;
export function marginFactorFor(zoomOutMax: number | undefined): number {
  const m = zoomOutMax;
  if (m === undefined || !Number.isFinite(m)) return 1 / DEFAULT_ZOOM_OUT_MAX;
  return 1 / Math.max(1, m);
}

/** `camera.pinchZoomGain` → the multiplier applied to a PINCH wheel delta.
 *  Below 1 is refused: a pinch must never be duller than the two-finger scroll
 *  it is meant to feel more direct than. Same fallback discipline as
 *  {@link marginFactorFor} — one shipped number, no third silent value. */
const DEFAULT_PINCH_ZOOM_GAIN = 7;
export function pinchGainFor(gain: number | undefined): number {
  if (gain === undefined || !Number.isFinite(gain)) return DEFAULT_PINCH_ZOOM_GAIN;
  return Math.max(1, gain);
}

export function installPanZoom(
  svg: SVGSVGElement,
  world: SVGGElement,
  bounds: Bounds,
  onZoomChange?: (zoom: number) => void,
  onTransformChange?: (tx: number, ty: number, scale: number) => void,
  motionLayer?: HTMLElement | null,
  /** `from`: the composite delta this commit replaces on screen (the frozen
   *  picture was stretched by it until now), or null. */
  onCommit?: (tx: number, ty: number, scale: number, from: CompositeDelta | null) => void,
  opts?: PanZoomOptions,
): PanZoomHandle {
  const state: ViewState = { tx: 0, ty: 0, scale: 1 };

  // The window this SVG lives in (its own rAF / resize), falling back to global.
  const win = svg.ownerDocument.defaultView ?? window;

  // Transform currently written to the SVG <g> (the "settled" view). During an
  // active gesture the <g> is frozen here and motion rides motionLayer as a
  // composited delta; on settle we snap the <g> to `state` and clear the layer.
  const settled: ViewState = { tx: 0, ty: 0, scale: 1 };
  let compositing = false;
  // Tracks the rAF handle of any in-progress refitAnimated tween so we can
  // cancel it as soon as the user interacts (pan, zoom, or a new refit call).
  let animRafId: number | null = null;
  // True while setMotion's continuous loop owns animRafId.
  let motionActive = false;
  let settleTimer: number | null = null;
  const SETTLE_MS = 250;

  // The composite delta last WRITTEN to motionLayer.style (null = no wrapper
  // transform live). clientToWorld inverts through this so hit-testing agrees
  // with the pixels actually on screen — even if a scheduled rAF apply hasn't
  // landed the newest state yet.
  let paintedDelta: CompositeDelta | null = null;

  // Pop-out windows: force the direct-redraw (non-composited) path. The
  // composited path rides a live CSS transform on `motionLayer`; in a pop-out
  // (separate compositor/timing) a getBoundingClientRect() read taken while that
  // transform is live comes back transform-scaled, which feeds back into the
  // camera and blows the transform up to garbage (~1e21). Without compositing,
  // motionLayer never holds a transform, so every layout read stays clean. The
  // renderer redraws in ~1ms, so pop-out pan/zoom stays smooth on the sharp path.
  const inPopout = win !== window;
  const compositeDisabled = (): boolean =>
    inPopout ||
    (win as unknown as { __LIEF_DISABLE_COMPOSITE?: boolean }).__LIEF_DISABLE_COMPOSITE === true;

  // Write `state` to the SVG <g> (the sharp, reflowing path) and sync `settled`.
  const commitToWorld = (): void => {
    world.setAttribute(
      "transform",
      `translate(${fmt(state.tx)} ${fmt(state.ty)}) scale(${fmt(state.scale)})`,
    );
    settled.tx = state.tx;
    settled.ty = state.ty;
    settled.scale = state.scale;
    if (motionLayer) motionLayer.style.removeProperty("transform");
    // A redraw in mid-motion is one of a stream: nothing to fade from.
    const from = liveCommit ? null : paintedDelta;
    if (paintedDelta !== null) opts?.onComposite?.(null, state);
    paintedDelta = null;
    // Fire AFTER the wrapper transform is cleared and the <g> committed, so a
    // sibling layer (e.g. the canvas skeleton) can redraw at the settled
    // transform in the SAME tick — no jump between the cleared CSS delta and the
    // re-rendered layer.
    if (onCommit) {
      const t0 = clock();
      onCommit(state.tx, state.ty, state.scale, from);
      lastCommitAt = clock();
      commitCostMs = lastCommitAt - t0;
      // The script is only part of a redraw: the raster comes after it. The
      // next animation frame arrives late when the whole frame overran.
      if (opts?.liveMotion?.() && frameProbe === null) {
        frameProbe = win.requestAnimationFrame(() => {
          frameProbe = null;
          const whole = clock() - t0;
          if (whole > FRAME_OVERRUN_MS) commitCostMs = Math.max(commitCostMs, whole);
        });
      }
    }
    if (!liveCommit) settlePending = true;
  };

  // A commit happened that is not one of a stream of live redraws; the host is
  // told once nothing is in flight, and only after its own transform callbacks.
  let settlePending = false;
  // The pointer state machine's mode (see "pointer state machine" below):
  // declared here, as a pan or a pinch in progress is motion in flight.
  type Mode = "idle" | "armed" | "panning" | "gesturing";
  let mode: Mode = "idle";
  const notifySettled = (): void => {
    if (!settlePending) return;
    if (animRafId !== null || settleTimer !== null || compositing || motionActive) return;
    // Without compositing each drag frame commits: the pointer is still moving.
    if (mode === "panning" || mode === "gesturing") return;
    settlePending = false;
    opts?.onSettled?.();
  };

  // Live redraw during motion (opts.liveMotion): what the last redraw cost
  // decides whether this motion frame redraws or stretches the frozen picture.
  // The cost is measured on every commit, so a slow frame demotes the next
  // ones and a cheap one promotes them again.
  const clock = (): number => win.performance?.now?.() ?? Date.now();
  let liveCommit = false;
  let frameProbe: number | null = null;
  let commitCostMs = Infinity;
  let lastCommitAt = 0;
  const redrawsThisFrame = (): boolean => {
    if (!opts?.liveMotion?.()) return false;
    if (commitCostMs <= LIVE_REDRAW_MAX_MS) return true;
    if (commitCostMs > PERIODIC_REDRAW_MAX_MS) return false;
    return clock() - lastCommitAt >= Math.max(PERIODIC_REDRAW_MIN_GAP_MS, commitCostMs * PERIODIC_REDRAW_GAP);
  };

  // Mark a gesture active and (re)arm the trailing snap-to-sharp.
  const armSettle = (): void => {
    if (!motionLayer || compositeDisabled()) return;
    compositing = true;
    if (settleTimer !== null) win.clearTimeout(settleTimer);
    settleTimer = win.setTimeout(() => {
      settleTimer = null;
      compositing = false;
      commitToWorld();
      notifySettled();
    }, SETTLE_MS);
  };

  // Force the SVG <g> to own the transform now (used before programmatic moves).
  const settleNow = (): void => {
    if (settleTimer !== null) { win.clearTimeout(settleTimer); settleTimer = null; }
    compositing = false;
    if (motionLayer) motionLayer.style.removeProperty("transform");
    if (paintedDelta !== null) opts?.onComposite?.(null, state);
    paintedDelta = null;
  };

  let plantBounds: Bounds = bounds;     // Immutable per plant build.
  let activeBounds: Bounds = bounds;    // Camera focus; can change via refit.
  // Whether activeBounds frame the whole plant (its titles then join the fit:
  // opts.fitExtents) rather than a focus.
  let activeWhole = true;

  // Cached viewport rect — refreshed on resize / ResizeObserver / fit, NOT per
  // frame. Reading svg.getBoundingClientRect() inside the gesture loop forced a
  // synchronous layout of the whole SVG every frame (the "forced reflow" that
  // dominated the zoom profile); the rect only changes on resize, so cache it.
  // width/height come from the LAYOUT box (clientWidth/Height), NOT from
  // getBoundingClientRect(): gBCR includes the composited motionLayer transform,
  // so a ResizeObserver firing mid-composite (seen in Obsidian pop-out windows)
  // returns a transform-scaled size that corrupts the viewBox + fit. The layout
  // metrics are transform-independent. left/top stay from gBCR — they're only
  // read at settle (wheel anchor / insets), when no composite transform is live.
  type ViewportRect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
  const readRect = (): ViewportRect => {
    const r = svg.getBoundingClientRect();
    return {
      left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      width: svg.clientWidth || r.width, height: svg.clientHeight || r.height,
    };
  };
  let cachedRect: ViewportRect = readRect();
  const refreshRect = (): void => { cachedRect = readRect(); };
  // The viewport size the last fit() used — lets a no-op ResizeObserver
  // notification (the initial one, or a reflow that changed nothing) skip the refit.
  let lastFitW = -1;
  let lastFitH = -1;

  // Sanity ceiling for a viewport dimension (CSS px). Real viewports top out a
  // few thousand px; anything larger is a corrupted/transform-scaled read.
  const MAX_VIEWPORT_PX = 20000;

  // Floor for the zoom clamp, recomputed (lazily) on every fit, resize and
  // plant change. Lazy because the exact floor needs the plant's title
  // extents (the title-aware fit), which cost a measure of every folder title
  // per new plant: a scan's every update() would pay it for nothing.
  // `floorUpper` is cheap (the bounds alone) and never below the exact floor
  // (a title-aware fit is never larger than the bounds-only fit without the
  // label inset); the exact one is solved only when a scale under floorUpper
  // has to be judged: a zoom-out, a clamp or a fit near the limit.
  let floorUpper = 0.02;
  let floorExact = 0.02;
  let floorDirty = false;
  let floorRect: { width: number; height: number; left: number; right: number } | null = null;
  // How far past Full View the camera may pull back, held as the margin FACTOR
  // the fit math wants (floor = fitScale × factor). The knob is its reciprocal —
  // `camera.zoomOutMax`, a MULTIPLE of the full-view frame — so the surfaced
  // number rises as you pull further back rather than falling. Was a hardcoded
  // 0.8, reachable from nowhere (founder, 5 Aug: "the user should be able to
  // pull back more than currently if they want").
  let ZOOM_MARGIN_FACTOR = marginFactorFor(opts?.zoomOutMax);
  // Trackpad pinch gain — see pinchGainFor. Mutable for the dev panel.
  let PINCH_ZOOM_GAIN = pinchGainFor(opts?.pinchZoomGain);
  // Mutable so the site `?dev` panel can retune it live (setFitPadding) —
  // every read below (fit/refitAnimated/flyAlongPath's computeFitTransform and
  // minZoomForFit calls) closes over this binding, so a set() takes effect on
  // the next fit with no other plumbing.
  let FIT_PADDING = opts?.fitPadding ?? 0.12;

  // Clamp `state` in-place to satisfy zoom floor + pan-keep-plant-in-view.
  // Both constraints reference plantBounds so the user can always reach the
  // whole plant (not just the currently focused branch).
  const clampState = (): void => {
    state.scale = atFloor(state.scale);
    const c = clampPanToBounds(
      plantBounds,                       // always the full plant, not the focus
      { width: cachedRect.width, height: cachedRect.height },
      state.scale,
      state.tx,
      state.ty,
    );
    state.tx = c.tx;
    state.ty = c.ty;
  };

  const apply = (): void => {
    if (compositing && motionLayer && !compositeDisabled() && !redrawsThisFrame()) {
      // Frozen SVG + composited delta on the wrapper — no <g> reflow this frame.
      const d = compositeMotionTransform(settled, state);
      motionLayer.style.transform =
        `translate(${fmt(d.wx)}px, ${fmt(d.wy)}px) scale(${fmt(d.a)})`;
      paintedDelta = d;
      opts?.onComposite?.(d, state);
    } else {
      liveCommit = compositing;
      try { commitToWorld(); } finally { liveCommit = false; }
    }
    if (onZoomChange) onZoomChange(state.scale);
    if (onTransformChange) onTransformChange(state.tx, state.ty, state.scale);
    notifySettled();
  };

  // rAF-coalesced apply. Pointermove and wheel can fire much faster than the
  // display refresh (and each apply triggers a reflow of the ~17k-element SVG
  // world at Shakespeare scale), so batching keeps us at one transform write
  // per frame no matter how many input events arrive.
  // Wheel input is coalesced: the wheel handler only accumulates deltaX +
  // deltaY + the latest cursor; the fold (deltaY → zoom, deltaX → pan) runs
  // ONCE per frame here, against the
  // last-rendered scale. Summing then folding once is identical to folding each
  // event in turn (exp(-Σd·k) === Πexp(-d·k)), so feel is unchanged at 60fps —
  // but input can no longer integrate ahead of the screen when frames are slow,
  // which is the "zoom too far, have to back up" overshoot.
  let pendingWheelDeltaX = 0;
  let pendingWheelDeltaY = 0;
  let pendingWheelCursor: { x: number; y: number } | null = null;

  let pendingFrame: number | null = null;
  const scheduleApply = (): void => {
    if (pendingFrame !== null) return;
    pendingFrame = win.requestAnimationFrame(() => {
      pendingFrame = null;
      if ((pendingWheelDeltaX !== 0 || pendingWheelDeltaY !== 0) && pendingWheelCursor) {
        const rect = cachedRect;           // cached — no per-frame forced reflow
        // Folded against the floor's cheap upper bound first: a result above
        // it is the same under the exact floor (which is no higher); one held
        // at it is folded again against the exact floor (a zoom-out reaching
        // the limit is what solves the title-aware floor).
        const fold = (floor: number) => foldWheelDeltas(
          state.tx,
          state.ty,
          state.scale,
          pendingWheelDeltaX,
          pendingWheelDeltaY,
          pendingWheelCursor!.x - rect.left,
          pendingWheelCursor!.y - rect.top,
          floor,
          maxZoom(),
        );
        let folded = fold(floorUpper);
        if (folded.scale <= floorUpper) folded = fold(floorNow());
        state.tx = folded.tx;
        state.ty = folded.ty;
        state.scale = folded.scale;
        pendingWheelDeltaX = 0;
        pendingWheelDeltaY = 0;
        pendingWheelCursor = null;
        clampState();
      }
      armSettle();
      apply();
    });
  };

  // Deduct chrome (studio panel, HUD) from the usable viewport so that a
  // fit-to-bounds doesn't hide the selection under the right-hand panel.
  const readInsets = (svgRect: { left: number; right: number }, withExtra = true): Insets => {
    const extra = withExtra ? opts?.extraInsetPx?.() ?? 0 : 0;
    const insets: Insets = extra > 0 ? { top: extra, right: extra, bottom: extra, left: extra } : {};
    const studio = document.getElementById("studio");
    if (studio) {
      const r = studio.getBoundingClientRect();
      insets.right = Math.max(0, svgRect.right - r.left) + CHROME_MARGIN_PX + extra;
    }
    const hud = document.getElementById("hud");
    if (hud) {
      const r = hud.getBoundingClientRect();
      insets.left = Math.max(0, r.right - svgRect.left) + CHROME_MARGIN_PX + extra;
    }
    // Site glass side-panel: when the mount marks the coral as insetting for the
    // panel (body.panel-inset), fit into the visible "coral panel" — the window
    // minus the panel — so focused content lands clear of the glass, with ~8%
    // breathing room. The coral still RENDERS full-width behind the glass; only
    // the fit target shrinks. The mount toggles the class for the SAME camera move
    // that opens the panel (which itself only fades in on settle), so there's no
    // second shifting move. Both the FRAMING and the zoom FLOOR use this inset so
    // the floor equals the initial (insetted) fit — you can zoom out exactly to it
    // and no jump. Only the right-docked PORTRAIT panel insets: SQUARE is a centred
    // card floating over a full-width coral (using its width as a right-edge inset
    // there would bloat the inset and collapse the fit).
    if (document.body.classList.contains("panel-inset")) {
      const panel = document.getElementById("side-panel");
      if (panel && !panel.classList.contains("size-square")) {
        // The panel is docked at the viewport's right edge, so its OWN width is
        // the right inset (plus ~8% breathing room). Use the panel's rect, not
        // svgRect.right: svgRect comes from the svg's getBoundingClientRect, which
        // carries the live motionLayer transform and collapses to the coral's
        // content box (giving a near-zero, useless inset). The panel is
        // position:fixed, outside that transform, so its width is reliable.
        const r = panel.getBoundingClientRect();
        // Right-docked panels only (left edge inside the viewport): the mobile
        // split view docks the panel BOTTOM at full width and shrinks the
        // #stage element instead — treating its 100vw width as a right inset
        // would collapse the usable fit viewport to nothing.
        if (r.width > 0 && r.left > 0) {
          insets.right = Math.max(insets.right ?? 0, r.width * 1.08 + CHROME_MARGIN_PX + extra);
        }
      }
    }
    return insets;
  };

  // Until the user (or host) takes the camera — a pan, a zoom, or framing a node
  // — keep the plant auto-fitted as the pane settles. Pop-out windows (and any
  // pane that lays out after mount) grow to their final size over several
  // ResizeObserver fires; fitting once on the first non-zero size would lock in a
  // too-small scale (mounted at s≈0.037 instead of the real fit). Auto-fitting on
  // every reflow until the camera is owned lands the plant at the correct scale.
  let cameraOwned = false;
  // Narrower than cameraOwned: true only after a real user GESTURE (pan past
  // the drag threshold, wheel zoom, pinch) — never from host framing, scripted
  // moves or the pre-HUD ownCamera() call that fires on every node click.
  // Hosts read this to tell "the reader placed the camera" apart from "the
  // camera has merely been moved"; Full View (unfocused refit) clears it
  // alongside cameraOwned, so resuming auto-fit also resumes host framing.
  let userCameraOwned = false;
  // The camera holds a whole-plant fit nobody has moved off since: the first
  // fit, a reflow's auto-fit, Full View, a dblclick fit or a whole
  // refitAnimated (the host's Fit, in flight too). Any other move, gesture,
  // framing, scripted or restored camera clears it. A whole fit whose inputs
  // change under it (the title face arriving) is fitted again
  // (refitHeldWholeFit); any other camera is left alone.
  let wholeHeld = false;
  // The whole refitAnimated in flight, to re-aim it at the new target.
  let wholeTween: { durationMs: number; minScale: number } | null = null;
  const viewportUsable = (r: { width: number; height: number }): boolean =>
    Number.isFinite(r.width) && Number.isFinite(r.height) &&
    r.width > 0 && r.height > 0 && r.width <= MAX_VIEWPORT_PX && r.height <= MAX_VIEWPORT_PX;

  // The live frame/fit zoom ceiling (Infinity when the host supplies none, or
  // supplies junk — a NaN/≤0 ceiling must never wedge the camera at nothing).
  const frameCap = (): number => {
    const c = opts?.frameMaxZoom?.();
    return c !== undefined && Number.isFinite(c) && c > 0 ? c : Infinity;
  };
  /** A frame's own ceiling (`maxScale`, a branch frame's), never under the
   *  frame cap; absent or junk = the frame cap. */
  const capFor = (maxScale?: number): number => {
    const c = frameCap();
    return maxScale !== undefined && maxScale > 0 && !Number.isNaN(maxScale) ? Math.max(c, maxScale) : c;
  };

  /** The whole plant's title extents for a fit of `b`, when the host gives
   *  them: sized at the bounds-only fit of `b` (never below the fit solved). */
  const wholeExtents = (b: Bounds, rect: { width: number; height: number; left: number; right: number }): readonly FitExtent[] | null => {
    if (!opts?.fitExtents) return null;
    const s0 = computeFitTransform(b, { width: rect.width, height: rect.height }, readInsets(rect, false), FIT_PADDING, frameCap()).scale;
    return opts.fitExtents({ scale: s0, width: rect.width, height: rect.height });
  };
  /** The fit of `b`: with the plant's titles when it frames the whole plant
   *  and the host gives them (then without extraInsetPx, which only stood in
   *  for the titles), else the bounds-only fit with the full insets. */
  const fitFor = (b: Bounds, rect: ViewportRect | { width: number; height: number; left: number; right: number }, whole: boolean, minScale = 0, cap = frameCap()): { scale: number; tx: number; ty: number } => {
    const vp = { width: rect.width, height: rect.height };
    const ex = whole ? wholeExtents(b, rect) : null;
    return ex
      ? computeFitTransformWithExtents(b, ex, vp, readInsets(rect, false), FIT_PADDING, cap, minScale,
        TITLE_FIT_MARGIN_PX, opts?.extraInsetPx?.() ?? 0)
      : computeFitTransform(b, vp, readInsets(rect), FIT_PADDING, cap, minScale);
  };
  /** The scale a reading floor asks of a frame at `rect`: its scale, held
   *  to the (focused, uncapped) fit of its bounds; 0 without one or on junk. */
  const readFloorAt = (read: ReadFloor | undefined, rect: { width: number; height: number; left: number; right: number }): number => {
    if (!read || !(read.scale > 0) || !Number.isFinite(read.scale)) return 0;
    const own = fitFor(read.within, rect, false, 0, Infinity).scale;
    return Number.isFinite(own) && own > 0 ? Math.min(read.scale, own) : 0;
  };
  /** The zoom floor: the whole plant's fit (titles included) × the margin. */
  const floorFor = (rect: { width: number; height: number; left: number; right: number }): number => {
    const ex = wholeExtents(plantBounds, rect);
    return minZoomForFit(plantBounds, { width: rect.width, height: rect.height }, readInsets(rect, ex === null),
      FIT_PADDING, ZOOM_MARGIN_FACTOR, frameCap(), ex ?? [], opts?.extraInsetPx?.() ?? 0);
  };
  /** The floor is stale (new plant, viewport or knob): note its cheap upper
   *  bound now and solve the exact one when first needed (floorNow). */
  const markFloor = (rect: { width: number; height: number; left: number; right: number }): void => {
    floorRect = { width: rect.width, height: rect.height, left: rect.left, right: rect.right };
    floorUpper = minZoomForFit(plantBounds, { width: rect.width, height: rect.height }, readInsets(rect, false),
      FIT_PADDING, ZOOM_MARGIN_FACTOR, frameCap());
    floorDirty = true;
  };
  /** The exact zoom floor (solved now if stale). */
  const floorNow = (): number => {
    if (floorDirty && floorRect) {
      floorExact = Math.min(floorFor(floorRect), floorUpper);
      floorDirty = false;
    }
    return floorDirty ? floorUpper : floorExact;
  };
  /** `scale` held at the floor, the exact floor solved only when `scale` is
   *  under its upper bound (above it the floor cannot bind). */
  const atFloor = (scale: number): number => (scale >= floorUpper ? scale : Math.max(scale, floorNow()));

  const fit = (): void => {
    settleNow();
    refreshRect();
    const rect = cachedRect;
    // Never fit against a not-yet-laid-out viewport — it produces a junk camera.
    if (!viewportUsable(rect)) { lastFitW = lastFitH = -1; return; }
    lastFitW = rect.width;
    lastFitH = rect.height;
    // The camera positions on the focus bounds; the floor is always
    // calibrated to the full plant.
    const t = fitFor(activeBounds, rect, activeWhole);
    wholeHeld = activeWhole;
    wholeTween = null;
    state.scale = t.scale;
    state.tx = t.tx;
    state.ty = t.ty;
    markFloor(rect);
    apply();
  };

  // Set SVG viewBox to the pixel space so world transforms are in pixels
  const setViewBox = (): void => {
    refreshRect();
    const { width, height } = cachedRect;
    // Defence-in-depth: never write a degenerate or absurd viewBox (corrupted read).
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > MAX_VIEWPORT_PX || height > MAX_VIEWPORT_PX) {
      return;
    }
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  };

  setViewBox();
  fit();

  // A host's view for the new viewport (onViewportResize), adopted before the
  // resize's own fit / re-clamp.
  const adoptHostResizeView = (): void => {
    if (!opts?.onViewportResize || !viewportUsable(cachedRect)) return;
    const v = opts.onViewportResize({ width: cachedRect.width, height: cachedRect.height });
    if (!v || !(v.scale > 0) || !Number.isFinite(v.scale) || !Number.isFinite(v.tx) || !Number.isFinite(v.ty)) return;
    settleNow();
    cancelAnimation();
    cameraOwned = true;
    wholeHeld = false;
    state.tx = v.tx;
    state.ty = v.ty;
    state.scale = v.scale;
  };

  const onResize = (): void => {
    setViewBox();
    adoptHostResizeView();
    // Keep the plant fitted on resize until the user/host owns the camera; after
    // that, preserve their view (don't yank a framed node back to whole-plant).
    if (!cameraOwned) {
      fit();
    } else if (viewportUsable(cachedRect)) {
      // Camera is owned (user panned/zoomed) — don't move it, but the viewport
      // may have narrowed (e.g. the side panel opening), so the zoom floor
      // computed at the old size could now be wrong (too permissive, blocking
      // zoom-out to fit the new, smaller viewport). Recompute it against the
      // current rect and re-clamp in place.
      markFloor(cachedRect);
      clampState();
      apply();
    }
  };
  const followResize = opts?.followResize !== false;
  if (followResize) win.addEventListener("resize", onResize);

  // Keep the viewBox in sync whenever the SVG's CSS size changes due to layout
  // reflows that don't trigger window.resize (e.g. the side-panel opening which
  // narrows #stage via CSS `right: clamp(320px, 32%, 480px)`).
  // Without this, the viewBox maps original-width user units onto the narrower
  // element, so `e.clientX - rect.left` (CSS pixels) and the world transform tx
  // (SVG user units) are scaled differently — cursor-light drifts by ~panel-width.
  // ResizeObserver fires after the CSS reflow, so rect.width already reflects the
  // new size. We only update the viewBox here (not refit) so the user's current
  // pan/zoom position is preserved when the panel opens.
  // Construct from the ELEMENT'S OWN window, never the global. An Obsidian
  // pop-out is a separate window: the svg lives in its document, and resize
  // observations are gathered per-document, so a main-window observer pointed at
  // it never fires. That left every reflow which does NOT also fire
  // window.resize unnoticed there — a pane split being exactly that — so a
  // popped-out coral squashed on split and stretched when the split was removed.
  // Everything else in this module already resolves `win`; this call was the
  // one that didn't.
  const RO = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  let ro: ResizeObserver | null = null;
  if (typeof RO !== "undefined" && followResize) {
    ro = new RO(() => {
      setViewBox();
      adoptHostResizeView();
      // Initial RO notification (or any no-op reflow): nothing changed since the
      // last fit — skip the refit and its redraw.
      if (!cameraOwned && cachedRect.width === lastFitW && cachedRect.height === lastFitH) return;
      // Keep the plant fitted as the pane settles to its final size (pop-out
      // windows grow after mount). Once the user/host owns the camera, later
      // reflows preserve their view instead of re-fitting.
      if (!cameraOwned && viewportUsable(cachedRect)) {
        fit();
      } else if (cameraOwned && viewportUsable(cachedRect)) {
        // Same reasoning as onResize above: e.g. the side panel narrowing
        // #stage via CSS fires here (not window resize). Recompute the zoom
        // floor against the new rect and re-clamp, without moving the camera.
        markFloor(cachedRect);
        clampState();
        apply();
      }
    });
    ro.observe(svg);
  }

  // --- animated tween ---
  // Where the zoomBy/panBy/animateTo tween in flight will land (pan-clamped),
  // or null. A tap during a tween steps from here, not from the mid-tween
  // camera, so rapid taps compound fully.
  let tweenTarget: ViewState | null = null;
  /** Stop a tween or a camera motion in flight; true when one was stopped. */
  const cancelAnimation = (): boolean => {
    motionActive = false;
    tweenTarget = null;
    wholeTween = null;
    if (animRafId === null) return false;
    win.cancelAnimationFrame(animRafId);
    animRafId = null;
    return true;
  };


  // --- camera moves (zoomBy / panBy / setMotion / animateTo) ---
  const MAX_ZOOM = 200;
  // The manual zoom ceiling: the host's (its own business how high), else
  // 200×; never below the zoom floor (a ceiling under the floor would wedge
  // the camera).
  const maxZoom = (): number => {
    const c = opts?.userMaxZoom?.();
    const cap = c !== undefined && Number.isFinite(c) && c > 0 ? c : MAX_ZOOM;
    return cap >= floorUpper ? cap : Math.max(cap, floorNow());
  };
  const MOTION_STOP_MS = 150;
  // clampState variant for moves: optional floor skip, plus the manual zoom
  // ceiling; the pan clamp always applies.
  const clampMove = (ignoreFloor: boolean): void => {
    if (!ignoreFloor) state.scale = atFloor(state.scale);
    const ceil = maxZoom();
    if (state.scale > ceil) state.scale = ceil;
    const c = clampPanToBounds(
      plantBounds,
      { width: cachedRect.width, height: cachedRect.height },
      state.scale,
      state.tx,
      state.ty,
    );
    state.tx = c.tx;
    state.ty = c.ty;
  };
  // Start a move: false when the viewport isn't laid out yet. A full rect
  // read only when no composite transform is live: gBCR's left/top carry the
  // motion layer's translation then (see readRect), which would skew this
  // move's anchor and every later wheel anchor and inset. Mid-composite, only
  // the transform-safe layout size is refreshed.
  const beginMove = (): boolean => {
    if (paintedDelta === null) refreshRect();
    else {
      const w = svg.clientWidth;
      const h = svg.clientHeight;
      if (w > 0 && h > 0) cachedRect = { ...cachedRect, width: w, height: h };
    }
    if (!viewportUsable(cachedRect)) return false;
    cancelAnimation();
    return true;
  };
  const clampScale = (scale: number, ignoreFloor: boolean): number =>
    Math.min(maxZoom(), ignoreFloor ? scale : atFloor(scale));
  // Eased tween to `target`, interpolating the WORLD point under the screen
  // point (fx, fy) (see refitAnimated) so a zoom about an anchor tracks straight.
  // Every frame arms the settle and applies composited, like a wheel gesture.
  const tweenTo = (
    target: ViewState, durationMs: number, fx: number, fy: number, ignoreFloor: boolean,
  ): void => {
    const c = clampPanToBounds(
      plantBounds, { width: cachedRect.width, height: cachedRect.height }, target.scale, target.tx, target.ty,
    );
    const landing: ViewState = { tx: c.tx, ty: c.ty, scale: target.scale };
    tweenTarget = landing;
    const startScale = state.scale;
    const sx = (fx - state.tx) / startScale;
    const sy = (fy - state.ty) / startScale;
    const ex = (fx - target.tx) / target.scale;
    const ey = (fy - target.ty) / target.scale;
    let startTime: number | null = null;
    const tick = (now: number): void => {
      if (startTime === null) startTime = now;
      const rawT = durationMs > 0 ? Math.min(1, (now - startTime) / durationMs) : 1;
      const t = easeInOutCubic(rawT);
      const sc = startScale + (target.scale - startScale) * t;
      state.scale = sc;
      state.tx = fx - (sx + (ex - sx) * t) * sc;
      state.ty = fy - (sy + (ey - sy) * t) * sc;
      clampMove(ignoreFloor);
      armSettle();
      apply();
      animRafId = rawT < 1 ? win.requestAnimationFrame(tick) : null;
      if (animRafId === null && tweenTarget === landing) tweenTarget = null;
      if (animRafId === null) notifySettled();
    };
    animRafId = win.requestAnimationFrame(tick);
  };
  const anchorOf = (a?: { x: number; y: number }): { x: number; y: number } =>
    a ? { x: a.x - cachedRect.left, y: a.y - cachedRect.top }
      : { x: cachedRect.width / 2, y: cachedRect.height / 2 };

  type Motion = { vx: number; vy: number; zoomPerSec: number; anchorClient?: { x: number; y: number } };
  let motion: Motion | null = null;
  let motionStopAt: number | null = null; // rAF time the ease-out began
  let motionStopping = false;
  const motionTick = (now: number, last: number | null): void => {
    if (!motionActive || !motion) return;
    let k = 1;
    if (motionStopping) {
      if (motionStopAt === null) motionStopAt = now;
      k = Math.max(0, 1 - (now - motionStopAt) / MOTION_STOP_MS);
    }
    const dt = last === null ? 0 : Math.min(0.1, Math.max(0, (now - last) / 1000));
    const m = motion;
    if (dt > 0 && k > 0) {
      const a = anchorOf(m.anchorClient);
      state.tx -= m.vx * k * cachedRect.width * dt;
      state.ty -= m.vy * k * cachedRect.height * dt;
      if (m.zoomPerSec !== 1 && m.zoomPerSec > 0) {
        const wx = (a.x - state.tx) / state.scale;
        const wy = (a.y - state.ty) / state.scale;
        state.scale = clampScale(state.scale * Math.pow(m.zoomPerSec, dt * k), false);
        state.tx = a.x - wx * state.scale;
        state.ty = a.y - wy * state.scale;
      }
      clampMove(false);
      armSettle();
      apply();
    }
    const idle = m.vx === 0 && m.vy === 0 && m.zoomPerSec === 1;
    if (k <= 0 || (idle && !motionStopping)) {
      motionActive = false;
      animRafId = null;
      motion = null;
      notifySettled();
      return;
    }
    animRafId = win.requestAnimationFrame((t) => motionTick(t, now));
  };

  // --- pointer state machine ---
  // Mouse and touch share the same single-pointer flow:
  //   idle → armed (1st pointer down)
  //   armed → panning (motion > threshold) → idle (release): the trailing
  //     native click (Chromium fires one after ANY mousedown→mouseup pair on
  //     the same element — pointer capture retargets the release here) is
  //     swallowed by onClickCapture above.
  //   armed → idle (release before threshold): native click event fires
  //
  // A 2nd pointer (touch only in practice) escalates to gesturing:
  //   armed | panning → gesturing → idle (last release)
  //
  // Touch debouncing of accidental taps (a quick touch that lands while the
  // user is panning) is handled in interaction.ts, not here: the click
  // handler's pendingClickTimer gets cancelled if a new pointerdown arrives
  // within the debounce window.

  // Active pointer tracking. Map<pointerId, {x, y}> — preserves insertion
  // order so "first two pointers" is well-defined when a third lands.
  const pointers = new Map<number, { x: number; y: number }>();

  // Single-pan state (used in "armed" and "panning")
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;

  // Click-after-drag suppression. Pointer capture retargets the release to
  // this svg, so Chromium fires a native click after EVERY mousedown→mouseup
  // pair on it — including one that concludes a pan. Track the interaction's
  // maximum displacement from its start (Infinity once a multi-pointer gesture
  // begins) and swallow the trailing click when it reaches the pan threshold,
  // so ending a pan over a node's hit box can't select/open that node.
  let maxDragDistancePx = 0;
  let suppressNextClick = false;
  // Whether each of the last two pointer cycles was a drag (newest last). A
  // double-click is two presses; when either was a drag it is not a fit
  // gesture (the founder's Obsidian report, 16 December 2026: at a close zoom
  // two quick pans threw the view out to the whole coral).
  let recentDrags: boolean[] = [];
  // setTouchSlop: the touch slop (null: none). The interaction's threshold is
  // chosen at its first pointer down: the slop for a touch when one is set,
  // DRAG_THRESHOLD_PX otherwise.
  let touchSlopPx: number | null = null;
  let dragThresholdPx = DRAG_THRESHOLD_PX;
  // This interaction is a touch measured against the touch slop (setTouchSlop); off for a mouse and with no slop.
  let slopInUse = false;
  const onClickCapture = (e: MouseEvent): void => {
    if (!suppressNextClick) return;
    suppressNextClick = false; // one-shot: re-armed by the next pointer cycle
    e.stopImmediatePropagation(); // before this svg's own bubble listeners
    e.preventDefault();
  };
  svg.addEventListener("click", onClickCapture, true);

  // Gesture baseline (captured when entering "gesturing")
  let gestureStartDistance = 0;
  let gestureStartMidpoint = { x: 0, y: 0 };
  let gestureStartScale = 1;
  let gestureStartTx = 0;
  let gestureStartTy = 0;

  const firstTwoPointers = (): { p1: { x: number; y: number }; p2: { x: number; y: number } } | null => {
    const iter = pointers.values();
    const p1 = iter.next().value;
    const p2 = iter.next().value;
    if (!p1 || !p2) return null;
    return { p1, p2 };
  };

  const beginGesture = (): void => {
    const pair = firstTwoPointers();
    if (!pair) return;
    const { p1, p2 } = pair;
    gestureStartDistance = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    gestureStartMidpoint = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    gestureStartScale = state.scale;
    gestureStartTx = state.tx;
    gestureStartTy = state.ty;
  };

  svg.addEventListener("pointerdown", (e) => {
    // Mouse: only primary button starts an interaction. Touch/pen always pass.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const stopped = cancelAnimation();
    // A framing tween stopped mid-way holds a composite with no settle armed
    // (refitAnimated / flyAlongPath clear it); a tap with no move never arms
    // one, so arm it here, or the frozen picture stays up at rest.
    if (compositing && settleTimer === null && paintedDelta !== null) armSettle();
    // A tween stopped with its last frame committed (no composite to settle):
    // the camera is at rest where the press caught it.
    if (stopped) notifySettled();

    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      // First pointer (mouse or touch): arm for tap-or-pan.
      mode = "armed";
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      // Fresh interaction: reset the drag record and any stale suppression (a
      // pointercancel'd drag never fires its click, which would otherwise
      // leave the flag armed to eat the NEXT legitimate click).
      maxDragDistancePx = 0;
      suppressNextClick = false;
      dragThresholdPx = touchSlopPx !== null && e.pointerType === "touch" ? touchSlopPx : DRAG_THRESHOLD_PX;
      slopInUse = touchSlopPx !== null && e.pointerType === "touch";
    } else if (pointers.size === 2) {
      // Second pointer: enter pinch/pan gesture. A pinch is definitionally a
      // drag — its trailing click (if the browser synthesises one) is noise.
      maxDragDistancePx = Number.POSITIVE_INFINITY;
      mode = "gesturing";
      cameraOwned = true; // a pinch is a user camera move, same as pan/wheel
      wholeHeld = false;
      userCameraOwned = true;
      svg.classList.add("panning");
      try { svg.setPointerCapture(e.pointerId); } catch { /* noop */ }
      beginGesture();
    }
    // 3+ pointers: tracked but unused. The first two drive the gesture.
  });

  svg.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (mode === "gesturing") {
      const pair = firstTwoPointers();
      if (!pair) return;
      const { p1, p2 } = pair;
      const currentDistance = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const currentMidpoint = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const zoomFactor = currentDistance / gestureStartDistance;
      const nextScale = Math.min(atFloor(gestureStartScale * zoomFactor), maxZoom());

      const rect = cachedRect;             // cached — no per-frame forced reflow
      // World coords of the gesture-start midpoint, under the START transform.
      const m0x = gestureStartMidpoint.x - rect.left;
      const m0y = gestureStartMidpoint.y - rect.top;
      const worldX = (m0x - gestureStartTx) / gestureStartScale;
      const worldY = (m0y - gestureStartTy) / gestureStartScale;
      // New tx/ty: keep that world point under the CURRENT midpoint.
      state.tx = (currentMidpoint.x - rect.left) - worldX * nextScale;
      state.ty = (currentMidpoint.y - rect.top) - worldY * nextScale;
      state.scale = nextScale;
      clampState();
      scheduleApply();
      return;
    }

    // Track the farthest the pointer strays from its start — across pointer
    // capture — for the click-after-drag decision at release.
    if (mode === "armed" || mode === "panning") {
      const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (dist > maxDragDistancePx) maxDragDistancePx = dist;
    }

    if (mode === "armed") {
      if (!exceedsDragThreshold(
        { x: startX, y: startY },
        { x: e.clientX, y: e.clientY },
        dragThresholdPx,
      )) return;
      mode = "panning";
      cameraOwned = true; // user is panning — stop auto-fitting on reflow
      wholeHeld = false;
      userCameraOwned = true;
      svg.classList.add("panning");
      try { svg.setPointerCapture(e.pointerId); } catch { /* noop */ }
      // The touch slop in use: the pan starts here, where the finger crossed it, not with a jump by the whole slop.
      if (slopInUse) { lastX = e.clientX; lastY = e.clientY; }
    }

    if (mode === "panning") {
      state.tx += e.clientX - lastX;
      state.ty += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      clampState();
      scheduleApply();
    }
  });

  const endPointer = (e: PointerEvent): void => {
    const wasTracked = pointers.delete(e.pointerId);
    if (!wasTracked) return;
    try { svg.releasePointerCapture(e.pointerId); } catch { /* noop */ }

    if (pointers.size === 0) {
      // Last pointer up: decide BEFORE the mode resets whether the trailing
      // native click (which always follows — capture retargeted the release
      // here) concludes a drag and must be swallowed by onClickCapture.
      suppressNextClick = shouldSuppressClick(maxDragDistancePx, dragThresholdPx);
      recentDrags = [...recentDrags, suppressNextClick].slice(-2);
    }

    if (mode === "gesturing") {
      if (pointers.size >= 2) {
        // 3rd-finger lift while still two-finger pinching: rebaseline.
        beginGesture();
        return;
      }
      if (pointers.size === 1) {
        // Drop to single-pointer pan with the remaining finger. Rebaseline
        // lastX/Y so the next pointermove doesn't translate by the gap
        // between the two fingers.
        const remaining = pointers.values().next().value!;
        startX = remaining.x;
        startY = remaining.y;
        lastX = remaining.x;
        lastY = remaining.y;
        mode = "panning";
        return;
      }
      mode = "idle";
      svg.classList.remove("panning");
      notifySettled(); // the pinch's commits (compositing off) waited for the release
      return;
    }

    if (pointers.size === 0) {
      // Last pointer lifted from armed/panning.
      if (mode === "panning") svg.classList.remove("panning");
      mode = "idle";
      notifySettled(); // the pan's commits (compositing off) waited for the release
    }
  };
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);
  // pointerleave intentionally NOT wired: with pointer capture during pan/
  // gesture, moves arrive even outside the SVG; treating leave as end would
  // drop a finger mid-pinch if it grazed the SVG edge.

  // --- zoom ---
  svg.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      cancelAnimation(); // user takes control — abort any in-progress tween
      cameraOwned = true; // user is zooming — stop auto-fitting on reflow
      wholeHeld = false;
      userCameraOwned = true;
      // Cheap: just accumulate. The scale math + cursor anchoring run once per
      // frame in scheduleApply's rAF (see the coalescing note above). No
      // per-event getBoundingClientRect / state mutation, so a burst of wheel
      // events can't pile up faster than the screen can show the result.
      // A trackpad PINCH arrives here, not through the pointer handlers: the
      // OS reports it as a wheel event with ctrlKey set. It carries much
      // smaller deltas than a two-finger scroll of the same physical travel, so
      // one shared sensitivity left it feeling dead (founder, 5 Aug). Gain the
      // pinch delta alone — a plain scroll is untouched — and take no deltaX
      // from it: a pinch has no pan component, and treating stray horizontal
      // jitter as one would slide the coral while the fingers close.
      if (e.ctrlKey) {
        pendingWheelDeltaY += e.deltaY * PINCH_ZOOM_GAIN;
      } else {
        pendingWheelDeltaY += e.deltaY;
        pendingWheelDeltaX += e.deltaX;
      }
      pendingWheelCursor = { x: e.clientX, y: e.clientY };
      scheduleApply();
    },
    { passive: false },
  );

  // Double-click on empty space resets focus to the full plant and refits.
  // Block dblclicks are handled by the interaction layer — skip if a block is
  // under the cursor. Two detection paths: SVG-rendered blocks carry
  // data-block-id in the DOM (main.ts/public.ts); canvas-rendered blocks have
  // no DOM (the world <g> is intentionally empty in mount-plant), so the host
  // injects opts.isNodeAt (a canvas hit-test) instead — without it every
  // dblclick, including on a node, would reset the camera.
  svg.addEventListener("dblclick", (e) => {
    const target = e.target as Element | null;
    if (target?.closest("[data-block-id]")) return;
    if (opts?.isNodeAt?.(e.clientX, e.clientY)) return;
    if (recentDrags.some(Boolean)) return; // a double-click made of drags
    opts?.beforeFullViewDblClick?.();
    activeBounds = plantBounds;
    activeWhole = true;
    fit();
  });

  let refitRetries = 0;
  const MAX_REFIT_RETRIES = 30; // ~0.5s at 60fps — bounded so we never spin forever

  // Start of a framing move (refitAnimated, frameAt): the laid-out viewport
  // rect, with the camera owned, any tween stopped and compositing on; or null
  // when the viewport is not usable yet (a retry is queued, bounded).
  const beginFrame = (retry: () => void): { width: number; height: number; left: number; right: number } | null => {
    // Don't animate a frame against a not-yet-laid-out viewport (pop-out panes
    // size after mount; the HUD-open reflow briefly reports 0×0). Defer to the
    // next frame, bounded, so the frame eventually lands at a real size instead
    // of computing a junk camera that leaves the coral compressed.
    refreshRect();
    if (!viewportUsable(cachedRect)) {
      if (refitRetries < MAX_REFIT_RETRIES) {
        refitRetries++;
        win.requestAnimationFrame(retry);
      }
      return null;
    }
    refitRetries = 0;
    cameraOwned = true; // framing a node is an explicit camera move
    wholeHeld = false;
    // Do NOT settleNow() — we want compositing to stay active so each tween
    // frame applies a cheap CSS transform on motionLayer (bitmap scale, GPU,
    // no canvas redraw), instead of calling commitToWorld() every frame.
    cancelAnimation();
    // Clear any pending settle timer so it can't fire and commitToWorld mid-tween.
    if (settleTimer !== null) { win.clearTimeout(settleTimer); settleTimer = null; }
    // Ensure we are in compositing mode. `settled` already holds the last
    // committed transform, so the composited delta will animate from there.
    compositing = true;
    // Transform-safe size (layout box, not gBCR) — see readRect.
    refreshRect();
    return cachedRect;
  };

  // The framing tween, from the camera now to `target`.
  const frameTween = (
    rect: { width: number; height: number },
    target: { tx: number; ty: number; scale: number },
    durationMs: number,
  ): void => {
    const startTx = state.tx;
    const startTy = state.ty;
    const startScale = state.scale;
    // First-rAF-tick start time — see flyAlongPath for why the ambient
    // performance.now() must never seed a tween consumed by another
    // window's rAF timestamps (the pop-out black-screen camera).
    let startTime: number | null = null;

    // Interpolate the WORLD point at the viewport centre (not tx/ty directly):
    // lerping tx linearly while scale changes makes the on-screen focal point
    // trace a hyperbola — on a big zoom-in to an off-centre branch the view
    // visibly drifts the "wrong way" before converging. Moving the focal
    // world-point in a straight line (and deriving tx/ty from it each frame)
    // keeps the target branch tracking straight to centre.
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const startCx = (cx - startTx) / startScale;
    const startCy = (cy - startTy) / startScale;
    const targetCx = (cx - target.tx) / target.scale;
    const targetCy = (cy - target.ty) / target.scale;

    // A FAR move (the zoom changes by FAR_FRAME_RATIO or more, a search
    // result picked from a wide view): the plain tween stretches one frozen
    // picture all the way, which at 20× is a blur of one colour and then a
    // cut. Far moves instead zoom geometrically (each moment the same
    // zoom step), keep one world point gliding straight to its place on
    // screen (the target when zooming in, the start when zooming out), take
    // longer, and redraw whenever the frozen picture is stretched or
    // shifted too far, so the way there stays readable.
    const ratio = startScale > 0 && target.scale > 0
      ? Math.max(target.scale / startScale, startScale / target.scale) : 1;
    const far = ratio >= FAR_FRAME_RATIO;
    if (far) durationMs = farFrameMs(durationMs, ratio);
    const zoomIn = target.scale >= startScale;
    // The gliding world point, and its screen place at the start and the end.
    const ax = zoomIn ? targetCx : startCx, ay = zoomIn ? targetCy : startCy;
    const a0x = ax * startScale + startTx, a0y = ay * startScale + startTy;
    const a1x = ax * target.scale + target.tx, a1y = ay * target.scale + target.ty;
    const reach = Math.min(rect.width, rect.height) * FAR_REDRAW_SHIFT;

    // The frame before this one redrew mid-flight, at this rAF time.
    let redrewAt: number | null = null;

    const tick = (now: number): void => {
      if (startTime === null) startTime = now;
      // A slow redraw must not eat the move: the whole time its frame took
      // (the redraw and the browser's painting of it, which only the next
      // frame's time shows) is given back, so the move carries on from
      // where it paused instead of jumping ahead.
      if (redrewAt !== null) { startTime += Math.max(0, now - redrewAt - 16); redrewAt = null; }
      const elapsed = now - startTime;
      // A zero duration (camera.fitEaseMs 0) lands at once: 0/0 was NaN.
      const rawT = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1;
      // A far move eases gently (a sine: its fastest is 1.6 × its average; a
      // cubic's is 3 ×, which rushed the middle of the zoom, where the
      // redraws are).
      const t = far ? easeInOutSine(rawT) : easeInOutCubic(rawT);

      if (far) {
        const s = startScale * Math.pow(target.scale / startScale, t);
        state.scale = s;
        state.tx = a0x + (a1x - a0x) * t - ax * s;
        state.ty = a0y + (a1y - a0y) * t - ay * s;
      } else {
        const s = startScale + (target.scale - startScale) * t;
        const wcx = startCx + (targetCx - startCx) * t;
        const wcy = startCy + (targetCy - startCy) * t;
        state.scale = s;
        state.tx = cx - wcx * s;
        state.ty = cy - wcy * s;
      }

      if (rawT < 1) {
        if (far && motionLayer && !compositeDisabled()) {
          // The frozen picture stretched or carried too far: redraw here.
          const d = compositeMotionTransform(settled, state);
          const shift = Math.hypot(cx * d.a + d.wx - cx, cy * d.a + d.wy - cy);
          // A coral that is slow to redraw takes fewer, wider steps.
          const stretch = commitCostMs > FAR_SLOW_REDRAW_MS && commitCostMs !== Infinity ? FAR_REDRAW_STRETCH_SLOW : FAR_REDRAW_STRETCH;
          if (d.a > stretch || d.a < 1 / stretch || shift > reach * (stretch / FAR_REDRAW_STRETCH)) {
            liveCommit = true;
            try { commitToWorld(); } finally { liveCommit = false; }
            if (onZoomChange) onZoomChange(state.scale);
            if (onTransformChange) onTransformChange(state.tx, state.ty, state.scale);
            redrewAt = now;
            animRafId = win.requestAnimationFrame(tick);
            return;
          }
        }
        // Mid-tween: write only the composited CSS transform on motionLayer.
        // apply() checks `compositing` and will take the cheap wrapper path,
        // then fires onZoomChange / onTransformChange itself.
        apply();
        animRafId = win.requestAnimationFrame(tick);
      } else {
        // Final frame: commit once → sharp canvas redraw at the destination.
        // Set compositing = false BEFORE commitToWorld so apply() inside
        // commitToWorld writes the <g> transform (not the wrapper).
        animRafId = null;
        wholeTween = null; // landed: a held fit at rest is fitted, not re-aimed
        compositing = false;
        commitToWorld();
        if (onZoomChange) onZoomChange(state.scale);
        if (onTransformChange) onTransformChange(state.tx, state.ty, state.scale);
        notifySettled();
      }
    };

    animRafId = win.requestAnimationFrame(tick);
  };

  const handle: PanZoomHandle = {
    refit(focusBounds?: Bounds) {
      settleNow();
      cancelAnimation();
      activeBounds = focusBounds ?? plantBounds;
      activeWhole = focusBounds === undefined;
      // Full View (no focus) resumes auto-fit; a focused refit owns the camera.
      cameraOwned = focusBounds !== undefined;
      if (focusBounds === undefined) userCameraOwned = false;
      fit();
    },
    refitAnimated(focusBounds: Bounds, durationMs = 500, minScale = 0, whole = false, maxScale?: number, read?: ReadFloor) {
      const rect = beginFrame(() => handle.refitAnimated(focusBounds, durationMs, minScale, whole, maxScale, read));
      if (!rect) return;
      activeBounds = focusBounds;
      activeWhole = whole;
      const target = fitFor(focusBounds, rect, whole, Math.max(minScale, readFloorAt(read, rect)), capFor(maxScale));
      frameTween(rect, target, durationMs);
      // After frameTween (it starts the tween): beginFrame cleared the hold.
      wholeHeld = whole;
      wholeTween = whole ? { durationMs, minScale } : null;
    },
    frameAt(world, scale, durationMs = 500, maxScale?: number) {
      if (!Number.isFinite(world.x) || !Number.isFinite(world.y) || !Number.isFinite(scale) || scale <= 0) return;
      const rect = beginFrame(() => handle.frameAt(world, scale, durationMs, maxScale));
      if (!rect) return;
      // The centre computeFitTransform places a fit's bounds at: the middle of
      // the viewport left after the chrome insets.
      const ins = readInsets(rect);
      const left = ins.left ?? 0, top = ins.top ?? 0;
      const availW = Math.max(1, rect.width - left - (ins.right ?? 0));
      const availH = Math.max(1, rect.height - top - (ins.bottom ?? 0));
      // Never below the whole plant's fit: once the whole coral is in view,
      // zooming out further shows no more of the neighbourhood (and would sit
      // under the zoom floor, which the next wheel snaps back to).
      const plantFit = fitFor(plantBounds, rect, true).scale;
      const s = Math.min(Math.max(scale, Number.isFinite(plantFit) ? plantFit : 0), capFor(maxScale));
      frameTween(rect, {
        scale: s,
        tx: left + availW / 2 - world.x * s,
        ty: top + availH / 2 - world.y * s,
      }, durationMs);
    },
    flyAlongPath(path, targetBounds, durationMs = 750, maxScale?: number, read?: ReadFloor) {
      refreshRect();
      if (!viewportUsable(cachedRect)) {
        if (refitRetries < MAX_REFIT_RETRIES) {
          refitRetries++;
          win.requestAnimationFrame(() => handle.flyAlongPath(path, targetBounds, durationMs, maxScale, read));
        }
        return;
      }
      refitRetries = 0;
      if (path.length < 1) { handle.refitAnimated(targetBounds, durationMs, 0, false, maxScale, read); return; }
      cameraOwned = true;
      wholeHeld = false;
      cancelAnimation();
      if (settleTimer !== null) { win.clearTimeout(settleTimer); settleTimer = null; }
      compositing = true;
      activeBounds = targetBounds;
      activeWhole = false;

      const rect = cachedRect;
      // No focus minScale floor here: flyAlongPath is the unfurl rail-cam,
      // gated on unfurlActive, which is always false in the plugin — the focus
      // legibility floor has nothing to protect on this path. See refitAnimated
      // for that floor's home. The reading floor applies as in refitAnimated.
      const target = computeFitTransform(
        targetBounds, { width: rect.width, height: rect.height }, readInsets(rect), FIT_PADDING,
        capFor(maxScale), readFloorAt(read, rect),
      );
      // Recalibrate the zoom floor to the whole coral at the CURRENT insets. The
      // setPlantBounds floor was computed during the unfurl REBUILD, before the
      // panel inset went live, so it sat above this insetted fit — giving a
      // first-clamp jump and blocking zoom-out back to the initial fit. plantBounds
      // is the whole coral (not this branch's bounds), so the floor stays the
      // fit-to-coral view no matter which node we're framing. Site-only: the plugin
      // frames through refitAnimated, never flyAlongPath.
      markFloor(rect);
      const startScale = state.scale;
      const cx = rect.width / 2;
      const cy = rect.height / 2;

      // Start the rail from where the camera ACTUALLY is (the current
      // viewport-centre world point), not the first waypoint — otherwise frame 0
      // teleports to the waypoint (the "jump somewhere else" at the start of an
      // unfurl; the "snap back to the collapsed node before zooming out" on furl).
      // A rebuild can move the waypoints out from under a settled camera, so this
      // continuity fix matters even when the caller's first point looks right.
      const startFocal = { x: (cx - state.tx) / startScale, y: (cy - state.ty) / startScale };
      // The caller hands at most one geometry-tied control point (the common-
      // ancestor junction) plus the target, so [startFocal, ...path] is ≤3 points.
      // Three → a single quadratic Bézier: one smooth bow toward the junction, no
      // overshoot or S-curve. Two → a straight glide. Anything longer (defensive)
      // falls back to a centripetal Catmull-Rom.
      const raw = [startFocal, ...path];
      const fullPath =
        raw.length === 3 ? quadBezierDensify(raw[0]!, gentleControl(raw[0]!, raw[1]!, raw[2]!), raw[2]!)
        : raw.length < 3 ? raw
        : catmullRomDensify(raw);

      // Arc-length parameterise the polyline so the focal point moves at a
      // steady world-space speed regardless of segment lengths.
      const seg: number[] = [];
      let total = 0;
      for (let i = 1; i < fullPath.length; i++) {
        const d = Math.hypot(fullPath[i]!.x - fullPath[i - 1]!.x, fullPath[i]!.y - fullPath[i - 1]!.y);
        seg.push(d);
        total += d;
      }
      const focalAt = (u: number): { x: number; y: number } => {
        if (total <= 0) return fullPath[fullPath.length - 1]!;
        let dist = u * total;
        for (let i = 0; i < seg.length; i++) {
          if (dist <= seg[i]! || i === seg.length - 1) {
            const f = seg[i]! > 0 ? dist / seg[i]! : 0;
            return { x: fullPath[i]!.x + (fullPath[i + 1]!.x - fullPath[i]!.x) * f, y: fullPath[i]!.y + (fullPath[i + 1]!.y - fullPath[i]!.y) * f };
          }
          dist -= seg[i]!;
        }
        return fullPath[fullPath.length - 1]!;
      };

      // Where the FINAL focal sits on screen under the target transform. With a
      // panel inset the fit is off-centre (content in the coral-panel), so this
      // is left of screen-centre. Ease the focal's on-screen ANCHOR from centre
      // (where the start focal sits, by definition of startFocal) to this target
      // anchor, in step with the zoom — otherwise the tick would pin the focal to
      // screen-centre the whole way and only jump to the inset at the t=1 snap
      // (zoom and x-origin landing in two beats). No-op for centred fits, where
      // the target anchor IS screen-centre.
      const targetFocal = fullPath[fullPath.length - 1]!;
      const targetAnchorX = target.tx + targetFocal.x * target.scale;
      const targetAnchorY = target.ty + targetFocal.y * target.scale;

      // Start time comes from the FIRST rAF tick's own timestamp, never the
      // ambient performance.now(): `now` is on the element's window's clock,
      // and an Obsidian pop-out's performance timeline starts at ITS creation
      // — hours after the main window's. Mixing the two made `elapsed` hugely
      // negative, easeInOutCubic(≈−10⁵) ≈ 4t³ ≈ −10¹⁵, and the camera parked
      // at scale(−2.5e15): the pop-out "black screen". Same-window callers are
      // unaffected (first-frame capture ≈ call time).
      let startTime: number | null = null;
      const tick = (now: number): void => {
        if (startTime === null) startTime = now;
        const rawT = durationMs > 0 ? Math.min(1, (now - startTime) / durationMs) : 1;
        const t = easeInOutCubic(rawT);
        if (rawT < 1) {
          const f = focalAt(t);
          const s = startScale + (target.scale - startScale) * t;
          const anchorX = cx + (targetAnchorX - cx) * t;
          const anchorY = cy + (targetAnchorY - cy) * t;
          state.scale = s;
          state.tx = anchorX - f.x * s;
          state.ty = anchorY - f.y * s;
          apply();
          animRafId = win.requestAnimationFrame(tick);
        } else {
          // Snap exactly to the computed fit (honours insets/padding) and commit.
          animRafId = null;
          compositing = false;
          state.scale = target.scale;
          state.tx = target.tx;
          state.ty = target.ty;
          commitToWorld();
          if (onZoomChange) onZoomChange(state.scale);
          if (onTransformChange) onTransformChange(state.tx, state.ty, state.scale);
          notifySettled();
        }
      };
      animRafId = win.requestAnimationFrame(tick);
    },
    zoomBy(factor, anchorClient, durationMs = 180) {
      // A tap mid-tween steps from where that tween lands (read before
      // beginMove cancels it).
      const from = tweenTarget ?? state;
      if (!beginMove()) return;
      cameraOwned = true;
      wholeHeld = false;
      const a = anchorOf(anchorClient);
      const scale = clampScale(from.scale * factor, false);
      const wx = (a.x - from.tx) / from.scale;
      const wy = (a.y - from.ty) / from.scale;
      tweenTo({ scale, tx: a.x - wx * scale, ty: a.y - wy * scale }, durationMs, a.x, a.y, false);
    },
    panBy(dxPx, dyPx, durationMs = 180) {
      const from = tweenTarget ?? state;
      if (!beginMove()) return;
      cameraOwned = true;
      wholeHeld = false;
      tweenTo(
        { scale: from.scale, tx: from.tx - dxPx, ty: from.ty - dyPx },
        durationMs, cachedRect.width / 2, cachedRect.height / 2, false,
      );
    },
    setMotion(m) {
      if (m === null) {
        // Ease out; a loop that isn't running has nothing to stop.
        if (motionActive) { motionStopping = true; motionStopAt = null; }
        return;
      }
      cameraOwned = true;
      wholeHeld = false;
      motion = m;
      motionStopping = false;
      motionStopAt = null;
      if (motionActive) return; // loop already running — it reads the new values
      if (!beginMove()) { motion = null; return; }
      motionActive = true; // after beginMove: cancelAnimation clears it
      animRafId = win.requestAnimationFrame((t) => motionTick(t, null));
    },
    animateTo(target, durationMs, opts) {
      wholeHeld = false;
      const scale = clampScale(target.scale, opts?.ignoreFloor === true);
      // Already on its way there (e.g. a host re-issuing the ease it started, and
      // the host asks to resume it): restarting would only slow it down.
      const t = tweenTarget;
      if (t !== null && animRafId !== null) {
        const c = clampPanToBounds(
          plantBounds, { width: cachedRect.width, height: cachedRect.height }, scale, target.tx, target.ty,
        );
        if (Math.abs(t.scale - scale) <= 1e-9 * scale && Math.abs(t.tx - c.tx) < 1e-6 && Math.abs(t.ty - c.ty) < 1e-6) return;
      }
      if (!beginMove()) return;
      tweenTo(
        { tx: target.tx, ty: target.ty, scale },
        durationMs, cachedRect.width / 2, cachedRect.height / 2, opts?.ignoreFloor === true,
      );
    },
    setPlantBounds(newBounds: Bounds, opts?: { preserveView?: boolean; reclamp?: boolean }) {
      // A camera animation in flight (a held key's motion, a tap, a refit)
      // carries on through a same-plant rebuild: the moves clamp every frame
      // against the new bounds and floor, and a refit lands where it was going.
      const animating = animRafId !== null;
      if (opts?.preserveView && (opts.reclamp === false || animating)) {
        // Bounds + floor only: an in-flight move carries on. reclamp:false
        // redraws nothing; a rebuild mid-animation commits the camera where it
        // is now (the new plant shows sharp) and the animation composites on
        // from there. The cached rect, not a fresh read: a composite may be live.
        plantBounds = newBounds;
        if (viewportUsable(cachedRect)) {
          markFloor(cachedRect);
        }
        if (opts.reclamp !== false) { commitToWorld(); notifySettled(); }
        return;
      }
      settleNow();
      cancelAnimation();
      plantBounds = newBounds;
      if (opts?.preserveView) {
        // Same-plant rebuild: keep the current camera. Just recompute the zoom
        // floor against the new bounds and re-clamp the existing transform so it
        // stays valid (the plant may have grown). No refit → no jump to full view.
        refreshRect();
        markFloor(cachedRect);
        clampState();
        apply();
        return;
      }
      // Reset active focus to the new plant; callers (e.g. scheduleRebuild)
      // want both effects at once and don't need a separate refit() call.
      activeBounds = newBounds;
      activeWhole = true;
      fit();
    },
    refitHeldWholeFit(newBounds: Bounds) {
      // The auto-fit (nothing owns the camera) or a held whole fit; nothing else.
      // (A gesture clears the hold; a Fit pressed after one makes it again.)
      if (cameraOwned && !wholeHeld) return false;
      refreshRect();
      if (!viewportUsable(cachedRect)) return false;
      if (animRafId !== null) {
        // A whole fit in flight (the host's Fit): re-aimed, from where it is
        // now, at the new target. Any other move in flight is not ours.
        const w = wholeTween;
        if (!wholeHeld || !w) return false;
        plantBounds = newBounds;
        // The floor too is the whole plant's fit with its titles: solved anew
        // in the new face (fit() does this at rest; the tween does not).
        markFloor(cachedRect);
        handle.refitAnimated(newBounds, w.durationMs, w.minScale, true);
        return false; // its landing commit redraws, not now
      }
      plantBounds = newBounds;
      activeBounds = newBounds;
      activeWhole = true;
      fit();
      return true;
    },
    setTransform(tx: number, ty: number, scale: number) {
      // settleNow() drops compositing so apply() takes the commitToWorld path
      // (sharp <g> transform + onCommit → canvas redraw), not the CSS-wrapper path.
      settleNow();
      cancelAnimation();
      cameraOwned = true; // scripted camera — don't let a reflow auto-fit over it
      wholeHeld = false;
      state.tx = tx;
      state.ty = ty;
      state.scale = scale;
      apply();
    },
    ownCamera() {
      cameraOwned = true;
      wholeHeld = false;
    },
    isCameraUserOwned() {
      return userCameraOwned;
    },
    setFitPadding(padding: number) {
      FIT_PADDING = padding;
    },
    setPinchZoomGain(gain: number) {
      PINCH_ZOOM_GAIN = pinchGainFor(gain);
    },
    setTouchSlop(px: number | null) {
      // Not a finite number >= 0: as null (the fixed threshold stays).
      touchSlopPx = px !== null && Number.isFinite(px) && px >= 0 ? px : null;
    },
    setZoomOutMax(zoomOutMax: number) {
      ZOOM_MARGIN_FACTOR = marginFactorFor(zoomOutMax);
      if (!viewportUsable(cachedRect)) return; // no laid-out viewport → next fit picks it up
      markFloor(cachedRect);
      clampState();
      apply();
    },
    clientToWorld(clientX: number, clientY: number) {
      // The gBCR corner is the TRANSFORMED origin while a wrapper transform is
      // live: it already absorbs the wrapper translation (corner = untransformed
      // origin + (wx, wy)), so only the wrapper scale + the SETTLED transform
      // remain to invert — see clientPointToWorld. With no wrapper live this is
      // the plain (p - t) / scale inverse of the committed transform. Reads the
      // rect fresh (not cachedRect): unlike the gesture loop this runs once per
      // click, and the cached left/top may predate a layout shift.
      const r = svg.getBoundingClientRect();
      return clientPointToWorld(
        clientX - r.left,
        clientY - r.top,
        settled,
        paintedDelta ? paintedDelta.a : 1,
      );
    },
    destroy() {
      if (frameProbe !== null) { win.cancelAnimationFrame(frameProbe); frameProbe = null; }
      win.removeEventListener("resize", onResize);
      ro?.disconnect();
      cancelAnimation();
    },
  };
  return handle;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeInOutSine(t: number): number {
  return (1 - Math.cos(Math.PI * t)) / 2;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function fmt(n: number): string {
  return Math.abs(n) < 1e-4 ? "0" : n.toFixed(3);
}
