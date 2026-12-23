// The atmosphere under the transparent canvas (design §8, handover §7): four
// stacked CSS-gradient divs that paint the coral's background. They are siblings
// BEFORE `.lw-motion-layer` (never inside it), so they stay put during pan/zoom.
import type { StylingConfig } from "./styling.ts";

type Atmosphere = StylingConfig["atmosphere"];
export type AtmosphereLayer = { name: "ground" | "haze" | "scanlines" | "vignette"; background: string };

/** Round alphas so float noise (0.42*0.5) never leaks into the CSS. */
const alpha = (v: number, s: number): number => Math.round(v * s * 1000) / 1000;

function hexRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The layers in DOM order; a disabled layer is omitted, ground is always there. */
export function atmosphereLayers(a: Atmosphere): AtmosphereLayer[] {
  const s = a.strength;
  const out: AtmosphereLayer[] = [
    { name: "ground", background: `radial-gradient(ellipse at 50% 40%, ${a.ground} 0%, ${a.groundDeep} 100%)` },
  ];
  if (a.haze) {
    const [r, g, b] = hexRgb(a.hazeColor);
    const h = (v: number) => `rgba(${r},${g},${b},${alpha(v, s)})`;
    out.push({ name: "haze", background: `linear-gradient(to bottom, ${h(0.16)} 0%, ${h(0.05)} 30%, transparent 60%)` });
  }
  if (a.scanlines) {
    out.push({
      name: "scanlines",
      background: `repeating-linear-gradient(to bottom, rgba(0,0,0,${alpha(0.22, s)}) 0 1px, transparent 1px 3px)`,
    });
  }
  if (a.vignette) {
    out.push({
      name: "vignette",
      background: `radial-gradient(ellipse at 50% 45%, transparent 45%, rgba(0,0,0,${alpha(0.42, s)}) 100%)`,
    });
  }
  return out;
}

/** Puts the layers at the START of `container` (before anything already there). */
export function installAtmosphere(container: HTMLElement, a: Atmosphere): { update(a: Atmosphere): void; destroy(): void } {
  let divs: HTMLElement[] = [];
  const render = (next: Atmosphere): void => {
    for (const d of divs) d.remove();
    divs = atmosphereLayers(next).map((l) => {
      const d = container.ownerDocument.createElement("div");
      d.className = `lw-atmosphere lw-atmosphere-${l.name}`;
      d.style.cssText = `position:absolute; inset:0; pointer-events:none; background:${l.background};`;
      return d;
    });
    const first = container.firstChild;
    for (const d of divs) container.insertBefore(d, first);
  };
  render(a);
  return { update: render, destroy: () => { for (const d of divs) d.remove(); divs = []; } };
}
