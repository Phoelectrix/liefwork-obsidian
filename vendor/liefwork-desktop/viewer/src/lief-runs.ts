// Lief-runs side-car (structure-first, §4.6). A count-only plant reserves a
// folder's interior files as one run block; the canvas fills a run lazily, on a
// settle redraw, when its files are far enough apart on screen to read. Built
// once per plant: the run table (with each run's axis segment). Per redraw:
// `selectRuns` (O(runs)) picks which runs fill under the detail budget;
// `RunFade` eases each run's displayed fill toward that target over `fadeMs`
// (envelope ⇄ files crossfade); `FillCache` hands back each filled run's synthetic
// lief blocks with the label and ray params the full plant would draw for the
// same ids. Imports no layout pass: filling is `fillRun` only, file identity
// the pure `run-file-lookup` (the index builder, which sorts like the structure
// pass, stays in run-files.ts).
import { fillRun, isLiefRun, runIndex, type RunIndex, type RunRange } from "../../src/library/lief-run.ts";
import { fileForFilled, type RunFileIndex } from "../../src/library/run-file-lookup.ts";
import type { Bounds, LiefBlock, Plant, SpacerBlock } from "../../src/types.ts";
import type { Plant as LibraryPlant } from "../../src/library/types.ts";
import { runDecisionKey, type BlockDecision } from "./cascade-pass.ts";
import { LIEF_REACH_ROOMS } from "./lief-fit.ts";
import type { LabelParams, RayParams } from "./skeleton-canvas.ts";
import type { LiefRunsStyling, ProjectionConfig } from "./styling.ts";

/** A run's branch segment over its whole file stretch (first endpoint lief →
 *  last): the run's axis (its envelope is built along it, `envelope.ts`) and
 *  `runWindow`'s clip segment. */
export interface BandGeometry {
  x0: number; y0: number;
  x1: number; y1: number;
}

export interface RunEntry {
  /** The plant's run block. */
  run: SpacerBlock;
  branchId: string;
  /** Owning folder's hierarchy id (the endpoints' `countOf`). */
  folderId: string;
  /** World distance between consecutive files: runSpacerSize + runLiefSize. */
  pitchWorld: number;
  /** World AABB of the run's first and last files (its real endpoint liefs). */
  span: Bounds;
  /** The run's two real endpoint liefs (first and last file of the folder):
   *  they belong to the file layer, so they show only while the run is filled. */
  endpointIds: string[];
  /** The run's axis segment (its envelope is drawn while (partly) unfilled). */
  band: BandGeometry;
  /** A run on a curved stem only (the frond curve): its interior files'
   *  places, x then y per file in ordinal order (fillRun's liefs, wood offset
   *  included). The files bow off `band`, so the span, `runFilePlace` and the
   *  envelope take them from here. Absent on a straight stem. */
  nodes?: Float64Array;
  /** With `nodes`: each interior file's stem tangent (its ray turns with it). */
  nodeTangents?: Float64Array;
}

export interface FilledRun {
  entry: RunEntry;
  /** Ordinals filled, when only a window of an oversized run is built
   *  (`runWindow`); absent → every interior file. */
  window?: RunRange;
  /** Synthetic interior liefs (fillRun's lief half, with file identity). */
  blocks: LiefBlock[];
  /** decisionKey = runDecisionKey(run.id): every file shares the run's decision. */
  labels: LabelParams[];
  rays: RayParams[];
}

export interface RunTable {
  entries: RunEntry[];
  byRunId: Map<string, RunEntry>;
  /** Filled block id → run id, for runs currently in the FillCache. */
  byFilledId: Map<string, string>;
  /** Endpoint lief id → run id. */
  byEndpointId: Map<string, string>;
  /** Owning folder's hierarchy id → run id. */
  byFolderId: Map<string, string>;
  /** Each run's reserved block-id range [base, base + 2·runCount) (base = the
   *  run block's id number), sorted by base: `runIdOfBlock` binary-searches it. */
  idRanges: { base: number; end: number; runId: string }[];
}

