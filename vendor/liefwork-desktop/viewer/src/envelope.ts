// Run envelopes (leaf grammar, spec 2026-10-07 §4): one leaf-shaped membrane
// per folder's run of files — the smoothed outline of those files' leaves,
// built once per plant in world space. Containment: each side's profile is a
// max-filter of radius R+1 followed by a moving average of radius R. Every
// averaged element m[j] (|j-i| ≤ R) is a max that covers bin i and its
// neighbours i±1 (the outline interpolates linearly between bin centres, so a
// point near a bin edge is bounded by the neighbour's value too), hence every
// bin and the straight segments between them are ≥ the raw extent of every
// point in them.
import { leafExtremes, leafPlacement, leafPlacementNamed, type LabelLike, type LabelMeasure, type LeafStyling } from "./leaf.ts";
import type { StylingConfig } from "./styling.ts";
import type { RunEntry } from "./lief-runs.ts";
import { liefOffset } from "../../src/library/wood-offset.ts";

export interface Envelope {
  outline: number[];
  maxBreadth: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}
export interface EnvelopeInput {
  x0: number; y0: number; x1: number; y1: number; points: [number, number][];
  /** A run's input only: each point's file, by the folder's file index (0 and the last are the endpoints, an
   *  interior file is its ordinal + 1), and each file's node along the axis (from x0, world units). */
  owner?: Int32Array;
  nodeS?: Float64Array;
}

const R = 2;

function smoothMax(v: Float64Array): Float64Array {
  const n = v.length, m = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let x = 0;
    for (let j = Math.max(0, i - R - 1); j <= Math.min(n - 1, i + R + 1); j++) x = Math.max(x, v[j]!);
    m[i] = x;
  }
  for (let i = 0; i < n; i++) {
    let sum = 0, c = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) { sum += m[j]!; c++; }
    out[i] = sum / c;
  }
  return out;
}

/** A frond's hull (founder, 18 November 2026: "one envelope that envelops all
 *  pseudo-branches symmetrically with a small margin"): both sides take the
 *  larger extent, the profile is made single-peaked (rises to its widest, then
 *  only narrows: no zig-zag between pseudo-branches), and `margin` (world
 *  units) is added all round. */
export interface HullShape {
  symmetric?: boolean; unimodal?: boolean; margin?: number;
  /** The base's depth behind the first fork, as a share of the base's
   *  half-width: each side rises from the stem to full width along a
   *  sigmoid (founder, 18 November 2026: leaf-like, not cut straight across). */
  base?: number;
}

function unimodal(v: Float64Array): Float64Array {
  const n = v.length, pre = new Float64Array(n), suf = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0, m = 0; i < n; i++) pre[i] = m = Math.max(m, v[i]!);
  for (let i = n - 1, m = 0; i >= 0; i--) suf[i] = m = Math.max(m, v[i]!);
  for (let i = 0; i < n; i++) out[i] = Math.min(pre[i]!, suf[i]!);
  return out;
}

