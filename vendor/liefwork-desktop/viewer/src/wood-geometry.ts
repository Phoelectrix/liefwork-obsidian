// Wood geometry (woodblocks spec 2026-10-26, "Forks: the flare", "The look",
// "Wide zoom"): pure, world-space outlines of each branch's wood, built once
// per plant. Nothing here draws; the wood pass (Task 4) fills these polygons.
//
// A branch's wood is its CENTRELINE offset by a half-width on both sides:
//   - centreline: the branch's curve, sampled with `sampleCurve` from the
//     branch origin (`branchOrigin`: the parent branch node's centre moved out
//     to the parent's wood surface, or the plant anchor for the stem). The
//     curve IS the centreline of every block on it (only liefs sit off it, by
//     liefOffset), and it needs no run-spacer special case, so a filled-run
//     (count-only) plant gives the same geometry as a full one. No lief
//     position is ever read. A seated child also gets a root: one more
//     centreline point, back at the parent node's centre, so its wood runs
//     into the parent's and the joint has no notch.
//   - half-width h(s) at arc s: the blocks' `woodHalf`, held between block
//     centres and eased (smoothstep) between two neighbours of different
//     width — the step-up at each fork, softened — plus the fork flare.
//   - flare: a child (not a frond) gains
//       flare · parentHalfAtFork · (1 − smoothstep(0, L, s))
//     on top, where L is the child-axis growth block's length (the bare
//     stretch at the child's base) and parentHalfAtFork is the parent branch
//     node's `woodHalf`. It is exactly 0 for s ≥ L, so every block centre
//     past the growth block keeps its `woodHalf`, and it decays monotonically.
//   - bands: band k is the same centreline offset by h(s)·(1 − k/bands): every
//     band is the same share of the local width, so a fat trunk shows the
//     whole ramp as plainly as a twig. Polygons are closed and plain (x, y)
//     pairs: left side base→tip, the tip cap (a half-disc of the band's tip
//     half-width), right side tip→base.
//   - glow: two halo outlines at h(s)·(1 + glowWidth) and h(s)·(1 + glowWidth/2),
//     drawn faint under the bands. Also a share of the width: no fixed size.
//   - levels of detail: 8, 16 and 64 samples uniform in arc, each built on
//     first use (`lod(i)`): a wide view only ever needs the coarse ones, and
//     building all three for every branch cost ~0.5-1 s on a 15k-branch plant.
//   - bounds: conservative, without building any outline. Between two
//     centreline samples Δs apart, every centreline point lies within Δs/2 of
//     one of them, and h never grows toward the tip, so the box of each
//     sample ± (the larger h of it and its predecessor, times 1 + glowWidth,
//     + Δs/2) holds the whole wood, glow and cap included (the cap's radius
//     is the tip half-width), and the root lies inside the parent's own box.

import type { Bounds, Branch, Plant } from "../../src/types.ts";
import { sampleCurve } from "../../src/curves/sample.ts";
import { branchOrigin } from "../../src/library/wood-offset.ts";
import { hexToOklch, oklchToHex } from "./oklch.ts";
import type { WoodStyling } from "./styling.ts";
import { blockByIdOf } from "./plant-index.ts";
import { runSteps, type Steps } from "./steps.ts";

export interface WoodLod {
  samples: number;
  /** bands[k]: closed polygon (x, y pairs, world space); 0 = outer, lightest. */
  bands: Float64Array[];
  /** The halo outlines, outer then inner (empty when `glowWidth` is 0). */
  glow: Float64Array[];
  /** 1 when the outline starts with the root point (a seated child), else 0:
   *  centreline sample i is left-side vertex i + root. */
  root: number;
}

export interface WoodBranch {
  branchId: string;
  frond: boolean;
  /** World box holding this branch's OWN wood (flare included), conservatively
   *  (a little larger than the outline); the subtree box stays `Branch.bounds`. */
  bounds: Bounds;
  lengthWorld: number;
  /** Half-width at the tip. */
  tipHalf: number;
  /** Half-width at the base, before the fork flare (`baseWoodHalf`). */
  maxHalf: number;
  /** Whether the branch has any wood (false: wood off, or zero width; no bands at any LOD). */
  hasWood: boolean;
  /** The outline's half-width at arc s (0..lengthWorld), fork flare included:
   *  the hover's hit width (the hit area is the wood's real shape). */
  halfAt(s: number): number;
  /** The arcs (ascending) where child branches leave this one: its branchNode blocks. */
  forks: Float64Array;
  /** The centreline's world point at arc s (0..lengthWorld). */
  centre(s: number): { x: number; y: number };
  /** Level of detail `i` (0..2: 8, 16, 64 samples), built on first use and kept. */
  lod(i: number): WoodLod;
  /** Every level of detail (builds the ones not yet built): for tests and tools. */
  readonly lods: WoodLod[];
  /** A folder carrying a frond: the arc where its frond stretch begins (midway
   *  between its last real fork, or its base, and its first pseudo-branch). */
  frondFrom?: number;
  /** The frond stretch's wood (frondFrom → tip), as `lod` (no root). */
  frondLod?(i: number): WoodLod;
}

