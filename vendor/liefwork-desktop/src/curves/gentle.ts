import type { Vec2 } from "../types.ts";

/** The frond curve (founder's trial, 8 December 2026): one gentle bend, no
 *  spiral. Its curvature is a half sine, κ(u) = (turn·π/2)/L · sin(πu), so the
 *  heading is closed-form, θ(u) = θ0 + turn·(1 − cos πu)/2: it turns smoothly
 *  and one way by exactly `turn` radians, leaving its fork straight and
 *  reaching its tip straight (no hook). The sign of `turn` is the side it
 *  bends to. */
export interface GentleParams { turn: number }

export interface GentleSpec { arcLength: number; originAngle: number; gentle: GentleParams }

/** Steps of the position table (midpoint rule on the closed-form heading). */
const STEPS = 64;

interface Table { L: number; turn: number; xs: Float64Array; ys: Float64Array }

/** Each curve's position table in its own frame (θ0 = 0), memoised on the
 *  spec object and rebuilt when its length or turn changes. Positions are a
 *  pure function of (arcLength, turn, originAngle, t), so a count-only and a
 *  full build (or a clone) sample the same floats. */
const tables = new WeakMap<GentleSpec, Table>();

const headingAt = (turn: number, u: number): number => turn * (1 - Math.cos(Math.PI * u)) / 2;

function tableOf(spec: GentleSpec): Table {
  const L = spec.arcLength, turn = spec.gentle.turn;
  const hit = tables.get(spec);
  if (hit && hit.L === L && hit.turn === turn) return hit;
  const xs = new Float64Array(STEPS + 1), ys = new Float64Array(STEPS + 1);
  const ds = L / STEPS;
  let x = 0, y = 0;
  for (let k = 0; k < STEPS; k++) {
    const th = headingAt(turn, (k + 0.5) / STEPS);
    x += Math.cos(th) * ds;
    y += Math.sin(th) * ds;
    xs[k + 1] = x; ys[k + 1] = y;
  }
  const t: Table = { L, turn, xs, ys };
  tables.set(spec, t);
  return t;
}

/** Point (relative to the branch origin), tangent and arc length at t ∈ [0, 1]:
 *  O(1) per sample — the table's node below t, then one midpoint step. */
export function sampleGentle(spec: GentleSpec, t: number): { point: Vec2; tangent: number; arcLength: number } {
  const u = Math.max(0, Math.min(1, t));
  const turn = spec.gentle.turn;
  const tb = tableOf(spec);
  const f = u * STEPS;
  const k = Math.min(STEPS - 1, Math.floor(f));
  const r = f - k;
  const ds = (r * spec.arcLength) / STEPS;
  const thm = headingAt(turn, (k + r / 2) / STEPS);
  const lx = tb.xs[k]! + Math.cos(thm) * ds, ly = tb.ys[k]! + Math.sin(thm) * ds;
  const c = Math.cos(spec.originAngle), s = Math.sin(spec.originAngle);
  return {
    point: { x: lx * c - ly * s, y: lx * s + ly * c },
    tangent: spec.originAngle + headingAt(turn, u),
    arcLength: u * spec.arcLength,
  };
}