export function buildEnvelope(inp: EnvelopeInput, maxBins = 64, shape: HullShape = {}): Envelope | null {
  const dx = inp.x1 - inp.x0, dy = inp.y1 - inp.y0;
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return null;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  let sMin = 0, sMax = len;
  const ss: number[] = [], ds: number[] = [];
  for (const [px, py] of inp.points) {
    const rx = px - inp.x0, ry = py - inp.y0;
    const s = rx * ux + ry * uy, d = rx * nx + ry * ny;
    ss.push(s); ds.push(d);
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
  }
  const bins = Math.min(maxBins, Math.max(8, Math.ceil(inp.points.length / 2)));
  const w = (sMax - sMin) / bins;
  const up = new Float64Array(bins), lo = new Float64Array(bins);
  for (let i = 0; i < ss.length; i++) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor((ss[i]! - sMin) / w)));
    if (ds[i]! > 0) up[b] = Math.max(up[b]!, ds[i]!);
    else lo[b] = Math.max(lo[b]!, -ds[i]!);
  }
  let U = smoothMax(up), D = smoothMax(lo);
  if (shape.symmetric) { for (let i = 0; i < bins; i++) U[i] = Math.max(U[i]!, D[i]!); D = U; }
  // Single-peaked, then smoothed again (a max-filter first, so still containing).
  if (shape.unimodal) { U = smoothMax(unimodal(U)); D = shape.symmetric ? U : smoothMax(unimodal(D)); }
  const margin = shape.margin ?? 0;
  if (margin > 0) {
    const U2 = U.map((v) => v + margin);
    U = U2; D = shape.symmetric ? U2 : D.map((v) => v + margin);
  }
  let maxBreadth = 0;
  for (let i = 0; i < bins; i++) maxBreadth = Math.max(maxBreadth, U[i]!, D[i]!);
  const cap = Math.max(w, 0.5 * Math.max(U[0]!, D[0]!, U[bins - 1]!, D[bins - 1]!));
  const out: number[] = [];
  const at = (s: number, d: number) => out.push(inp.x0 + ux * s + nx * d, inp.y0 + uy * s + ny * d);
  const s0 = sMin - margin, s1 = sMax + margin;
  // A frond's hull: a sigmoid base from the stem out to full width on each
  // side, shallow (shape.base × the half-width) so it barely reaches behind.
  const bd = shape.unimodal ? (shape.base ?? 0) : -1;
  const SIG = 8;
  const sig = (t: number): number => t * t * (3 - 2 * t);
  if (bd >= 0) {
    for (let k = 0; k < SIG; k++) { const t = k / SIG; at(s0 - bd * U[0]! * (1 - t), U[0]! * sig(t)); }
  } else at(sMin - cap, 0);
  at(s0, U[0]!);
  for (let i = 0; i < bins; i++) at(sMin + (i + 0.5) * w, U[i]!);
  at(s1, U[bins - 1]!);
  at(s1 + cap, 0);
  at(s1, -D[bins - 1]!);
  for (let i = bins - 1; i >= 0; i--) at(sMin + (i + 0.5) * w, -D[i]!);
  at(s0, -D[0]!);
  if (bd >= 0) for (let k = SIG - 1; k >= 1; k--) { const t = k / SIG; at(s0 - bd * D[0]! * (1 - t), -D[0]! * sig(t)); }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < out.length; i += 2) {
    minX = Math.min(minX, out[i]!); maxX = Math.max(maxX, out[i]!);
    minY = Math.min(minY, out[i + 1]!); maxY = Math.max(maxY, out[i + 1]!);
  }
  return { outline: out, maxBreadth, bounds: { minX, minY, maxX, maxY } };
}

