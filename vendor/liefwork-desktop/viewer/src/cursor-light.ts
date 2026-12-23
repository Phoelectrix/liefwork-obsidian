// The cursor light's state (spec 2026-10-22-cursor-light-design.md §3, §4.1):
// glows with a decaying trail, and ONE stencil that crossfades to the target
// under the cursor as it moves (founder: continuous, one stencil; 25 Oct: the
// lens takes a lief by the click's rule, not within the glow's radius).
// Pure — no DOM. The overlay feeds it the targets near the cursor each frame
// and draws what it returns.
import type { CursorLightStyling } from "./styling.ts";

export interface LightTargetBase {
  id: string;
  /** Screen px from the cursor to the target's drawn shape. */
  d: number;
  /** May become the stencil (a readable lief with a leaf). */
  stencilable: boolean;
  /** May take a glow slot (drawn labels and stems). Undrawn leaves and
   *  envelope files can be the stencil but never glow. */
  glowable: boolean;
  /** The folder of the branch under the cursor (branch-light.ts): it takes the
   *  stencil ahead of every other target, the held stencil and the radius. */
  promoted?: boolean;
  /** Under the cursor by the click's rule (the label a click there selects,
   *  or an envelope file whose slot holds the cursor), with the lens's
   *  LENS_EXIT_PX exit hold: only such a target (or a promoted one) may take
   *  the stencil — never one merely within the radius. */
  under?: boolean;
}

export interface LightFrame<T extends LightTargetBase> {
  cursor: { x: number; y: number } | null;
  /** Brightest first, at most maxGlows. */
  glows: { target: T; I: number }[];
  /** The outgoing stencil (during a crossfade) first, the current one last. */
  stencils: { target: T; ramp: number }[];
  /** A trail is fading or a ramp is running: draw another frame. */
  needsFrame: boolean;
}

export type LightCfg = Pick<CursorLightStyling, "radiusPx" | "trailMs" | "rampMs" | "switchPx" | "maxGlows">;

export interface CursorLight<T extends LightTargetBase> {
  readonly cursor: { x: number; y: number } | null;
  /** The id of the current stencil (the one a rival must beat by switchPx). */
  readonly current: string | null;
  move(x: number, y: number): void;
  leave(): void;
  suspend(): void;
  update(targets: readonly T[], t: number): LightFrame<T>;
}

/** 1 − (d / R)² inside the radius, 0 outside (the 7 April LiefReader falloff). */
export function glowIntensity(d: number, radiusPx: number): number {
  if (!(radiusPx > 0) || d >= radiusPx) return 0;
  const r = Math.max(0, d) / radiusPx;
  return 1 - r * r;
}

/** Hysteresis at the lens's reach edge (CSS px): the lief lensed now stays
 *  lensed until the cursor is this much beyond a click's reach of it. */
export const LENS_EXIT_PX = 2;

const EPS = 0.01;
const EMPTY = { cursor: null, glows: [], stencils: [], needsFrame: false };

interface Glow<T> { target: T; I0: number; t0: number; live: boolean }
interface Ramp<T> { target: T; from: number; to: number; start: number }

export function createCursorLight<T extends LightTargetBase>(cfg: () => LightCfg): CursorLight<T> {
  let cursor: { x: number; y: number } | null = null;
  const glows = new Map<string, Glow<T>>();
  const ramps = new Map<string, Ramp<T>>();
  let current: string | null = null;

  const glowAt = (g: Glow<T>, t: number): number => {
    if (g.live) return g.I0;
    const half = cfg().trailMs;
    if (!(half > 0)) return 0;
    return g.I0 * Math.pow(0.5, Math.max(0, t - g.t0) / half);
  };
  const rampAt = (r: Ramp<T>, t: number): number => {
    const ms = cfg().rampMs;
    if (!(ms > 0)) return r.to;
    const k = Math.min(1, Math.max(0, (t - r.start) / ms));
    return r.from + (r.to - r.from) * k;
  };
  const clear = (): void => { cursor = null; glows.clear(); ramps.clear(); current = null; };

  return {
    get cursor() { return cursor; },
    get current() { return current; },
    move(x, y) { cursor = { x, y }; },
    leave: clear,
    suspend: clear,
    update(targets, t) {
      if (!cursor) return { ...EMPTY, glows: [], stencils: [] };
      const c = cfg();
      // 1. Glows: in range → live at the falloff; left behind → a fading trail.
      const seen = new Set<string>();
      for (const tg of targets) {
        if (!tg.glowable) continue;
        const I = glowIntensity(tg.d, c.radiusPx);
        if (I <= 0) continue;
        seen.add(tg.id);
        glows.set(tg.id, { target: tg, I0: I, t0: t, live: true });
      }
      let trailing = false;
      const out: { target: T; I: number }[] = [];
      for (const [id, g] of glows) {
        if (g.live && !seen.has(id)) { g.live = false; g.t0 = t; }
        const I = glowAt(g, t);
        if (I < EPS) { glows.delete(id); continue; }
        if (!g.live) trailing = true;
        out.push({ target: g.target, I });
      }
      out.sort((a, b) => b.I - a.I);
      if (out.length > c.maxGlows) out.length = Math.max(0, c.maxGlows);

      // 2. The one stencil: a promoted target (the branch's folder) at once,
      //    wherever it lies; else the nearest stencilable target under the
      //    cursor by the click's rule (`under`), held against a rival (two
      //    envelope files' overlapping slots) until it is nearer by switchPx.
      //    The radius bounds the glows only.
      const promoted = targets.find((x) => x.promoted && x.stencilable);
      let next: T | null;
      if (promoted) next = promoted;
      else {
        let best: T | null = null;
        for (const tg of targets) if (tg.stencilable && tg.under && (!best || tg.d < best.d)) best = tg;
        const held = current === null ? undefined : targets.find((x) => x.id === current && x.stencilable && x.under);
        next = held && best && best.id !== held.id && best.d + c.switchPx > held.d ? held : best;
      }
      const nextId = next?.id ?? null;
      if (nextId !== current) {
        if (current !== null) {
          const r = ramps.get(current);
          if (r) ramps.set(current, { target: r.target, from: rampAt(r, t), to: 0, start: t });
        }
        if (next) {
          const r = ramps.get(next.id);
          ramps.set(next.id, { target: next, from: r ? rampAt(r, t) : 0, to: 1, start: t });
        }
        current = nextId;
      } else if (next) {
        ramps.get(next.id)!.target = next;
      }
      let ramping = false;
      const stencils: { target: T; ramp: number }[] = [];
      for (const [id, r] of ramps) {
        const v = rampAt(r, t);
        if (r.to === 0 && v <= 0) { ramps.delete(id); continue; }
        if (v !== r.to) ramping = true;
        stencils.push({ target: r.target, ramp: v });
      }
      stencils.sort((a, b) => (a.target.id === current ? 1 : 0) - (b.target.id === current ? 1 : 0));
      return { cursor, glows: out, stencils, needsFrame: trailing || ramping };
    },
  };
}
