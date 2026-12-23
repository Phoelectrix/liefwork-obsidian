// The compound leaf (frond spec §6.1, leaf grammar §4.7): at wide zoom a
// fronded folder's run envelopes merge into ONE leaf around the whole frond,
// so a frond reads as one folder. Built once per plant from the members'
// envelope outlines; crossfaded per frame by compoundDetail.
import { buildEnvelope, type Envelope } from "./envelope.ts";
import { fileTypeOf, type FileType } from "./file-types.ts";
import type { EnvelopeAxis } from "./envelope-bands.ts";
import { frondPath } from "../../src/ingest/frond-id.ts";
import type { Plant, Branch, Block, LiefBlock } from "../../src/types.ts";
import { blockByIdOf } from "./plant-index.ts";
import type { StylingConfig } from "./styling.ts";

/** The frond hull options a styling asks for (one symmetric envelope per
 *  frond, founder 18 November 2026), or undefined for the old outline. */
export function frondHullOf(styling: Pick<StylingConfig, "frond">): { margin: number; base: number } | undefined {
  const f = styling.frond;
  return f.hull ? { margin: f.hullMargin ?? 0.5, base: f.hullBase ?? 0.382 } : undefined;
}

export interface CompoundLeaf {
  /** The real folder's branch. */
  rootBranchId: string;
  /** Every member run: the folder's own loose run and all pseudo-runs. */
  runIds: string[];
  /** The pseudo-branch runs only (they drive the detail fade). */
  frondRunIds: string[];
  /** Every pseudo-branch under the folder (they fade with detail). */
  frondBranchIds: string[];
  /** World spacing of the frond's level-1 pseudo-branches along the folder's
   *  stem (median; a lone one: its length). The crossfade is measured on it,
   *  so a big frond hands over when its pseudo-branches are readable, not
   *  when its liefs are (founder, 14 October 2026: the middle view). */
  gap: number;
  env: Envelope;
  /** The base-to-tip axis the hull was built on (the bands and the spectrum
   *  edge run along it). */
  axis: EnvelopeAxis;
  /** Every member file's type in file order, base to tip: the member runs'
   *  files in the folder's real file order (slot order, depth-first). */
  types: FileType[];
  /** The lone liefs (on run-free pseudo-branches) the hull takes in, by block id, with their points. */
  lone: { id: string; points: [number, number][] }[];
  /** The hull again over other points (a partly shown frond's: its shown files'), on the same axis and with the
   *  same shape; null when they make none. */
  rebuild(points: [number, number][]): Envelope | null;
}

/** 0 = the compound leaf alone (wide); 1 = the pseudo-stems and pseudo-run
 *  envelopes (closer). A smoothstep of the level-1 pseudo-branch gap on
 *  screen over [startPx, endPx]. A start at or past the end is a step at
 *  the end. */
export function compoundDetail(gapPx: number, startPx: number, endPx: number): number {
  if (startPx >= endPx) return gapPx >= endPx ? 1 : 0;
  const t = Math.min(1, Math.max(0, (gapPx - startPx) / (endPx - startPx)));
  return t * t * (3 - 2 * t);
}