/** The plant's lief runs, or null when it has none (a full plant): the
 *  renderer then does no side-car work at all. */
export function buildRunTable(plant: Plant): RunTable | null {
  const runs = plant.blocks.filter((b): b is SpacerBlock => isLiefRun(b as never));
  if (runs.length === 0) return null;
  const endpointsByBranch = new Map<string, LiefBlock[]>();
  for (const b of plant.blocks) {
    if (b.kind !== "lief" || b.countOf === undefined) continue;
    const list = endpointsByBranch.get(b.branchId) ?? [];
    list.push(b);
    endpointsByBranch.set(b.branchId, list);
  }
  const table: RunTable = {
    entries: [], byRunId: new Map(), byFilledId: new Map(), byEndpointId: new Map(), byFolderId: new Map(),
    idRanges: [],
  };
  // Curved stems (the frond curve) only: their runs are filled once here.
  let idx: RunIndex | undefined;
  const curveOf = new Map(plant.branches.map((b) => [b.id, b.curve.type]));
  for (const run of runs) {
    const ends = endpointsByBranch.get(run.branchId) ?? [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const e of ends) {
      minX = Math.min(minX, e.position.x); maxX = Math.max(maxX, e.position.x);
      minY = Math.min(minY, e.position.y); maxY = Math.max(maxY, e.position.y);
    }
    let nodes: Float64Array | undefined, nodeTangents: Float64Array | undefined;
    if ((curveOf.get(run.branchId) ?? "straight") !== "straight") {
      idx ??= runIndex(plant as unknown as LibraryPlant);
      nodes = new Float64Array(2 * run.runCount!);
      nodeTangents = new Float64Array(run.runCount!);
      for (const fb of fillRun(plant as unknown as LibraryPlant, run as never, idx)) {
        if (fb.kind !== "lief") continue;
        nodes[2 * fb.ordinal] = fb.position.x; nodes[2 * fb.ordinal + 1] = fb.position.y;
        nodeTangents![fb.ordinal] = fb.tangent;
        minX = Math.min(minX, fb.position.x); maxX = Math.max(maxX, fb.position.x);
        minY = Math.min(minY, fb.position.y); maxY = Math.max(maxY, fb.position.y);
      }
    }
    let first = ends[0], last = ends[0];
    for (const e of ends) {
      if (e.arcPosition < first!.arcPosition) first = e;
      if (e.arcPosition > last!.arcPosition) last = e;
    }
    const entry: RunEntry = {
      run,
      branchId: run.branchId,
      folderId: ends[0]?.countOf ?? "",
      pitchWorld: run.runSpacerSize! + run.runLiefSize!,
      span: { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } },
      endpointIds: ends.map((e) => e.id),
      band: {
        x0: first?.position.x ?? 0, y0: first?.position.y ?? 0,
        x1: last?.position.x ?? 0, y1: last?.position.y ?? 0,
      },
      ...(nodes && nodeTangents ? { nodes, nodeTangents } : {}),
    };
    table.entries.push(entry);
    table.byRunId.set(run.id, entry);
    for (const e of ends) table.byEndpointId.set(e.id, run.id);
    if (entry.folderId !== "") table.byFolderId.set(entry.folderId, run.id);
    const base = Number(run.id.slice("blk_".length));
    table.idRanges.push({ base, end: base + 2 * run.runCount!, runId: run.id });
  }
  table.idRanges.sort((a, b) => a.base - b.base);
  return table;
}

/** Where file `fileIndex` of a run's folder lies in the world (0 is the first
 *  file, runCount + 1 the last: the two real endpoints; 1 … runCount the
 *  interior files): along the run's axis, evenly spaced (on a curved stem,
 *  an interior file's own place, `nodes`). The run block's own
 *  `position` is NOT a place (it is the origin): this is, built or not. */