export const WOOD_LOD_SAMPLES = [8, 16, 64] as const;
/** Centreline samples for the conservative bounds (no outline is built for them). */
const BOUND_SAMPLES = 64;
/** Cap segments per LOD (a half-disc). */
const CAP_SEGMENTS = [4, 6, 12] as const;

const smoothstep = (t: number): number => {
  const u = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return u * u * (3 - 2 * u);
};

/** The block fields the geometry reads (`growthBlock` is a library kind outside the base `Block` union). */
interface WoodBlock {
  id: string; branchId: string; kind: string; subtype?: string; role?: string;
  arcPosition: number; shortSide: number; woodHalf?: number; tangent?: number;
  position: { x: number; y: number };
}

interface Knots { arc: Float64Array; half: Float64Array }

function halfAt(k: Knots, fallback: number, s: number): number {
  const n = k.arc.length;
  if (n === 0) return fallback;
  if (s <= k.arc[0]!) return k.half[0]!;
  if (s >= k.arc[n - 1]!) return k.half[n - 1]!;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (k.arc[mid]! <= s) lo = mid; else hi = mid;
  }
  const a = k.half[lo]!, b = k.half[hi]!;
  if (a === b) return a;
  return a + (b - a) * smoothstep((s - k.arc[lo]!) / (k.arc[hi]! - k.arc[lo]!));
}

export function buildWood(plant: Plant, wood: WoodStyling): WoodBranch[] {
  return runSteps(buildWoodSteps(plant, wood));
}

/** Branches built between two yields of buildWoodSteps. */
const WOOD_STEP_BRANCHES = 400;

/** buildWood in steps (a growth film's opening). */
export function* buildWoodSteps(plant: Plant, wood: WoodStyling): Steps<WoodBranch[]> {
  const blocks = plant.blocks as unknown as WoodBlock[];
  const byBranch = new Map<string, WoodBlock[]>();
  const blockById = blockByIdOf(plant) as unknown as ReadonlyMap<string, WoodBlock>;
  for (const b of blocks) {
    let arr = byBranch.get(b.branchId);
    if (!arr) byBranch.set(b.branchId, (arr = []));
    arr.push(b);
  }
  const frondIds = new Set(plant.branches.filter((b) => b.frond !== undefined).map((b) => b.id));
  const out: WoodBranch[] = [];
  for (const br of plant.branches) {
    if (out.length > 0 && out.length % WOOD_STEP_BRANCHES === 0) yield;
    out.push(buildBranch(plant, br, byBranch.get(br.id) ?? [], blockById, wood, frondIds));
  }
  return out;
}

