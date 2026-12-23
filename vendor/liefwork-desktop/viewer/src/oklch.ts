// Colour maths for the look: sRGB hex ⇄ OKLab/OKLCH, an sRGB alpha-composite,
// and APCA-W3 0.0.98G contrast (a port of the mock-up's `apca`, coral-mockup.html
// ~l.186). Pure functions on "#rrggbb" strings; no DOM.

const hexRgb = (h: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

const rgbHex = (c: number[]): string =>
  "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();

const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);

export type Oklab = [number, number, number];

export function hexToOklab(hex: string): Oklab {
  const [r, g, b] = hexRgb(hex).map(lin) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToHex([L, a, b]: Oklab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return rgbHex([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map(gam));
}

/** OKLCH: L 0–1, C chroma, h degrees. */
export function hexToOklch(hex: string): { L: number; C: number; h: number } {
  const [L, a, b] = hexToOklab(hex);
  return { L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

export function oklchToHex({ L, C, h }: { L: number; C: number; h: number }): string {
  const r = (h * Math.PI) / 180;
  return oklabToHex([L, C * Math.cos(r), C * Math.sin(r)]);
}

/** Distance between two colours in OKLab (the ΔE of "distinguishable hues"). */
export function deltaE(a: string, b: string): number {
  const p = hexToOklab(a), q = hexToOklab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** `fg` laid over `bg` at `alpha`, composited in sRGB (what the canvas does). */
export function mixHex(fg: string, bg: string, alpha: number): string {
  const f = hexRgb(fg), b = hexRgb(bg);
  return rgbHex(b.map((c, i) => c + alpha * (f[i]! - c)));
}

/** The colour with its OKLCH lightness moved by `dL`, hue and chroma kept
 *  (the result is clamped into sRGB by the channel clamp). */
export function liftLightness(hex: string, dL: number): string {
  const { L, C, h } = hexToOklch(hex);
  return oklchToHex({ L: L + dL, C, h });
}

/** APCA-W3 0.0.98G lightness contrast, absolute value (0 … ~108). */
export function apcaLc(text: string, bg: string): number {
  const Y = (h: string): number => {
    const [r, g, b] = hexRgb(h).map((v) => v ** 2.4) as [number, number, number];
    return 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  };
  const clamp = (y: number): number => (y > 0.022 ? y : y + (0.022 - y) ** 1.414);
  const t = clamp(Y(text)), b = clamp(Y(bg));
  if (Math.abs(b - t) < 0.0005) return 0;
  if (b > t) {
    const S = (b ** 0.56 - t ** 0.57) * 1.14;
    return S < 0.1 ? 0 : (S - 0.027) * 100;
  }
  const S = (b ** 0.65 - t ** 0.62) * 1.14;
  return S > -0.1 ? 0 : -(S + 0.027) * 100;
}