export function compoundLeavesFor(
  plant: Plant,
  entries: { runId: string; branchId: string }[],
  envByRun: Map<string, { env: Envelope }>,
  /** Each run's file types in its own file order (RunFileIndex): omitted = no run types. */
  typesByRun?: ReadonlyMap<string, readonly FileType[]>,
  /** One symmetric hull per frond, with this margin in lief sizes (styling.frond.hull). */
  hull?: { margin: number; base?: number },
): CompoundLeaf[] {
  // Linear in the plant: every per-folder list below is bucketed in ONE pass
  // over the branches and ONE over the blocks (plant order kept in each
  // bucket), never re-filtered per fronded folder — a tree with hundreds of
  // fronds spent seconds here on every rebuild (perf, 25 October 2026).
  const branches = plant.branches, blocks = plant.blocks;
  const byId = new Map<string, Branch>();
  for (const b of branches) byId.set(b.id, b);
  const rootIdMemo = new Map<string, string>();
  const rootOf = (b: Branch): Branch => {
    let cur = b;
    while (cur.frond && cur.parentBranchId) cur = byId.get(cur.parentBranchId)!;
    return cur;
  };
  const rootIdOf = (b: Branch): string => {
    let id = rootIdMemo.get(b.id);
    if (id === undefined) { id = rootOf(b).id; rootIdMemo.set(b.id, id); }
    return id;
  };
  type Bucket = {
    runIds: string[]; frondRunIds: string[];
    /** Pseudo-branches under the folder, plant order. */
    frond: Branch[];
    /** Pseudo-branches departing the folder's own stem, plant order. */
    children: Branch[];
    /** Liefs on the folder's pseudo-branches, plant order. */
    liefs: LiefBlock[];
  };
  const groups = new Map<string, Bucket>();
  for (const b of branches) {
    if (!b.frond) continue;
    const rootId = rootIdOf(b);
    let g = groups.get(rootId);
    if (!g) { g = { runIds: [], frondRunIds: [], frond: [], children: [], liefs: [] }; groups.set(rootId, g); }
    g.frond.push(b);
  }
  // Pseudo-branches departing a folder's stem (they are fronds whose parent
  // is the root, so the bucket exists).
  for (const b of branches) {
    if (b.frond && b.parentBranchId && b.parentBranchNodeId) groups.get(b.parentBranchId)?.children.push(b);
  }
  // Every fronded folder gets a compound leaf, runs or not (lone liefs count).
  for (const e of entries) {
    const b = byId.get(e.branchId);
    if (!b) continue;
    const g = groups.get(rootIdOf(b));
    if (!g) continue;
    g.runIds.push(e.runId);
    if (b.frond) g.frondRunIds.push(e.runId);
  }
  const blockById = blockByIdOf(plant);
  // A branch's run block (the last run spacer on it wins, as in a map fill).
  const runOf = new Map<string, string>();
  for (const k of blocks) {
    if (k.kind === "spacer" && k.runSpacerSize !== undefined) runOf.set(k.branchId, k.id);
  }
  for (const k of blocks) {
    if (k.kind !== "lief") continue;
    const b = byId.get(k.branchId);
    if (!b?.frond) continue;
    groups.get(rootIdOf(b))?.liefs.push(k);
  }
  const out: CompoundLeaf[] = [];
  for (const [rootId, g] of groups) {
    const root = byId.get(rootId)!;
    const frondBranchIds = g.frond.map((b) => b.id);
    // Gap: level-1 departures along the folder's stem, median spacing.
    const level1 = g.children.filter((b) => b.frond?.level === 1);
    const arcs = level1.map((b) => blockById.get(b.parentBranchNodeId!)!.arcPosition).sort((a, b) => a - b);
    const gaps = arcs.slice(1).map((a, i) => a - arcs[i]!).sort((a, b) => a - b);
    let gap = gaps.length > 0 ? gaps[gaps.length >> 1]! : 0;
    if (gap === 0 && level1[0]) {
      for (const id of level1[0].blockIds) gap = Math.max(gap, blockById.get(id)!.arcPosition);
    }
    // Lone liefs (on run-free pseudo-branches) join the hull: the runs'
    // outlines don't reach them.
    const lone = g.liefs.filter((k) => !runOf.has(k.branchId));
    // The departure earliest on the folder's stem (the first in plant order
    // on a tie, as a stable sort would give).
    let firstFrond: Block | undefined;
    if (g.children.length > 0) {
      const slot = new Map<string, number>();
      root.blockIds.forEach((id, i) => { if (!slot.has(id)) slot.set(id, i); });
      let best = Infinity;
      for (const b of g.children) {
        const k = blockById.get(b.parentBranchNodeId!)!;
        const i = slot.get(k.id) ?? -1;
        if (firstFrond === undefined || i < best) { firstFrond = k; best = i; }
      }
    }
    const tip = root.blockIds.map((id) => blockById.get(id)!).filter((k) => k.kind === "meristem").at(-1);
    if (!firstFrond || !tip) continue;
    const points: [number, number][] = [];
    for (const id of g.runIds) {
      const o = envByRun.get(id)?.env.outline;
      if (!o) continue;
      for (let i = 0; i + 1 < o.length; i += 2) points.push([o[i]!, o[i + 1]!]);
    }
    const lonePoints = lone.map((k) => {
      const h = k.shortSide;
      const pts: [number, number][] = [[k.position.x - h, k.position.y - h], [k.position.x + h, k.position.y - h],
        [k.position.x - h, k.position.y + h], [k.position.x + h, k.position.y + h]];
      return { id: k.id, points: pts };
    });
    for (const l of lonePoints) points.push(...l.points);
    if (points.length === 0) continue;
    // Axis direction: frond base → folder tip; endpoints stretched to the
    // extreme projections so every member point is inside the outline.
    const ax = tip.position.x - firstFrond.position.x, ay = tip.position.y - firstFrond.position.y;
    const len = Math.hypot(ax, ay);
    if (len === 0) continue;
    const ux = ax / len, uy = ay / len;
    const ox = firstFrond.position.x, oy = firstFrond.position.y;
    const shape = hull ? { symmetric: true, unimodal: true, margin: hull.margin * liefSize(g.liefs), base: hull.base ?? 0.382 } : {};
    const hullOver = (pts: [number, number][]): { env: Envelope; lo: number; hi: number } | null => {
      let lo = Infinity, hi = -Infinity;
      for (const [x, y] of pts) {
        const t = (x - ox) * ux + (y - oy) * uy;
        lo = Math.min(lo, t); hi = Math.max(hi, t);
      }
      if (!(lo <= hi)) return null;
      const e = buildEnvelope({ x0: ox + ux * lo, y0: oy + uy * lo, x1: ox + ux * hi, y1: oy + uy * hi, points: pts }, 64, shape);
      return e ? { env: e, lo, hi } : null;
    };
    const made = hullOver(points);
    if (!made) continue;
    const { env, lo, hi } = made;
    // Member files in the folder's real file order (frond spec §2.5): a node's slots
    // alternate between its own files and its pseudo-branch children, in slot order;
    // a child's id carries its slot index. Own files are a run's (all of them, the
    // endpoints included) or the branch's lone liefs; the walk is depth-first.
    const nodeOf = new Map<string, Branch>();
    for (const b of [root, ...g.frond]) {
      const m = b.blockIds.map((id) => blockById.get(id)!).filter((k) => k.kind === "meristem").at(-1);
      const path = m ? (b === root ? [] : frondPath(m.hierarchyId)) : null;
      if (path) nodeOf.set(path.join("."), b);
    }
    // Each node's child slots, by the node's key (a key's parent is all
    // before its last "."; the top level's is "").
    const kidsOf = new Map<string, Set<number>>();
    for (const key of nodeOf.keys()) {
      if (key === "") continue;
      const dot = key.lastIndexOf(".");
      const parent = dot < 0 ? "" : key.slice(0, dot);
      let kids = kidsOf.get(parent);
      if (!kids) kidsOf.set(parent, kids = new Set());
      kids.add(Number(key.slice(dot + 1)));
    }
    const noKids = new Set<number>();
    const ownTypes = (b: Branch): FileType[] => {
      const runId = runOf.get(b.id);
      const run = runId !== undefined ? typesByRun?.get(runId) : undefined;
      if (run) return [...run];
      return b.blockIds.map((id) => blockById.get(id)!).filter((k): k is LiefBlock => k.kind === "lief").map((k) => fileTypeOf(k.fileName ?? k.name));
    };
    const walkTypes = (path: number[]): FileType[] => {
      const key = path.join(".");
      const b = nodeOf.get(key);
      if (!b) return [];
      const own = ownTypes(b);
      const kids = kidsOf.get(key) ?? noKids;
      const out: FileType[] = [];
      let next = 0;
      for (let i = 0, n = own.length + kids.size; i < n; i++) {
        if (kids.has(i)) out.push(...walkTypes([...path, i]));
        else if (next < own.length) out.push(own[next++]!);
      }
      return out;
    };
    const types = walkTypes([]);
    out.push({
      rootBranchId: rootId, runIds: g.runIds, frondRunIds: g.frondRunIds, frondBranchIds, gap, env,
      axis: { x0: firstFrond.position.x + ux * lo, y0: firstFrond.position.y + uy * lo, x1: firstFrond.position.x + ux * hi, y1: firstFrond.position.y + uy * hi },
      types,
      lone: lonePoints,
      rebuild: (pts) => hullOver(pts)?.env ?? null,
    });
  }
  return out;
}

/** A frond's lief size (the median lief short side; 0 with none). */
function liefSize(liefs: readonly LiefBlock[]): number {
  if (liefs.length === 0) return 0;
  const v = liefs.map((k) => k.shortSide).sort((a, b) => a - b);
  return v[v.length >> 1]!;
}