export function runFilePlace(entry: RunEntry, fileIndex: number): { x: number; y: number } {
  const nd = entry.nodes;
  // A curved stem's interior file: its own place (the endpoints are the band's).
  if (nd && fileIndex >= 1 && fileIndex <= nd.length / 2) return { x: nd[2 * fileIndex - 2]!, y: nd[2 * fileIndex - 1]! };
  const n = (entry.run.runCount ?? 0) + 1;
  const t = n > 0 ? Math.min(1, Math.max(0, fileIndex / n)) : 0;
  const b = entry.band;
  return { x: b.x0 + (b.x1 - b.x0) * t, y: b.y0 + (b.y1 - b.y0) * t };
}

/** Block id of a run's interior file `ordinal` (fillRun's lief half): ids are
 *  reserved per run, so a file's id is known before the run is ever filled. */
export function filledLiefId(run: SpacerBlock, ordinal: number): string {
  return `blk_${Number(run.id.slice("blk_".length)) + 2 * ordinal + 1}`;
}

/** The run a block belongs to as a file: an endpoint lief, or an interior file
 *  (built or not — its id lies in the run's reserved range [base, base +
 *  2·runCount)). O(log runs): a binary search over `idRanges`. */
export function runIdOfBlock(table: RunTable, blockId: string): string | undefined {
  const hit = table.byEndpointId.get(blockId);
  if (hit !== undefined || !blockId.startsWith("blk_")) return hit;
  const n = Number(blockId.slice("blk_".length));
  if (!Number.isInteger(n)) return undefined;
  const rs = table.idRanges;
  let lo = 0, hi = rs.length - 1, at = -1;
  while (lo <= hi) { // last range with base ≤ n
    const mid = (lo + hi) >> 1;
    if (rs[mid]!.base <= n) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return at >= 0 && n < rs[at]!.end ? rs[at]!.runId : undefined;
}

/** File hierarchy id → its folder and file index, over a whole RunFileIndex. */
export function runFileLocator(runFiles: RunFileIndex): Map<string, { folderId: string; fileIndex: number }> {
  const out = new Map<string, { folderId: string; fileIndex: number }>();
  for (const [folderId, files] of runFiles) files.forEach((f, i) => out.set(f.id, { folderId, fileIndex: i }));
  return out;
}

/** Fill crossfade by on-screen file pitch: smoothstep over
 *  [fillPitchPx, fillPitchPx + fadeBandPx]. */
export function fillAmount(pitchPx: number, cfg: LiefRunsStyling): number {
  const t = Math.min(1, Math.max(0, (pitchPx - cfg.fillPitchPx) / cfg.fadeBandPx));
  return t * t * (3 - 2 * t);
}

interface FadeState { from: number; to: number; start: number }

/**
 * Timed band ⇄ files crossfade. The canvas redraws only on settle, so a run's
 * fill target (from `selectRuns`) is eased in over `fadeMs`: linear in time,
 * then smoothstep. Files draw at the displayed fill `f`, the band at `1 − f²`,
 * so `files + band = 1 + f − f² ≥ 1` — never a frame showing neither. A new
 * target mid-fade starts from the current displayed value (no jump); an
 * untracked run is displayed at 0 (all band).
 */
export class RunFade {
  private readonly runs = new Map<string, FadeState>();
  constructor(private readonly fadeMs: number) {}

  private value(s: FadeState, now: number): number {
    if (this.fadeMs <= 0) return s.to;
    const t = Math.min(1, Math.max(0, (now - s.start) / this.fadeMs));
    return s.from + (s.to - s.from) * t * t * (3 - 2 * t);
  }

  target(runId: string, fill: number, now: number): void {
    const s = this.runs.get(runId);
    if (!s) {
      if (fill > 0) this.runs.set(runId, { from: 0, to: fill, start: now });
      return;
    }
    if (s.to === fill) return; // same target: let the fade run on
    s.from = this.value(s, now);
    s.to = fill;
    s.start = now;
  }

  /** Settle: every run in `fill` eases to its fill, every other tracked run to
   *  0; runs settled at 0 are dropped. A run going to 0 for which `snapOut`
   *  holds (left the view, too small to read, hidden — see `runSnapsOut`) drops
   *  to 0 at once: a fade nobody can see would only cost fade-frame redraws.
   *  O(selected + tracked). */
  retarget(fill: ReadonlyMap<string, number>, now: number, snapOut?: (runId: string) => boolean): void {
    for (const id of this.runs.keys()) {
      if (fill.has(id)) continue;
      if (snapOut?.(id)) this.runs.delete(id);
      else this.target(id, 0, now);
    }
    for (const [id, f] of fill) {
      if (f === 0 && snapOut?.(id)) this.runs.delete(id);
      else this.target(id, f, now);
    }
    for (const [id, s] of this.runs) if (!this.active(s, now)) this.runs.delete(id);
  }

  private active(s: FadeState, now: number): boolean {
    return s.to > 0 || this.value(s, now) > 0;
  }

  /** Whether the run needs its files built: target or displayed fill > 0. */
  isActive(runId: string, now: number): boolean {
    const s = this.runs.get(runId);
    return s !== undefined && this.active(s, now);
  }

  displayed(runId: string, now: number): number {
    const s = this.runs.get(runId);
    return s ? this.value(s, now) : 0;
  }

  /** Tracked runs with a displayed fill > 0 (fading or filled). */
  shown(now: number): Map<string, number> {
    const out = new Map<string, number>();
    for (const [id, s] of this.runs) {
      const v = this.value(s, now);
      if (v > 0) out.set(id, v);
    }
    return out;
  }

  /** Every tracked run id (after `retarget`: exactly the active runs). */
  ids(): IterableIterator<string> {
    return this.runs.keys();
  }

  alpha(runId: string, now: number): { files: number; band: number } {
    const f = this.displayed(runId, now);
    return { files: f, band: 1 - f * f };
  }

  animating(now: number): boolean {
    if (this.fadeMs <= 0) return false;
    for (const s of this.runs.values()) {
      if (s.from !== s.to && now - s.start < this.fadeMs) return true;
    }
    return false;
  }
}

const NONE: ReadonlySet<string> = new Set();

/** What a redraw culls runs against: the canvas's world rect, and each run's
 *  reach in this view (world units; 0: none): how far off the canvas its ray
 *  ends may be with a body still in view. The renderer gives one only at a
 *  deep zoom, for runs whose liefs can span its overscan margin. Absent: none. */
export interface RunView { scale: number; cull: Bounds; reachOf?: (e: RunEntry) => number }

/** How far a body of the run's files can lie from its ray end (world units,
 *  zoom-free: LIEF_REACH_ROOMS × the run's same-side spacing). */
export function runReach(e: RunEntry): number {
  return LIEF_REACH_ROOMS * e.pitchWorld * (e.run.runAlternate ? 2 : 1);
}

/** Whether the run's span, widened by `r`, misses the cull rect. */
function spanOff(e: RunEntry, c: Bounds, r: number): boolean {
  return e.span.max.x + r < c.min.x || e.span.min.x - r > c.max.x || e.span.max.y + r < c.min.y || e.span.min.y - r > c.max.y;
}

/** Whether the run's span is off the view's cull rect but within the run's
 *  reach in the view (asked for only when the span is off). */
function inReachOnly(e: RunEntry, view: RunView): boolean {
  const r = view.reachOf?.(e) ?? 0;
  return r > 0 && !spanOff(e, view.cull, r);
}

/** Whether a run's files are invisible this redraw, so a fade-out would show
 *  nothing: its span left the cull rect (by more than its reach in this view),
 *  its pitch is under the hysteresis
 *  floor (`fillPitchPx − 1`: the files are smaller than the band), or its run
 *  block / an endpoint is hidden (furl). RunFade snaps such a run to 0. */
export function runSnapsOut(
  e: RunEntry,
  view: RunView,
  cfg: LiefRunsStyling,
  hidden: ReadonlySet<string> = NONE,
): boolean {
  if (hidden.size > 0 && (hidden.has(e.run.id) || e.endpointIds.some((x) => hidden.has(x)))) return true;
  if (e.pitchWorld * view.scale < cfg.fillPitchPx - 1) return true;
  return spanOff(e, view.cull, 0) && !inReachOnly(e, view);
}

/** Files of margin either side of an oversized run's in-view window. */
const WINDOW_MARGIN_FILES = 32;
/** Window bounds snap outward to multiples of this, so small pans reuse the
 *  cached window instead of refilling. */
const WINDOW_CHUNK = 64;

/**
 * The interior ordinals [k0, k1) of a run whose files lie in `cull` (plus a
 * margin), from its band segment alone (first endpoint = file index 0, last =
 * runCount + 1, evenly pitched along a straight branch): an O(1) clip, no fill.
 * Only chooses WHICH files to fill; their positions still come from `fillRun`.
 * Empty ({0, 0}) when the segment misses `cull`. `reach` widens `cull` each
 * side (RunView.reachOf: files whose bodies can be in view from off the canvas).
 * Straight-band only, also on a curved stem (the frond curve): unreachable
 * there today, since only runs over `detailBudget` (8,000) files are windowed
 * and a curved stem is a pseudo-branch, whose run holds at most a few dozen.
 */
export function runWindow(e: RunEntry, cull: Bounds, reach = 0): RunRange {
  const n = e.run.runCount ?? 0;
  const { x0, y0, x1, y1 } = e.band;
  const dx = x1 - x0, dy = y1 - y0;
  let t0 = 0, t1 = 1;
  // Liang–Barsky: keep t where p·t ≤ q for each rect edge.
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!(clip(-dx, x0 - (cull.min.x - reach)) && clip(dx, cull.max.x + reach - x0) &&
        clip(-dy, y0 - (cull.min.y - reach)) && clip(dy, cull.max.y + reach - y0))) return { k0: 0, k1: 0 };
  const m = n + 1; // file index i sits at t = i / m; ordinal k is file index k + 1
  const lo = Math.floor(t0 * m) - 1 - WINDOW_MARGIN_FILES;
  const hi = Math.ceil(t1 * m) + WINDOW_MARGIN_FILES;
  const k0 = Math.max(0, Math.floor(lo / WINDOW_CHUNK) * WINDOW_CHUNK);
  const k1 = Math.min(n, Math.ceil(hi / WINDOW_CHUNK) * WINDOW_CHUNK);
  return k1 > k0 ? { k0, k1 } : { k0: 0, k1: 0 };
}

