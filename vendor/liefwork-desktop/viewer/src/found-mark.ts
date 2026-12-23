// The point of light (spec 2026-11-24-held-lens-design.md): a small white point
// with slowly turning rays at the place of each held lens's item (the found
// search result, the selected item). CSS elements in the motion layer, placed
// after each redraw, so they ride the pan and zoom transform and the canvas is
// never redrawn for them (a redraw of a large folder costs hundreds of ms; the
// pointer crosses a result a frame). A fixed size on screen whatever the zoom
// (mount-chrome.css, `.lw-found-star`).

export interface FoundMark {
  /** One star per point (the canvas's CSS px); none removes them all. */
  set(points: readonly { x: number; y: number }[]): void;
  destroy(): void;
}

/** The star's box (px): its rays' reach across. */
export const MARK_STAR_PX = 44;

const px = (v: number): string => `${Math.round(v * 100) / 100}px`;

/** The stars as the last children of `layer` (over everything), each centred
 *  on its point. Points are in `canvas`'s box: its offset in the layer is
 *  added. Nothing is made until something is marked. */
export function createFoundMark(layer: HTMLElement, canvas: Element): FoundMark {
  const doc = layer.ownerDocument;
  const stars: HTMLDivElement[] = [];
  let last = "";

  const removeFrom = (n: number): void => {
    for (const el of stars.splice(n)) el.remove();
  };

  return {
    set(points) {
      const c = canvas as HTMLElement;
      const ox = c.offsetLeft || 0, oy = c.offsetTop || 0;
      const key = points.length === 0 ? "" : `${ox}|${oy}|${points.map((p) => `${p.x},${p.y}`).join("|")}`;
      if (key === last) return;
      last = key;
      const half = MARK_STAR_PX / 2;
      points.forEach((p, i) => {
        let el = stars[i];
        if (!el) {
          el = doc.createElement("div");
          el.className = "lw-found-star";
          // Placed out of flow even before the stylesheet arrives.
          el.style.cssText = "position:absolute; left:0; top:0; pointer-events:none;";
          el.style.width = el.style.height = px(MARK_STAR_PX);
          layer.appendChild(el);
          stars.push(el);
        }
        el.style.transform = `translate(${px(p.x + ox - half)}, ${px(p.y + oy - half)})`;
      });
      removeFrom(points.length);
    },
    destroy() {
      removeFrom(0);
      last = "";
    },
  };
}