function buildBranch(
  plant: Plant, br: Branch, own: WoodBlock[], blockById: ReadonlyMap<string, WoodBlock>, wood: WoodStyling,
  frondIds: ReadonlySet<string> = new Set(),
): WoodBranch {
  const tipHalf = br.tipWoodHalf ?? 0;
  const baseHalf = br.baseWoodHalf ?? tipHalf;
  const arcLen = br.arcLength > 0 ? br.arcLength : 0;

  // Half-width knots: one per placed block (a lief run's reserved interior has no arc of its own).
  const placed = own
    .filter((b) => !(b.kind === "spacer" && b.role === "liefRun") && b.woodHalf !== undefined && Number.isFinite(b.arcPosition))
    .sort((a, b) => a.arcPosition - b.arcPosition);
  const knots: Knots = {
    arc: Float64Array.from(placed, (b) => b.arcPosition),
    half: Float64Array.from(placed, (b) => b.woodHalf!),
  };

  // The fork flare: only for a real child with a parent fork and a child-axis growth block.
  let flareAmp = 0, flareLen = 0;
  if (wood.flare > 0 && br.frond === undefined && br.parentBranchNodeId !== null) {
    const bn = blockById.get(br.parentBranchNodeId);
    const ca = own.find((b) => b.kind === "growthBlock" && b.subtype === "child-axis");
    if (bn?.woodHalf !== undefined && ca && ca.shortSide > 0) {
      flareAmp = wood.flare * bn.woodHalf;
      flareLen = ca.shortSide;
    }
  }
  const half = (s: number): number =>
    halfAt(knots, tipHalf, s) + (s < flareLen ? flareAmp * (1 - smoothstep(s / flareLen)) : 0);

  const o = branchOrigin(br, blockById, plant.anchor.position);
  // A seated child's root: back at its parent node's centre (inside the parent's wood).
  const bnPos = br.parentBranchNodeId ? blockById.get(br.parentBranchNodeId)?.position : undefined;
  const root = bnPos && (bnPos.x !== o.x || bnPos.y !== o.y)
    ? { x: bnPos.x, y: bnPos.y, a: Math.atan2(o.y - bnPos.y, o.x - bnPos.x) }
    : null;
  // A straight branch is sampled here, with sampleStraight's own arithmetic
  // (one cos and sin for the branch, not one per sample).
  const curve = br.curve, straight = curve.type === "straight";
  const cosA = straight ? Math.cos(curve.originAngle) : 0, sinA = straight ? Math.sin(curve.originAngle) : 0;
  const at = (s: number): { x: number; y: number; a: number } => {
    const t = arcLen > 0 ? s / arcLen : 0;
    if (straight) {
      const d = t * curve.arcLength;
      return { x: o.x + d * cosA, y: o.y + d * sinA, a: curve.originAngle };
    }
    const { point, tangent } = sampleCurve(curve, t);
    return { x: o.x + point.x, y: o.y + point.y, a: tangent };
  };

  const nBands = Math.max(1, Math.floor(wood.bands));
  const glowW = Math.max(0, wood.glowWidth);

  const buildLod = (li: number, s0 = 0): WoodLod => {
    const n = WOOD_LOD_SAMPLES[li]!;
    const useRoot = s0 === 0 ? root : null;
    const off = useRoot ? 1 : 0;
    const samples = n + off;
    const px = new Float64Array(samples), py = new Float64Array(samples), pa = new Float64Array(samples);
    const ph = new Float64Array(samples);
    if (useRoot) { px[0] = useRoot.x; py[0] = useRoot.y; pa[0] = useRoot.a; ph[0] = half(0); }
    for (let i = 0; i < n; i++) {
      const sI = s0 + (i / (n - 1)) * (arcLen - s0);
      const c = at(sI);
      px[i + off] = c.x; py[i + off] = c.y; pa[i + off] = c.a; ph[i + off] = half(sI);
    }
    const capN = CAP_SEGMENTS[li]!;
    // One outline at f·h(s): left side base→tip, the rounded tip, right side tip→base.
    const outline = (f: number): Float64Array => {
      const out = new Float64Array(4 * samples + 2 * (capN - 1));
      let w = 0;
      for (let i = 0; i < samples; i++) {
        const r = ph[i]! * f, a = pa[i]! - Math.PI / 2;
        out[w++] = px[i]! + r * Math.cos(a); out[w++] = py[i]! + r * Math.sin(a);
      }
      const last = samples - 1, rt = ph[last]! * f;
      for (let j = 1; j < capN; j++) {
        const a = pa[last]! - Math.PI / 2 + (j / capN) * Math.PI;
        out[w++] = px[last]! + rt * Math.cos(a); out[w++] = py[last]! + rt * Math.sin(a);
      }
      for (let i = last; i >= 0; i--) {
        const r = ph[i]! * f, a = pa[i]! + Math.PI / 2;
        out[w++] = px[i]! + r * Math.cos(a); out[w++] = py[i]! + r * Math.sin(a);
      }
      return out;
    };
    if (!(ph[off]! > 0)) return { samples: n, bands: [], glow: [], root: off };
    const bands: Float64Array[] = [];
    for (let k = 0; k < nBands; k++) bands.push(outline(1 - k / nBands));
    const glow = glowW > 0 ? [outline(1 + glowW), outline(1 + glowW / 2)] : [];
    return { samples: n, bands, glow, root: off };
  };
  const built: (WoodLod | undefined)[] = [undefined, undefined, undefined];
  const lod = (i: number): WoodLod => built[i] ?? (built[i] = buildLod(i));
  // The frond stretch: green means "no more folders from here on" (founder,
  // 18 November 2026). It starts midway between the last real sub-folder's fork
  // (or the base) and the first lief or pseudo-branch past it, and runs to the tip.
  let frondFrom: number | undefined;
  if (br.frond === undefined) {
    const childOf = (b: WoodBlock): string | undefined => (b as unknown as { childBranchId?: string }).childBranchId;
    let lastReal = 0;
    for (const b of own) {
      const child = b.kind === "branchNode" ? childOf(b) : undefined;
      if (child !== undefined && !frondIds.has(child) && Number.isFinite(b.arcPosition)) lastReal = Math.max(lastReal, b.arcPosition);
    }
    let firstLeaf = Infinity;
    for (const b of own) {
      if (!Number.isFinite(b.arcPosition) || b.arcPosition <= lastReal) continue;
      const child = b.kind === "branchNode" ? childOf(b) : undefined;
      if (b.kind === "lief" || (child !== undefined && frondIds.has(child))) firstLeaf = Math.min(firstLeaf, b.arcPosition);
    }
    if (Number.isFinite(firstLeaf)) frondFrom = Math.min(arcLen, (lastReal + firstLeaf) / 2);
  }
  const builtFrond: (WoodLod | undefined)[] = [undefined, undefined, undefined];
  const frondLod = frondFrom === undefined ? undefined
    : (i: number): WoodLod => builtFrond[i] ?? (builtFrond[i] = buildLod(i, frondFrom));

  // Conservative own-wood bounds from BOUND_SAMPLES centreline samples (see the
  // header). A branch with no wood gets its centreline's box (r = 0), so the box
  // stays valid and buildWood never throws.
  const hasWood = half(0) > 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ds = arcLen / (BOUND_SAMPLES - 1);
  let hPrev = half(0);
  for (let i = 0; i < BOUND_SAMPLES; i++) {
    const sI = i * ds;
    let cx: number, cy: number;
    if (straight) {
      const d = (arcLen > 0 ? sI / arcLen : 0) * curve.arcLength;
      cx = o.x + d * cosA; cy = o.y + d * sinA;
    } else {
      const c = at(sI);
      cx = c.x; cy = c.y;
    }
    const hI = half(sI);
    const r = hasWood ? Math.max(hPrev, hI) * (1 + glowW) + ds / 2 : 0;
    hPrev = hI;
    if (cx - r < x0) x0 = cx - r; if (cx + r > x1) x1 = cx + r;
    if (cy - r < y0) y0 = cy - r; if (cy + r > y1) y1 = cy + r;
  }

  if (root && hasWood) {
    const r = half(0) * (1 + glowW);
    if (root.x - r < x0) x0 = root.x - r; if (root.x + r > x1) x1 = root.x + r;
    if (root.y - r < y0) y0 = root.y - r; if (root.y + r > y1) y1 = root.y + r;
  }

  return {
    branchId: br.id,
    frond: br.frond !== undefined,
    bounds: { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } },
    lengthWorld: arcLen,
    tipHalf,
    maxHalf: baseHalf,
    hasWood,
    halfAt: half,
    forks: Float64Array.from(own.filter((b) => b.kind === "branchNode" && Number.isFinite(b.arcPosition)), (b) => b.arcPosition).sort(),
    centre: (s) => { const c = at(s); return { x: c.x, y: c.y }; },
    lod,
    get lods() { return WOOD_LOD_SAMPLES.map((_, i) => lod(i)); },
    ...(frondFrom !== undefined && frondLod ? { frondFrom, frondLod } : {}),
  };
}