/** The window an unpinned run is filled with: its in-view window when it has
 *  more files than `detailBudget` (it could never fit whole), else undefined
 *  (fill every file). */
export function oversizeWindow(e: RunEntry, cull: Bounds, cfg: LiefRunsStyling, reach = 0): RunRange | undefined {
  return (e.run.runCount ?? 0) > cfg.detailBudget ? runWindow(e, cull, reach) : undefined;
}

/**
 * Which runs fill this redraw, and how much. A run is a candidate when its span
 * meets the cull rect (widened by its reach in this view, if any), its
 * run decision shows and its pitch reaches
 * `fillPitchPx` (`− 1` px if it was filled last redraw). A pinned run (a
 * selected file's) skips the decision and pitch gates but is still culled,
 * and fills fully at any zoom: the selected file and its siblings stay drawn
 * until deselected.
 * Candidates are ranked pinned first, then those whose span meets the cull
 * rect itself (before one kept by its reach), then by run decision `targetPx`
 * (attention), then id, and taken when their files fit what is left of
 * `detailBudget` (a run that doesn't fit is skipped, the next one tried);
 * pinned runs always fit. An unpinned run with more files than the whole
 * budget is filled as its in-view window (`windows`; `runWindow`), and only
 * the window's files count. A candidate at fill 0 (pitch inside the hysteresis
 * margin) stays selected but spends no budget unless `displayed` (RunFade's
 * displayed fills) shows it still fading out. A run whose run block or an
 * endpoint is in `hidden` (furl state) never fills.
 */
