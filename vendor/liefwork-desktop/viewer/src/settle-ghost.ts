// The settle ghost: when a redraw replaces a stretched (composited) picture,
// a copy of the old picture stays on top, placed exactly where it was, and
// fades out over the new one. So a zoom does not end in one cut.
//
// The copy rides the motion layer (inside it, over the skeleton canvas), so
// it keeps its place if the camera moves on while it fades. The fade is a
// compositor animation of `opacity` only: it runs through a busy main thread.
import type { CompositeDelta } from "./pan-zoom-math";

export interface SettleGhost {
  /** Copy `source` as it is now (call BEFORE redrawing it) and fade the copy
   *  out from where the composite `delta` had it on screen. */
  show(delta: CompositeDelta): void;
  /** Drop a ghost at once (a new plant: the old picture is not this coral). */
  hide(): void;
  /** Whether a ghost is fading now. */
  showing(): boolean;
  destroy(): void;
}

/** `source` is the skeleton canvas; the ghost is inserted after it. `fadeMs`
 *  is read at each show (0 = no ghost). `onGone` is called when a showing
 *  ghost goes (faded out, or hidden). */
export function installSettleGhost(source: HTMLCanvasElement, fadeMs: () => number, onGone?: () => void): SettleGhost {
  const doc = source.ownerDocument;
  // Made on the first show: a mount that never fades adds nothing to the page.
  let wrap: HTMLDivElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let anim: Animation | null = null;
  let visible = false;

  const hide = (): void => {
    if (anim) { anim.onfinish = null; anim.cancel(); anim = null; }
    if (wrap) wrap.style.display = "none";
    if (visible) { visible = false; onGone?.(); }
  };

  return {
    show(delta) {
      const ms = fadeMs();
      if (!(ms > 0) || typeof source.animate !== "function") return;
      if (source.width === 0 || source.height === 0) return;
      if (!wrap || !canvas) {
        wrap = doc.createElement("div");
        wrap.style.cssText =
          "position:absolute; inset:0; transform-origin:0 0; pointer-events:none; display:none; will-change:opacity;";
        canvas = doc.createElement("canvas");
        wrap.appendChild(canvas);
        source.after(wrap);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      if (canvas.width !== source.width || canvas.height !== source.height) {
        canvas.width = source.width;
        canvas.height = source.height;
      } else ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Same box as the source (its overscan offsets and size).
      const s = source.style;
      canvas.style.cssText =
        `position:absolute; top:${s.top}; left:${s.left}; width:${s.width}; height:${s.height}; pointer-events:none;`;
      ctx.drawImage(source, 0, 0);
      wrap.style.transform = `translate(${delta.wx}px, ${delta.wy}px) scale(${delta.a})`;
      wrap.style.display = "block";
      visible = true;
      if (anim) { anim.onfinish = null; anim.cancel(); }
      const a = wrap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-out", fill: "forwards" });
      anim = a;
      a.onfinish = () => { if (anim === a) hide(); };
    },
    hide,
    showing: () => visible,
    destroy() {
      hide();
      wrap?.remove();
    },
  };
}