/** The LOD for a branch drawn at `scale` px per world unit: 8 samples under 40 px long, 16 under 200, else 64. */
export function pickLod(b: WoodBranch, scale: number): WoodLod {
  const px = b.lengthWorld * scale;
  return b.lod(px < 40 ? 0 : px < 200 ? 1 : 2);
}

/** `bands` colours from rim to core. The first is the rim, exactly. Hue and
 *  chroma drift from the rim's to the core's (hue by the short way round, so a
 *  spectrum ramp shifts hue); lightness falls linearly from the rim's by
 *  `coreDarken` at the last band, so it is strictly decreasing whatever the
 *  core colour's own lightness. */
export function woodRamp(ramp: { rim: string; core: string }, bands: number, coreDarken: number): string[] {
  if (bands <= 1) return bands === 1 ? [ramp.rim] : [];
  const rim = hexToOklch(ramp.rim), core = hexToOklch(ramp.core);
  let dh = core.h - rim.h;
  if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const out = [ramp.rim];
  for (let k = 1; k < bands; k++) {
    const t = k / (bands - 1);
    out.push(oklchToHex({
      L: rim.L - coreDarken * t,
      C: rim.C + (core.C - rim.C) * t,
      h: (rim.h + dh * t + 360) % 360,
    }));
  }
  return out;
}