export function selectRuns(
  table: RunTable,
  view: RunView,
  decisions: ReadonlyMap<string, BlockDecision>,
  prevFilled: ReadonlySet<string>,
  pinned: ReadonlySet<string>,
  cfg: LiefRunsStyling,
  hidden: ReadonlySet<string> = NONE,
  displayed?: ReadonlyMap<string, number>,
): { fill: Map<string, number>; windows: Map<string, RunRange> } {
  const cands: { e: RunEntry; pinned: boolean; far: boolean; targetPx: number; fill: number }[] = [];
  const c = view.cull;
  for (const e of table.entries) {
    const id = e.run.id;
    if (hidden.size > 0 && (hidden.has(id) || e.endpointIds.some((x) => hidden.has(x)))) continue;
    const far = spanOff(e, c, 0);
    if (far && !inReachOnly(e, view)) continue;
    const isPinned = pinned.has(id);
    const pitchPx = e.pitchWorld * view.scale;
    // The pitch gate before the decision (at a wide view most runs stop
    // here, and their decision is never made): both are pure skips.
    if (!isPinned && pitchPx < (prevFilled.has(id) ? cfg.fillPitchPx - 1 : cfg.fillPitchPx)) continue;
    const d = decisions.get(runDecisionKey(id));
    if (!isPinned && (!d || !d.show)) continue;
    cands.push({ e, pinned: isPinned, far, targetPx: d?.targetPx ?? 0, fill: isPinned ? 1 : fillAmount(pitchPx, cfg) });
  }
  cands.sort((a, b) =>
    a.pinned !== b.pinned ? (a.pinned ? -1 : 1)
      : a.far !== b.far ? (a.far ? 1 : -1)
      : a.targetPx !== b.targetPx ? b.targetPx - a.targetPx
      : a.e.run.id < b.e.run.id ? -1 : a.e.run.id > b.e.run.id ? 1 : 0);
  const fill = new Map<string, number>();
  const windows = new Map<string, RunRange>();
  let total = 0;
  for (const k of cands) {
    const id = k.e.run.id;
    const spends = k.fill > 0 || (displayed?.get(id) ?? 0) > 0;
    let n = k.e.run.runCount ?? 0;
    if (!k.pinned) {
      const w = oversizeWindow(k.e, c, cfg, view.reachOf?.(k.e) ?? 0);
      if (w) {
        if (w.k1 <= w.k0) continue; // segment misses the view
        windows.set(id, w);
        n = w.k1 - w.k0;
      }
    }
    if (spends) {
      if (!k.pinned && total + n > cfg.detailBudget) { windows.delete(id); continue; }
      total += n;
    }
    fill.set(id, k.fill);
  }
  return { fill, windows };
}