export function pointInOutline(o: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
    const xi = o[i]!, yi = o[i + 1]!, xj = o[j]!, yj = o[j + 1]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface RunEnvelopeDeps {
  labelById: Map<string, LabelLike & { anchorX: number; anchorY: number; nodeX: number; nodeY: number }>;
  sideById: Map<string, "left" | "right">;
  /** Endpoint lief tangents (wood on: to take their offsets back off the band);
   *  absent → the band's own direction. */
  tangentById?: Map<string, number>;
  fileName: (folderId: string, ordinal: number) => string | undefined;
  /** Each endpoint lief's file index (LiefBlock.fileIndex); absent → by its place on the band. */
  fileIndexById?: Map<string, number>;
  /** True: the input also carries each point's file and each file's node (`owner`, `nodeS`), for a still's
   *  partly shown run (partialEnvelopeInputs). Absent: neither is made. */
  owners?: boolean;
  leaf: LeafStyling;
  look?: StylingConfig["look"];
  /** THE text-width source (the renderer's measure cache; linear in px, so it
   *  measures in world units as well as screen px). */
  measure: LabelMeasure;
  worldPxScale: number;
}

/** A run's leaf extremes in world space: every file (endpoints + interior;
 *  a folder has no lief). Interior sides follow fanInfoForFilled's
 *  rule: no alternation → "left"; else ordinal k even → runFirstSide, odd →
 *  other. An interior anchor is its lerped node + its side's ray at its fan
 *  position. The fan (projection `liefFanRange`) turns each side's ray
 *  linearly across that side's liefs, the first file at position 0 and the
 *  last at 1, and the two sides mirror each other across the stem; so the
 *  first endpoint gives both sides' rays at 0, the last both at 1, and every
 *  interior ray is interpolated between them (angle and length). With one
 *  endpoint only, its ray (mirrored for the other side) is used throughout. */
export function runEnvelopeInput(e: RunEntry, d: RunEnvelopeDeps): EnvelopeInput | null {
  type End = NonNullable<ReturnType<typeof d.labelById.get>>;
  const ends: { lp: End; side: "left" | "right"; id: string }[] = [];
  for (const id of e.endpointIds) {
    const lp = d.labelById.get(id), side = d.sideById.get(id);
    if (lp && side) ends.push({ lp, side, id });
  }
  // No endpoint with a known side: no ray to place interior files with.
  if (ends.length === 0) return null;
  let { x0, y0, x1, y1 } = e.band;
  // Wood on: the band runs between the endpoint liefs, which sit off the
  // branch axis by their wood (liefOffset); the axis is the centreline, so take
  // each endpoint's offset back off. Interior files get their own side's below.
  const wood = e.run.runWoodHalf;
  if (wood !== undefined) {
    const bandAngle = Math.atan2(y1 - y0, x1 - x0);
    const unOffset = (x: number, y: number): [number, number] => {
      const q = ends.find((c) => c.lp.nodeX === x && c.lp.nodeY === y);
      if (!q) return [x, y];
      const o = liefOffset(d.tangentById?.get(q.id) ?? bandAngle, q.side, wood);
      return [x - o.x, y - o.y];
    };
    [x0, y0] = unOffset(x0, y0);
    [x1, y1] = unOffset(x1, y1);
  }
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = len > 0 ? (x1 - x0) / len : 1, uy = len > 0 ? (y1 - y0) / len : 0;
  const nx = -uy, ny = ux;
  const mirror = (rx: number, ry: number): [number, number] => {
    const k = 2 * (rx * nx + ry * ny);
    return [rx - k * nx, ry - k * ny];
  };
  const flip = (r: End): End => ({
    ...r,
    anchorH: r.anchorH === "left" ? "right" : r.anchorH === "right" ? "left" : "center",
    anchorV: r.anchorV === "top" ? "bottom" : r.anchorV === "bottom" ? "top" : "middle",
  });
  // First / last endpoint: the one whose node is nearer the band's start.
  const along = (q: End) => (q.nodeX - x0) * ux + (q.nodeY - y0) * uy;
  ends.sort((a, b) => along(a.lp) - along(b.lp));
  const first = ends[0]!, last = ends[ends.length - 1]!;
  interface SideRay { rx: number; ry: number; ref: End }
  const raysAt = (q: { lp: End; side: "left" | "right" }): Record<"left" | "right", SideRay> => {
    const own: SideRay = { rx: q.lp.anchorX - q.lp.nodeX, ry: q.lp.anchorY - q.lp.nodeY, ref: q.lp };
    const [mx, my] = mirror(own.rx, own.ry);
    const other: SideRay = { rx: mx, ry: my, ref: flip(q.lp) };
    return q.side === "left" ? { left: own, right: other } : { left: other, right: own };
  };
  const at0 = raysAt(first), at1 = ends.length > 1 ? raysAt(last) : at0;
  // A curved stem's endpoint tangents (its interior rays turn from their blend).
  const tan0 = e.nodeTangents ? d.tangentById?.get(first.id) : undefined;
  const tan1 = e.nodeTangents ? d.tangentById?.get(last.id) : undefined;
  // `turn` places the ray's angle, `pos` its length (the distance ramp): they
  // differ only for a side with one lief, whose fan offset is 0 (mid-fan)
  // while its fan position is 0.
  const rayFor = (side: "left" | "right", turn: number, pos: number): SideRay => {
    const a = at0[side], b = at1[side];
    const t = Math.min(1, Math.max(0, turn)), tl = Math.min(1, Math.max(0, pos));
    const a0 = Math.atan2(a.ry, a.rx);
    let da = Math.atan2(b.ry, b.rx) - a0;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    const l = Math.hypot(a.rx, a.ry) * (1 - tl) + Math.hypot(b.rx, b.ry) * tl;
    const ang = a0 + da * t;
    return { rx: Math.cos(ang) * l, ry: Math.sin(ang) * l, ref: t < 0.5 ? a.ref : b.ref };
  };
  const n = e.run.runCount ?? 0;
  const pts: [number, number][] = [];
  // A still's run only: each point's file (file index), and each file's node along the axis.
  const owners: number[] | null = d.owners === true ? [] : null;
  const nodeS: Float64Array | null = owners ? new Float64Array(n + 2) : null;
  let owner = 0;
  const push = (x: number, y: number) => { pts.push([x, y]); owners?.push(owner); };
  /** `name`: an interior file, laid out as `lp` with that name. */
  const addLeaf = (lp: LabelLike, ax: number, ay: number, name?: string) => {
    const px = lp.intrinsicFontSize * d.worldPxScale;
    // The renderer's placement (R1): the leaf's base one petiole out from the ray end.
    const pl = name === undefined ? leafPlacement(lp, px, d.leaf, d.measure, d.look) : leafPlacementNamed(lp, name, px, d.leaf, d.measure, d.look);
    if (!pl) { push(ax, ay); return; }
    const ox = ax + pl.textDx, oy = ay + pl.textDy;
    for (const [lx, ly] of leafExtremes(pl.leaf)) push(ox + lx, oy + ly);
  };
  for (const id of e.endpointIds) {
    const lp = d.labelById.get(id);
    if (!lp) continue;
    if (nodeS) {
      // The first file (index 0) is the endpoint nearer the band's start; the last, the folder's last file.
      owner = d.fileIndexById?.get(id) ?? (ends.length > 1 && lp === last.lp ? n + 1 : 0);
      if (owner < 0 || owner > n + 1) owner = lp === last.lp && ends.length > 1 ? n + 1 : 0;
      nodeS[owner] = along(lp);
    }
    push(lp.nodeX, lp.nodeY); addLeaf(lp, lp.anchorX, lp.anchorY);
  }
  // Per-side fan positions (fanInfoForFilled over this run's files: the first
  // endpoint, the interior, the last endpoint).
  const firstSide = e.run.runFirstSide === "right" ? "right" : "left";
  const sideOf = (k: number): "left" | "right" =>
    !e.run.runAlternate ? "left" : k % 2 === 0 ? firstSide : firstSide === "left" ? "right" : "left";
  const firstCount = e.run.runAlternate ? Math.ceil(n / 2) : n;
  const interior = { left: 0, right: 0 };
  if (!e.run.runAlternate) interior.left = n;
  else { interior[firstSide] = firstCount; interior[firstSide === "left" ? "right" : "left"] = n - firstCount; }
  const startOn = { left: first.side === "left" ? 1 : 0, right: first.side === "right" ? 1 : 0 };
  const count = {
    left: startOn.left + interior.left + (ends.length > 1 && last.side === "left" ? 1 : 0),
    right: startOn.right + interior.right + (ends.length > 1 && last.side === "right" ? 1 : 0),
  };
  for (let k = 0; k < n; k++) {
    const side = sideOf(k);
    const before = e.run.runAlternate ? Math.floor(k / 2) : k;
    const pos = (startOn[side] + before) / Math.max(count[side] - 1, 1);
    let r = rayFor(side, count[side] <= 1 ? 0.5 : pos, pos);
    const t = (k + 1) / (n + 1);
    if (e.nodeTangents && tan0 !== undefined && tan1 !== undefined) {
      // A curved stem: the ray turns with the stem, so turn the interpolated
      // ray by how far this file's tangent is from the endpoints' blend.
      const dt = e.nodeTangents[k]! - (tan0 + (tan1 - tan0) * t);
      const c = Math.cos(dt), sn = Math.sin(dt);
      r = { ...r, rx: r.rx * c - r.ry * sn, ry: r.rx * sn + r.ry * c };
    }
    let nxp = x0 + (x1 - x0) * t, nyp = y0 + (y1 - y0) * t;
    if (e.nodes) {
      // A curved stem (the frond curve): the file's own place, wood offset included.
      nxp = e.nodes[2 * k]!; nyp = e.nodes[2 * k + 1]!;
    } else if (wood !== undefined) {
      const o = liefOffset(Math.atan2(uy, ux), side, wood);
      nxp += o.x; nyp += o.y;
    }
    const name = d.fileName(e.folderId, k) ?? "";
    if (nodeS) { owner = k + 1; nodeS[owner] = (nxp - x0) * ux + (nyp - y0) * uy; }
    addLeaf(r.ref, nxp + r.rx, nyp + r.ry, name);
  }
  return owners && nodeS ? { x0, y0, x1, y1, points: pts, owner: Int32Array.from(owners), nodeS } : { x0, y0, x1, y1, points: pts };
}

/** A run's envelope input less the files not shown (`shown`: 1 per file index, as `owner`), one input per
 *  stretch of consecutive shown files: each holds that stretch's points, on the same axis cut to its nodes and half
 *  a `pitch` past them, so a partly shown run's membrane lies over its shown files only and leaves the gaps of the
 *  files not shown yet. Empty when no file of it is shown, or the input carries no owners (not a still's run). */
export function partialEnvelopeInputs(inp: EnvelopeInput, shown: Uint8Array, pitch: number): EnvelopeInput[] {
  const { owner, nodeS } = inp;
  if (!owner || !nodeS) return [];
  const len = Math.hypot(inp.x1 - inp.x0, inp.y1 - inp.y0);
  const ux = len > 0 ? (inp.x1 - inp.x0) / len : 1, uy = len > 0 ? (inp.y1 - inp.y0) / len : 0;
  const half = Math.max(pitch, 1e-6) / 2;
  // The stretch of each file index (-1: not shown).
  const stretchOf = new Int32Array(nodeS.length).fill(-1);
  const spans: { lo: number; hi: number }[] = [];
  for (let k = 0; k < nodeS.length; k++) {
    if (shown[k] !== 1) continue;
    if (k === 0 || shown[k - 1] !== 1) spans.push({ lo: Infinity, hi: -Infinity });
    const sp = spans[spans.length - 1]!;
    stretchOf[k] = spans.length - 1;
    if (nodeS[k]! < sp.lo) sp.lo = nodeS[k]!;
    if (nodeS[k]! > sp.hi) sp.hi = nodeS[k]!;
  }
  const points: [number, number][][] = spans.map(() => []);
  for (let i = 0; i < inp.points.length; i++) {
    const st = stretchOf[owner[i]!]!;
    if (st >= 0) points[st]!.push(inp.points[i]!);
  }
  return spans.map((sp, i) => ({
    x0: inp.x0 + ux * (sp.lo - half), y0: inp.y0 + uy * (sp.lo - half),
    x1: inp.x0 + ux * (sp.hi + half), y1: inp.y0 + uy * (sp.hi + half), points: points[i]!,
  }));
}