/** What `filledRunFactory` needs, built once per plant by the renderer. */
export interface FillDeps {
  plant: Plant;
  /** File identity; absent → filled liefs have empty names and no labels. */
  runFiles: RunFileIndex | undefined;
  /** Task 4's `runLabelBasisByRun`: every file's labelSize. */
  labelBasisByRun: Map<string, number>;
  /** Projection config of filled file `ordinal`; absent → global projection. */
  projectionConfigForFilled: ((run: SpacerBlock, ordinal: number) => ProjectionConfig) | undefined;
  /** One block's label / ray params under a given projection config
   *  (skeleton-canvas `filledParamsFns`). */
  labelFor: (b: LiefBlock, cfg: ProjectionConfig | undefined) => LabelParams | null;
  rayFor: (b: LiefBlock, cfg: ProjectionConfig | undefined) => RayParams | null;
}

/** Fill one run exactly (fillRun) into synthetic liefs with label/ray params;
 *  with `window`, only those ordinals (same blocks as a full fill's). */
export function filledRunFactory(deps: FillDeps): (e: RunEntry, window?: RunRange) => FilledRun {
  let index: RunIndex | null = null;
  return (entry, window) => {
    index ??= runIndex(deps.plant as unknown as LibraryPlant);
    const run = entry.run;
    const labelSize = deps.labelBasisByRun.get(run.id);
    const key = runDecisionKey(run.id);
    const out: FilledRun = { entry, blocks: [], labels: [], rays: [] };
    if (window) out.window = window;
    for (const f of fillRun(deps.plant as unknown as LibraryPlant, run as never, index, window)) {
      if (f.kind !== "lief") continue;
      const file = deps.runFiles ? fileForFilled(deps.runFiles, entry.folderId, f.ordinal) : undefined;
      const b: LiefBlock = {
        id: f.id,
        kind: "lief",
        branchId: run.branchId,
        index: run.index, // the run's slot in its branch; the renderer never reads it
        shortSide: f.shortSide,
        arcPosition: f.arcPosition,
        position: f.position,
        tangent: f.tangent,
        rotation: f.tangent,
        side: f.side!,
        name: file?.name ?? "",
        hierarchyId: file?.id ?? "", // → the label's path (fileFields), for its picture
        countOf: entry.folderId,
        fileIndex: f.ordinal + 1,
      };
      if (labelSize !== undefined) (b as LiefBlock & { labelSize?: number }).labelSize = labelSize;
      if (file?.nonMd !== undefined) b.nonMd = file.nonMd;
      if (file?.size !== undefined) b.size = file.size;
      if (file?.modifiedAt !== undefined) b.modifiedAt = file.modifiedAt;
      if (file?.takenAt !== undefined) b.takenAt = file.takenAt;
      if (file?.summary !== undefined) b.summary = file.summary; // as hydrated endpoints carry it
      if (file?.picture !== undefined) b.picture = file.picture; // the web's picture key (pictureKeyOf)
      if (file?.fileName !== undefined) b.fileName = file.fileName; // the real name under a title
      out.blocks.push(b);
      const cfg = deps.projectionConfigForFilled?.(run, f.ordinal);
      const rp = deps.rayFor(b, cfg);
      if (rp) out.rays.push(rp);
      const lp = deps.labelFor(b, cfg);
      if (lp) out.labels.push({ ...lp, decisionKey: key });
    }
    return out;
  };
}

/**
 * LRU of filled runs, keyed by run id. Owns `table.byFilledId`: a make
 * registers the run's filled ids, an eviction (or `clear`) removes them, so the
 * map always names exactly the cached files.
 */
export class FillCache {
  private readonly runs = new Map<string, FilledRun>();
  private capacity: number;
  constructor(
    private readonly baseCapacity: number,
    private readonly make: (e: RunEntry, window?: RunRange) => FilledRun,
    private readonly table: RunTable,
  ) {
    this.capacity = baseCapacity;
  }

  /** Hold at least `n` runs: a redraw that fills more runs than the base
   *  capacity must not evict runs it is about to draw. */
  reserve(n: number): void {
    this.capacity = Math.max(this.baseCapacity, n);
  }

  /** The cached run, without touching its LRU position. */
  peek(runId: string): FilledRun | undefined {
    return this.runs.get(runId);
  }

  /** The run filled whole, or as `window` (one entry per run: a different
   *  window replaces the cached one). */
  get(e: RunEntry, window?: RunRange): FilledRun {
    const id = e.run.id;
    const hit = this.runs.get(id);
    if (hit) {
      this.runs.delete(id);
      if (hit.window?.k0 === window?.k0 && hit.window?.k1 === window?.k1) {
        this.runs.set(id, hit);
        return hit;
      }
      for (const b of hit.blocks) this.table.byFilledId.delete(b.id);
    }
    const fr = this.make(e, window);
    this.runs.set(id, fr);
    for (const b of fr.blocks) this.table.byFilledId.set(b.id, id);
    while (this.runs.size > Math.max(1, this.capacity)) {
      const [oldId, old] = this.runs.entries().next().value as [string, FilledRun];
      this.runs.delete(oldId);
      for (const b of old.blocks) this.table.byFilledId.delete(b.id);
    }
    return fr;
  }

  clear(): void {
    for (const fr of this.runs.values()) for (const b of fr.blocks) this.table.byFilledId.delete(b.id);
    this.runs.clear();
  }
}
