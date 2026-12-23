/**
 * cascade-pass.ts — Shared cascade-pass infrastructure.
 *
 * Extracted from main.ts so both Studio (main.ts) and the public viewer
 * (public.ts) run the identical render pipeline: branch mount/unmount,
 * attention propagation, per-block target_px.
 *
 * Usage:
 *   const cascade = installCascadePass(deps);
 *   cascade.refreshMaps();         // after every plant change
 *   cascade.setView(tx, ty, scale); // mirror pan-zoom state
 *   cascade.runPass();             // on every settle (and after cursor-light)
 *   cascade.destroy();             // clean up rAF handles on teardown
 */

import type { Plant, Branch, Block, SpacerBlock } from "../../src/types.ts";
import type { RunFileIndex } from "../../src/library/run-file-lookup.ts";
import { authoredFitGeometry, authoredRunId, estimateMeasure, fitOverBoxes, LIEF_REACH_ROOMS, liefRooms, textReachShare, plainFitPx, READING_TEXT_PX, referenceFitPx, runFitBoxes, runFitGeometry, type RunBoxes, type RunFitGeom } from "./lief-fit.ts";
import { pictureCaptionPx, pictureHasCaption, type LabelMeasure } from "./leaf.ts";
import { blockHasPicture, pictureBox, type PictureDims } from "./pictures.ts";
import { fileTypeOf, looksLikeMedia } from "./file-types.ts";
import type { StylingConfig } from "./styling.ts";
import { attention, mountedBranch } from "./sizing/bubble.ts";
import { computeTargetScreenPx, labelSizeBasis, type TargetInput, type SizingConfig } from "./sizing/composition.ts";
import { buildRevealQueue, type BranchStateChange } from "./sizing/reveal-queue.ts";
import { stemWidthWorld } from "./sizing/stem-width.ts";
import { descendantCountsByBranch } from "./subtree-weight.ts";
import { isHidden, setHidden } from "./dom-visibility.ts";
import { blockByIdOf } from "./plant-index.ts";
import { runSteps, type Steps } from "./steps.ts";

// ── Types ────────────────────────────────────────────────────────────────────

// ── Deps injected by the host ────────────────────────────────────────────────

export interface CascadePassDeps {
  /** SVG root — used for viewport rect measurements. */
  svg: SVGSVGElement;
  /** World group — contains all branch/block DOM. */
  world: SVGGElement;
  /** Plant data. Must stay in sync with the host's current plant. */
  plant: () => Plant;
  /** Current styling config. May change between calls (Studio sliders). */
  stylingConfig: () => StylingConfig;
  /** Run-file names (count-only plants), to count a run's wrapped label lines. */
  runFiles?: () => RunFileIndex | undefined;
  /**
   * `liefShortSideInverse = Math.pow(childScale, -phiOrder)`.
   * Used to decouple lief size from the engine's depth scaling.
   * For the default library engine (childScale = INV_PHI, phiOrder = 1)
   * this equals PHI ≈ 1.618. The cascade pass reads this once per `runPass`.
   * Callers that don't have engineConfig available may omit this (defaults to PHI).
   */
  liefShortSideInverse?: () => number;
  /**
   * Getter for the set of currently lit block IDs (hover + scripted activations).
   * The cascade uses it to boost `targetPx` for any lit block.
   * Return an empty set when nothing is lit.
   */
  litBlockIds: () => Set<string>;
  /**
   * True while the initial-lief gate is active. When true and
   * `stylingConfig.initialLiefCull && motionMode === "rest-only"`,
   * all liefs are hidden on the first-paint pass.
   */
  initialLiefsHidden: () => boolean;
  /**
   * Optional: set of branch IDs whose meristems were tagged with the
   * `<=Start Here:` MD prefix (see start-here.ts). subtreeNormFor returns
   * Math.max(computed, 1) for these branches — they get the same size
   * boost as a max-subtree branch, so a small entry-point section reads
   * as visually prominent as the largest bough. No-op for branches not
   * in the set. Branches that already have max subtree depth stay where
   * they are (the max() is what enforces "if not already boosted").
   */
  startHereBranchIds?: () => Set<string>;
  /**
   * Optional (site unfurl only; default-off ⇒ plugin/Studio byte-identical):
   * per-branch TRUE (full-hierarchy) descendant counts, keyed by branch id.
   * A FURLED meristem is a one-lief stub, so its plant-computed descendant
   * count is ~0 and subtree boost never engages — every furled branch reads
   * uniformly tiny. Injecting each branch's real subtree size (the mount knows
   * it from the full hierarchy) sizes a furled stub by its structural
   * importance, and hands off seamlessly to subtree boost when it unfurls.
   * Overlaid with max() so an already-larger computed count is never reduced.
   */
  trueDescendantCounts?: () => Map<string, number> | null;
  /**
   * Optional: getter for the set of block ids currently hidden by the furl
   * render-gate (Task 5 — furl-tree.ts's `hiddenBlockIds`). When a block id
   * is in this set, `computeDecisions` forces `show = false`, so `hitTest`
   * (which skips `!show` blocks) stays consistent with what the canvas
   * actually paints. Omitted or returning an empty set is a no-op
   * (default-off before the unfurling mount wiring lands in Task 6).
   */
  hiddenBlockIds?: () => ReadonlySet<string>;
  /** THE text-width source (the renderer's measure), for the lief fit's
   *  boxes; absent → the character-count estimate. */
  measure?: () => LabelMeasure | undefined;
  /** The picture source's known dims by picture key (undefined: not known
   *  yet; null: no picture), so pictures fit by their real shapes. Absent →
   *  every picture fits as the 4:3 mould. Call `picturesChanged` when dims
   *  arrive. */
  pictureDims?: (key: string) => PictureDims | null | undefined;
}

// ── Public handle ────────────────────────────────────────────────────────────

/** Per-block decision produced by `computeDecisions`. Pure data — no DOM. */
export interface BlockDecision {
  /** Target screen size in CSS pixels. */
  targetPx: number;
  /** Whether the block should be rendered (false = hidden by the furl state). */
  show: boolean;
  /** The branch's subtree norm — the one weight a label uses for its size
   *  cap, priority and lift (start-here included; 0 for a lief). */
  weight: number;
  /** 1 for a lit (hovered) folder, lifting its size cap to the top; else 0.
   *  0 for a lief. */
  attention: number;
  /** A folder's screen order (0 = on the branches filling the screen, about
   *  1 per level below; 0 for a lief): the same order that sizes its name. */
  order?: number;
  /** Zoom-free adaptive scale base: `targetPx / (effectiveShortSide × titleSize)`. */
  kBase: number;
  /** Effective short side used to compute targetPx. */
  effectiveShortSide: number;
  /** A run lief: the most px its picture liefs are drawn at (their frond's
   *  fit less the gap; no floor, no maximum). */
  picPx?: number;
}

/** Size groups of run liefs, on a `computeDecisions` result: every unlit lief
 *  of a group (one frond's runs) has the same decision size, so a frame can
 *  rule on a whole group at once (skeleton-canvas.ts skips the groups whose
 *  liefs are too small to paint). */
export interface LiefGroups {
  /** Changes when the rows (plant, cascade maps) do: groups are per `rows`. */
  readonly rows: unknown;
  /** The blocks lit at the call (a lit lief is magnified: never ruled by group). */
  readonly lit: ReadonlySet<string>;
  /** A decision key's row, to ask its decision by (`ofRow`) with no key lookup
   *  per frame; undefined when the key has none. Good while `rows` is the same. */
  rowOfKey(key: string): unknown;
  /** `get(key)` for the key `row` came from. */
  ofRow(row: unknown): BlockDecision | undefined;
  readonly groupCount: number;
  /** A decision key's group, or −1 (no run fit, a folder, a run row). */
  groupOfKey(key: string): number;
  /** The group's unlit lief size at the call's zoom: `textPx` is the decision's
   *  targetPx, `picPx` its picPx. Null when it can no longer be told. */
  groupSize(g: number): { textPx: number; picPx: number } | null;
  readonly branchCount: number;
  /** A folder key's branch (plant.branches index: the branch whose numbers
   *  size it), or −1 (not a folder row). */
  branchOfKey(key: string): number;
  /** A bound on the unlit folder decisions of a branch at this call: no
   *  folder row of it has a larger targetPx (it is the decision of the row
   *  with the largest basis), and all have this weight. The record is reused.
   *  Null: no folder rows, not mounted, or it can no longer be told. */
  folderBound(branchIdx: number): { targetPx: number; weight: number } | null;
}
export function liefGroupsOf(decisions: Map<string, BlockDecision>): LiefGroups | null {
  return typeof (decisions as Partial<LiefGroups>).groupOfKey === "function" ? (decisions as unknown as LiefGroups) : null;
}

export interface CascadePassHandle {
  /**
   * Rebuild the internal state maps after a plant change.
   * Call this once after every plant rebuild (setPlant).
   */
  refreshMaps(): void;
  /** refreshMaps in steps (a growth film's opening): nothing else may ask the cascade until it is done. */
  refreshMapsSteps(): Steps<void>;

  /** The picture source learned new dims: pictures refit by their shapes. */
  picturesChanged(): void;
  /** The styling's size knobs were changed in place: the sizes kept for the
   *  current zoom are dropped. */
  sizingChanged(): void;

  /**
   * Mirror the current pan-zoom view. Call on every pan/zoom callback so
   * `runPass` uses the latest transform for viewport and attention calculations.
   */
  setView(tx: number, ty: number, scale: number): void;
  /**
   * Execute the cascade pass. Computes branch visibility, attention
   * propagation, per-block target_px.
   */
  runPass(): void;

  /**
   * Pure (no DOM writes) version of the cascade math. Returns per-block
   * decisions (targetPx, show, weight, attention, kBase, effectiveShortSide) for all
   * lief/meristem blocks in mounted branches.
   *
   * Requires `refreshMaps()` to have been called at least once.
   * Uses the supplied `view` + `viewport` so the canvas can pass its own
   * values without touching `svg.getBoundingClientRect()`.
   *
   * The result is pooled: it stays valid through the NEXT call, and the call
   * after that may rewrite it (Map and decision objects) in place. Callers
   * must not mutate it, nor keep it beyond the next call.
   */
  computeDecisions(
    view: { tx: number; ty: number; scale: number },
    viewport: { width: number; height: number },
  ): Map<string, BlockDecision>;

  /**
   * Every folder's title target px and weight (by plant.branches index) as
   * computeDecisions would give them at `scale` over `viewport` with nothing
   * lit, for every branch (mounted or not). Its own buffers: the pooled
   * decisions are untouched. For the whole-coral fit (skeleton-canvas
   * titleFitExtents): a folder's target and weight never fall as the scale
   * rises (basal ∝ zoom; fill rises with zoom, so order falls and the view
   * weight rises), so these at the bounds-only fit scale bound the sizes at
   * any smaller scale. A smaller `viewport` gives larger values (fill = the
   * branch's extent over it).
   */
  folderSizesAt(scale: number, viewport: { width: number; height: number }): { targetPx: Float64Array; weight: Float64Array };

  /**
   * Build a `stemWidthsForBranch` callback using the cascade's current
   * descendant-count data. Call after `refreshMaps()` to get a callback
   * valid for the current plant.
   *
   * @param v2Stem - The `stylingConfig.v2Stem` sub-config.
   * @returns A function (branchId: string) => number (screen pixels).
   */
  makeStemWidthsFn(v2Stem: {
    minWidth: number;
    maxWidth: number;
    subtreeExp: number;
    tipOpacity: number;
  }): (branchId: string) => number;

  /**
   * Cancel all pending rAF callbacks and clear queues.
   * Call on teardown or before a full re-render that replaces the DOM.
   */
  destroy(): void;
}

// ── Factory ──────────────────────────────────────────────────────────────────

/** Golden ratio constant — default liefShortSideInverse when not supplied. */
const PHI = (1 + Math.sqrt(5)) / 2;
type LiefBlockLike = { id: string; shortSide: number; side?: "left" | "right"; tangent: number; name: string; countOf?: string };
/** The standard lief the size cap is measured with: a two-line name. */
const STANDARD_NAME = "Quarterly report draft.pdf";

/** Key of a lief run's decision in `computeDecisions`' result. */
export function runDecisionKey(runId: string): string {
  return `run:${runId}`;
}

/** Per lief run: the `labelSizeBasis` of its branch's counted endpoint lief
 *  (`countOf` set, `fileIndex > 0` — the last endpoint). Interior liefs share
 *  its labelSize, so one decision serves the whole run. */
export function runLabelBasisByRun(plant: Plant): Map<string, number> {
  const endpointBasis = new Map<string, number>();
  for (const b of plant.blocks) {
    if (b.kind === "lief" && b.countOf !== undefined && (b.fileIndex ?? 0) > 0) {
      endpointBasis.set(b.branchId, labelSizeBasis(b));
    }
  }
  const out = new Map<string, number>();
  for (const b of plant.blocks) {
    if (b.kind !== "spacer" || b.role !== "liefRun") continue;
    const basis = endpointBasis.get(b.branchId);
    if (basis !== undefined) out.set(b.id, basis);
  }
  return out;
}

export function installCascadePass(deps: CascadePassDeps): CascadePassHandle {
  const { svg, world } = deps;
  // The window this cascade's SVG lives in (its own rAF), falling back to global.
  const win = svg.ownerDocument.defaultView ?? window;

  // ── Per-plant state (rebuilt by refreshMaps) ──────────────────────────────

  let blockById: ReadonlyMap<string, Block> = new Map();
  let branchById = new Map<string, Branch>();
  let branchIndexById = new Map<string, number>();
  // Bumped by every refreshMaps: a pooled decision buffer from before is rebuilt.
  let mapsEpoch = 0;
  // computeDecisions' per-branch rows (by plant.branches index), in blockIds
  // order: only the blocks that get a decision, with everything about them that
  // is fixed per plant — so a call walks ~a quarter of the blocks and does no
  // id → block lookups (on a 157k-block plant those lookups alone cost more
  // than the sizing math).
  interface DecisionRow {
    /** 0 = a lief run (keyed runDecisionKey), 1 = lief, 2 = meristem. */
    kind: 0 | 1 | 2;
    id: string;
    key: string;
    /** labelSizeBasis (a run: its endpoint's), before the lief short-side inverse. */
    basis: number;
    /** The lief run this row's size comes from (a run row, or a run's
     *  endpoint lief), else null. */
    run: string | null;
    /** Its branch's plant.branches index. */
    branchIdx: number;
    /** A run lief's size group (its frond: one fit, so one size unless lit), else −1. */
    group: number;
    /** This row's decision object in each pooled result (see decisionBufs). */
    d: [BlockDecision | null, BlockDecision | null];
    /** The call that last made each of them (LazyDecisions.callId). */
    at: [number, number];
  }
  let decisionRows: DecisionRow[][] = [];
  let decisionRowsPlant: Plant | null = null;
  // A decision key's row (the last row, where a key repeats: as a Map filled in row order).
  let decisionRowByKey = new Map<string, DecisionRow>();
  // Per branch (by plant.branches index), for computeDecisions' loops over
  // every branch: its parent's index (−1: none, or not in the maps), whether
  // it is a frond pseudo-branch, and its boxes as flat numbers (bounds, then
  // the local box, each minX, maxX, minY, maxY). Built with the rows.
  let branchParentIdx = new Int32Array(0);
  let branchFrond = new Uint8Array(0);
  let branchBox = new Float64Array(0);
  /** Per branch: the largest reach of a file lief on it (world units,
   *  zoom-free: LIEF_REACH_ROOMS × the lief's room), 0 with none; and the
   *  largest in its subtree, over every file lief (`branchReach`) or over the
   *  folders with a picture (`branchPicReach`, made on first use: it reads
   *  every such folder's file names; for the run files it was made with). */
  let branchOwnReach = new Float64Array(0);
  let branchReach = new Float64Array(0);
  let maxBranchReach = 0;
  let branchPicReach: Float64Array | null = null;
  let branchPicReachFiles: unknown;
  // The tree walk: when the branches come parents first with each subtree in
  // one run of indexes, and every branch's bounds lie inside its parent's,
  // `branchSubtreeEnd[i]` is one past branch i's subtree and a branch whose
  // bounds miss the mount region takes its whole subtree with it. Null when
  // the plant is not laid out so (then every branch is tested, as before).
  let branchSubtreeEnd: Int32Array | null = null;
  // The largest basis among each branch's folder rows (−1: it has none).
  let branchFolderBasis = new Float64Array(0);
  // A run of each size group (see DecisionRow.group), to ask its fit by.
  let decisionGroupRun: string[] = [];
  let runLabelBasis = new Map<string, number>();
  // The lief fit (lief-fit.ts): each run's geometry (per plant) and boxes
  // (per run, measured on first use; dropped when the look or measure changes).
  let runFit = new Map<string, RunFitGeom>();
  let runOfLief = new Map<string, string>();
  let folderOfRun = new Map<string, string>();
  let endpointNamesOfRun = new Map<string, { name: string; fileName?: string; picture?: string }[]>();
  // One size per frond (founder, 3 November 2026): a folder's runs (its own
  // and its frond pseudo-branches') share the smallest fit any of them needs,
  // so liefs of one frond are one size whatever their branch's angle.
  let frondOfRun = new Map<string, string>();
  let runsOfFrond = new Map<string, string[]>();
  const runBoxes = new Map<string, RunBoxes>();
  let boxesKey: unknown[] = [];
  const boxesFor = (runId: string, v2: StylingConfig, measure: LabelMeasure): RunBoxes => {
    const rf = deps.runFiles?.();
    const k = boxesKey;
    if (k[0] !== v2.leaf || k[1] !== v2.look || k[2] !== v2.projection || k[3] !== v2.pictures || k[4] !== measure || k[5] !== rf) {
      runBoxes.clear();
      boxesKey = [v2.leaf, v2.look, v2.projection, v2.pictures, measure, rf];
    }
    let b = runBoxes.get(runId);
    if (!b) {
      const files = filesOfRun(runId);
      b = runFitBoxes(files, v2, measure);
      runBoxes.set(runId, b);
    }
    return b;
  };
  const filesOfRun = (runId: string): readonly { name: string; fileName?: string; picture?: string }[] => {
    const folder = folderOfRun.get(runId);
    return (folder !== undefined ? deps.runFiles?.()?.get(folder) : undefined)
      ?? endpointNamesOfRun.get(runId) ?? [];
  };
  /** A run's box from character counts alone (no measuring): good enough
   *  while its liefs are dots, which is every run of a wide view. */
  const roughOf = new Map<string, { titleSize: number; w: number; h: number }>();
  const roughBox = (runId: string, v2: StylingConfig): { w: number; h: number } => {
    const titleSize = v2.projection.titleSize;
    let r = roughOf.get(runId);
    if (!r || r.titleSize !== titleSize) {
      const maxChars = Math.max(6, Math.floor((PHI * 1.5) / (titleSize * 0.55)));
      let len = 0, lines = 1, text = false;
      for (const f of filesOfRun(runId)) {
        const n = f.name?.length ?? 0;
        len = Math.max(len, Math.min(n, maxChars));
        lines = Math.max(lines, Math.ceil(n / maxChars));
        // A picture key makes a picture lief whatever the file's type.
        if (!text && f.picture === undefined && !looksLikeMedia(f.fileName ?? f.name ?? "")) text = true;
      }
      const em = v2.pictures.em;
      r = text ? { titleSize, w: len * 0.6 + 4, h: lines * 1.2 + 0.8 } : { titleSize, w: em, h: em };
      roughOf.set(runId, r);
    }
    return r;
  };
  /** One run's own fit at `zoom`: its text px and its pictures' fit. While
   *  its liefs are dots (the rough box puts them under a quarter of the text
   *  floor) the rough box sizes them and nothing is measured. */
  // The size cap by weight (founder, 3 November 2026): no run's liefs grow
  // past what a STANDARD lief (a two-line name, STANDARD_NAME) would fit on a
  // branch of the same pitch at the reference angle (liefRuns.referenceAngleDeg).
  // Steeper branches all stop at it, so equal-weight branches read alike; a
  // flatter branch, or longer names, go below it only as overlap demands.
  let standard: { leaf: unknown; look: unknown; projection: unknown; pictures: unknown; measure: unknown; boxes: RunBoxes } | null = null;
  const standardBoxes = (v2: StylingConfig, measure: LabelMeasure): RunBoxes => {
    const st = standard;
    if (st && st.leaf === v2.leaf && st.look === v2.look && st.projection === v2.projection && st.pictures === v2.pictures && st.measure === measure) return st.boxes;
    standard = { leaf: v2.leaf, look: v2.look, projection: v2.projection, pictures: v2.pictures, measure, boxes: runFitBoxes([{ name: STANDARD_NAME }], v2, measure) };
    return standard.boxes;
  };
  // The cap's reference geometry, rebuilt only when the angle changes (no
  // per-run allocation: this runs for every run on every zoom frame).
  const capRef: RunFitGeom = { sidePitch: 0, tx: [0], ty: [0] };
  let capAngle = NaN;
  const capOut = { text: 0 };
  const capOf = (g: RunFitGeom, zoom: number, v2: StylingConfig, measure: LabelMeasure): { text: number } => {
    if (v2.liefRuns.referenceAngleDeg !== capAngle) {
      capAngle = v2.liefRuns.referenceAngleDeg;
      const a = (capAngle * Math.PI) / 180;
      capRef.tx[0] = Math.abs(Math.cos(a));
      capRef.ty[0] = Math.abs(Math.sin(a));
    }
    capRef.sidePitch = g.refPitch ?? g.sidePitch;
    capOut.text = fitOverBoxes(capRef, standardBoxes(v2, measure).text, zoom, v2.liefRuns.marginPx);
    return capOut;
  };
  // Pictures fill the spacing (founder, 16 November 2026): a run's pictures
  // take the largest size that keeps them `pictures.gapPx` apart, by their
  // own box (never a text neighbour's, never the text liefs' cap), at every
  // zoom. Their box per label px is the largest of the run's landscape shapes
  // (unknown ones are the 4:3 mould, video 16:9), so landscapes sit the gap
  // apart; portraits fit in the mould and don't widen it (founder, "landscape
  // images always with 0–1 px margin"). A run of portraits only fits by them.
  const picBoxes = new Map<string, { ps: unknown; w: number; h: number }>();
  /** The mould (4:3) per label px, per pictures styling: no allocation per run. */
  let mould = { ps: null as unknown, w: 0, h: 0 };
  const mouldOf = (ps: StylingConfig["pictures"]): { w: number; h: number } => {
    if (mould.ps !== ps) { const m = pictureBox(undefined, false, 1, ps, false)!; mould = { ps, w: m.w, h: m.h }; }
    return mould;
  };
  const picBoxOf = (runId: string, v2: StylingConfig): { w: number; h: number } => {
    const ps = v2.pictures;
    let b = picBoxes.get(runId);
    if (b && b.ps === ps) return b;
    let w = 0, h = 0, pw = 0, ph = 0;
    for (const f of filesOfRun(runId)) {
      if (!blockHasPicture(f)) continue;
      const key = f.picture ?? (f as { id?: string }).id;
      const d = key !== undefined ? deps.pictureDims?.(key) : undefined;
      const box = pictureBox(d, fileTypeOf(f.fileName ?? f.name ?? "") === "video", 1, ps, false);
      if (!box) continue; // known to have no picture: a text lief
      if (box.h > box.w) { if (box.w > pw) pw = box.w; if (box.h > ph) ph = box.h; continue; }
      if (box.w > w) w = box.w;
      if (box.h > h) h = box.h;
    }
    if (!(w > 0 && h > 0)) { w = pw; h = ph; }
    if (!(w > 0 && h > 0)) { const m = mouldOf(ps); w = m.w; h = m.h; }
    b = { ps, w, h };
    picBoxes.set(runId, b);
    return b;
  };
  /** The geometry pictures fit on: the run's own, or for a run with no
   *  same-side neighbour (one or two files) its branch slot (refPitch), as
   *  the text cap measures it; none → 0 (the text liefs' size sizes them). */
  const lonePic: RunFitGeom = { sidePitch: 0, tx: [], ty: [] };
  const picFitPx = (g: RunFitGeom, w: number, h: number, zoom: number, gap: number): number => {
    if (Number.isFinite(g.sidePitch)) return plainFitPx(g, w, h, zoom, gap);
    if (g.refPitch === undefined || !Number.isFinite(g.refPitch)) return 0;
    lonePic.sidePitch = g.refPitch; lonePic.tx = g.tx; lonePic.ty = g.ty;
    return plainFitPx(lonePic, w, h, zoom, gap);
  };
  const ownOut = { textPx: 0, picFit: 0 };
  const ownFit = (runId: string, g: RunFitGeom, zoom: number, v2: StylingConfig, measure: LabelMeasure): { textPx: number; picFit: number } => {
    const m = v2.liefRuns.marginPx;
    const capText = capOf(g, zoom, v2, measure).text;
    const gap = v2.pictures.gapPx;
    // When the look draws a picture's name in a band under it (the lens's
    // look; on the website's pages every pictured lief at rest), the band's
    // height per px joins the box, at two lines, the most it wraps to (a
    // bound: no name measured here). Otherwise nothing is added.
    const cap = pictureHasCaption(v2.look) ? pictureCaptionPx(2, 1) : 0;
    const rb = roughBox(runId, v2);
    // Dots (under a quarter of the text floor, after the cap): the rough box
    // sizes them and nothing is measured. The cap counts: a run with
    // unlimited room (a lone file, or two on opposite sides) is still held to
    // the standard lief's size, which is tiny at a wide view. Its pictures
    // fit as the mould (their shapes are not read: the floor rules them).
    if (Math.min(plainFitPx(g, rb.w, rb.h, zoom, 0), capText) < 0.25 * v2.leaf.textFloorPx) {
      ownOut.textPx = Math.min(plainFitPx(g, rb.w, rb.h, zoom, m), capText);
      const m4 = mouldOf(v2.pictures);
      ownOut.picFit = picFitPx(g, m4.w, m4.h + cap, zoom, gap);
      return ownOut;
    }
    const pb = picBoxOf(runId, v2);
    ownOut.picFit = picFitPx(g, pb.w, pb.h + cap, zoom, gap);
    const bx = boxesFor(runId, v2, measure);
    ownOut.textPx = Math.min(fitOverBoxes(g, bx.text, zoom, m), capText);
    return ownOut;
  };
  /** The reference fit's geometry: one run's spacing (set per run) at the
   *  reference direction (one sample: the direction is the same along the
   *  run), rebuilt only when the direction changes, as capRef is. */
  const refGeom: RunFitGeom = { sidePitch: 0, tx: [0], ty: [0], refPitch: undefined };
  let refDeg = NaN;
  const refGeomAt = (deg: number): void => {
    if (deg === refDeg) return;
    refDeg = deg;
    const a = (deg * Math.PI) / 180;
    refGeom.tx[0] = Math.abs(Math.cos(a));
    refGeom.ty[0] = Math.abs(Math.sin(a));
  };
  /** A run's sizes at `zoom`: its frond's text px (the least of its runs'
   *  fits) and picture px (the least of its runs' picture fits: no maximum,
   *  no minimum, so they scale with the coral). One record per frond, reused
   *  within a call. */
  interface RunFitNow { zoom: number; v2: StylingConfig | null; textPx: number; picPx: number }
  const fitNow = new Map<string, RunFitNow>();
  const fitOfRun = (runId: string, zoom: number, v2: StylingConfig, measure: LabelMeasure): RunFitNow | null => {
    if (!runFit.has(runId)) return null;
    const frond = frondOfRun.get(runId) ?? runId;
    let rec = fitNow.get(frond);
    if (!rec) { rec = { zoom: NaN, v2: null, textPx: 0, picPx: 0 }; fitNow.set(frond, rec); }
    if (rec.zoom === zoom && rec.v2 === v2) return rec;
    let textPx = Infinity, picFit = Infinity;
    // The reference fit (liefRuns.referenceFit, lief-fit referenceFitPx): each run's
    // fit again with its branch at the reference direction (its own spacing,
    // boxes, cap and margin), handed over per run, max(own, min(reference,
    // the reading size)); the frond takes the least of those, as it takes
    // the least own fit with the switch off. Per run, so a steep run whose
    // own liefs fit does not hold a flat run back by its hypothetical
    // reference size. (An angle that is not a number, from a hand-edited
    // preset, means off.)
    const byRef = v2.liefRuns.referenceFit === true && Number.isFinite(v2.liefRuns.referenceFitDeg);
    if (byRef) refGeomAt(v2.liefRuns.referenceFitDeg);
    for (const r of runsOfFrond.get(frond) ?? [runId]) {
      const g = runFit.get(r);
      if (!g) continue;
      const f = ownFit(r, g, zoom, v2, measure);
      let runText = f.textPx, runPic = f.picFit;
      if (byRef) {
        // ownFit's result is one shared object: its values are read above.
        refGeom.sidePitch = g.sidePitch;
        refGeom.refPitch = g.refPitch;
        const fr = ownFit(r, refGeom, zoom, v2, measure);
        runText = referenceFitPx(runText, fr.textPx, READING_TEXT_PX);
        runPic = referenceFitPx(runPic, fr.picFit, READING_TEXT_PX);
      }
      textPx = Math.min(textPx, runText);
      picFit = Math.min(picFit, runPic);
    }
    rec.zoom = zoom; rec.v2 = v2;
    const fitScale = v2.liefRuns.fitScale;
    rec.textPx = fitScale > 0 ? textPx * fitScale : textPx;
    // Pictures: their room less the gap, at every zoom, never held up by a
    // floor (one in screen px grew them over the coral zoomed out: founder,
    // 16 November 2026). No room to measure (a lone file with no slot): the
    // mould at the text liefs' size.
    rec.picPx = picFit > 0 && Number.isFinite(picFit) ? picFit : textPx;
    return rec;
  };
  const branchDescendantCount = new Map<string, number>();
  const subtreeNormByBranch = new Map<string, number>();
  let maxDescendantCount = 0;
  let logCountByIdx = new Float64Array(0);
  let logMaxDescendantCount = 0;

  // ── View state (updated by setView) ──────────────────────────────────────

  let currentTx = 0;
  let currentTy = 0;
  let currentZoom = 1;

  // ── rAF queues ────────────────────────────────────────────────────────────

  let revealQueue: BranchStateChange[] = [];
  let revealRafId: number | null = null;

  // ── refreshMaps ───────────────────────────────────────────────────────────

  function refreshMaps(): void {
    runSteps(refreshMapsSteps());
  }

  function* refreshMapsSteps(): Steps<void> {
    const plant = deps.plant();
    blockById = blockByIdOf(plant);
    branchById = new Map(plant.branches.map((b) => [b.id, b]));
    branchIndexById = new Map(plant.branches.map((b, i) => [b.id, i]));
    mapsEpoch++;
    runLabelBasis = runLabelBasisByRun(plant);
    yield;
    {
      runFit = runFitGeometry(plant);
      runOfLief = new Map();
      folderOfRun = new Map();
      endpointNamesOfRun = new Map();
      runBoxes.clear();
      fitNow.clear();
      roughOf.clear();
      const runOfBranch = new Map<string, string>();
      for (const b of plant.blocks) if (b.kind === "spacer" && b.role === "liefRun") runOfBranch.set(b.branchId, b.id);
      // A folder of one or two files has no run (runs start at three files):
      // it gets a stand-in, so its liefs take the same rule (fit, frond, cap)
      // instead of the old attention sizing. Its spacing is its branch's own:
      // the file's slot (spacer + lief), × 2 as a run that alternates sides.
      const counted = new Map<string, LiefBlockLike[]>();
      for (const b of plant.blocks) {
        if (b.kind !== "lief" || b.countOf === undefined || runOfBranch.has(b.branchId)) continue;
        const list = counted.get(b.branchId) ?? [];
        list.push(b as LiefBlockLike);
        counted.set(b.branchId, list);
      }
      for (const [branchId, liefs] of counted) {
        const br = branchById.get(branchId);
        if (!br) continue;
        let slot = 0;
        for (const l of liefs) {
          const i = br.blockIds.indexOf(l.id);
          const prev = i > 0 ? blockById.get(br.blockIds[i - 1]!) : undefined;
          slot = Math.max(slot, l.shortSide + (prev?.kind === "spacer" ? prev.shortSide : 0));
        }
        if (!(slot > 0)) continue;
        const sameSide = liefs.length > 1 && liefs.every((l) => l.side === liefs[0]!.side);
        const id = `solo:${branchId}`;
        runFit.set(id, {
          sidePitch: sameSide ? slot : Infinity,
          tx: liefs.map((l) => Math.abs(Math.cos(l.tangent))), ty: liefs.map((l) => Math.abs(Math.sin(l.tangent))),
          refPitch: 2 * slot,
        });
        runOfBranch.set(branchId, id);
      }
      for (const b of plant.blocks) {
        if (b.kind !== "lief" || b.countOf === undefined) continue;
        const r = runOfBranch.get(b.branchId);
        if (r === undefined) continue;
        runOfLief.set(b.id, r);
        folderOfRun.set(r, b.countOf);
        const names = endpointNamesOfRun.get(r) ?? [];
        names.push({ name: b.name, ...(b.fileName !== undefined ? { fileName: b.fileName } : {}), ...(b.picture !== undefined ? { picture: b.picture } : {}) });
        endpointNamesOfRun.set(r, names);
      }
      // Authored liefs (real nodes, no countOf: the website's pages) take the
      // same rule through a stand-in per branch (handoff item 16, 20 November
      // 2026), so nothing but folders is left to the attention sizing.
      const frondRuns: [string, string][] = [...runOfBranch];
      for (const [branchId, a] of authoredFitGeometry(plant)) {
        const id = authoredRunId(branchId);
        runFit.set(id, a.geom);
        const names: { name: string; fileName?: string; picture?: string }[] = [];
        for (const liefId of a.liefIds) {
          const b = blockById.get(liefId);
          if (b?.kind !== "lief") continue;
          runOfLief.set(liefId, id);
          names.push({ name: b.name, ...(b.fileName !== undefined ? { fileName: b.fileName } : {}), ...(b.picture !== undefined ? { picture: b.picture } : {}) });
        }
        endpointNamesOfRun.set(id, names);
        frondRuns.push([branchId, id]);
      }
      // A run's frond: its branch, climbed through frond pseudo-branches to
      // the folder's own branch.
      const brById = new Map(plant.branches.map((br) => [br.id, br]));
      frondOfRun = new Map();
      runsOfFrond = new Map();
      for (const [branchId, r] of frondRuns) {
        let br = brById.get(branchId);
        while (br?.frond && br.parentBranchId !== null) br = brById.get(br.parentBranchId);
        const key = br?.id ?? branchId;
        frondOfRun.set(r, key);
        const list = runsOfFrond.get(key) ?? [];
        list.push(r);
        runsOfFrond.set(key, list);
      }
    }
    yield;
    buildDecisionRows(plant);
    yield;

    // Refresh start-here boost set from the current plant. The host (public.ts)
    // populates this via deps.startHereBranchIds() — typically from
    // extractStartHereBranches(plant) at hydration time.
    startHereSet = deps.startHereBranchIds?.() ?? new Set();

    branchDescendantCount.clear();
    subtreeNormByBranch.clear();
    // Same definition as subtree-weight.ts (runs count as their files, §4.6).
    for (const [id, n] of descendantCountsByBranch(plant)) branchDescendantCount.set(id, n);
    // Site unfurl (default-off): overlay TRUE full-hierarchy subtree sizes so a
    // furled stub is sized by its real subtree, not its 1-lief count. max() so a
    // larger already-computed count (e.g. an unfurled branch) is never reduced.
    const trueCounts = deps.trueDescendantCounts?.();
    if (trueCounts) {
      for (const [branchId, count] of trueCounts) {
        const cur = branchDescendantCount.get(branchId) ?? 0;
        if (count > cur) branchDescendantCount.set(branchId, count);
      }
    }
    maxDescendantCount = 0;
    for (const v of branchDescendantCount.values()) {
      if (v > maxDescendantCount) maxDescendantCount = v;
    }
    logMaxDescendantCount = Math.log10(maxDescendantCount + 1);
    // Log counts by plant.branches index, for the view weight (a start-here
    // branch counts as its largest sibling, as in subtreeNormFor).
    logCountByIdx = new Float64Array(plant.branches.length);
    for (let i = 0; i < plant.branches.length; i++) {
      const br = plant.branches[i]!;
      logCountByIdx[i] = logMaxDescendantCount > 0 ? subtreeNormFor(br) * logMaxDescendantCount : 0;
    }

  }

  /** Each branch's value raised to the largest in its subtree, in place
   *  (parents come first in plant order). */
  const subtreeMax = (a: Float64Array): void => {
    for (let i = a.length - 1; i > 0; i--) {
      const pi = branchParentIdx[i]!;
      if (pi >= 0 && pi < i && a[i]! > a[pi]!) a[pi] = a[i]!;
    }
  };
  /** `branchPicReach`, made when first asked for. */
  const picReach = (plant: Plant): Float64Array => {
    const rf = deps.runFiles?.();
    if (branchPicReach !== null && branchPicReachFiles === rf) return branchPicReach;
    const out = new Float64Array(branchOwnReach.length);
    const media = new Map<string, boolean>();
    for (const b of plant.blocks) {
      if (b.kind !== "lief") continue;
      const run = runOfLief.get(b.id);
      const i = branchIndexById.get(b.branchId);
      if (run === undefined || i === undefined || out[i]! > 0) continue;
      let m = media.get(run);
      if (m === undefined) { m = filesOfRun(run).some(blockHasPicture); media.set(run, m); }
      if (m) out[i] = branchOwnReach[i]!;
    }
    subtreeMax(out);
    branchPicReachFiles = rf;
    return (branchPicReach = out);
  };

  function buildDecisionRows(plant: Plant): void {
    decisionRowsPlant = plant;
    const byKey = new Map<string, DecisionRow>();
    decisionRowByKey = byKey;
    const nbr = plant.branches.length;
    branchParentIdx = new Int32Array(nbr);
    branchFrond = new Uint8Array(nbr);
    branchBox = new Float64Array(nbr * 8);
    branchFolderBasis = new Float64Array(nbr).fill(-1);
    for (let i = 0; i < nbr; i++) {
      const br = plant.branches[i]!;
      branchParentIdx[i] = br.parentBranchId === null ? -1 : (branchIndexById.get(br.parentBranchId) ?? -1);
      branchFrond[i] = br.frond ? 1 : 0;
      const b = br.bounds, l = br.localBounds ?? b, o = i * 8;
      branchBox[o] = b.min.x; branchBox[o + 1] = b.max.x; branchBox[o + 2] = b.min.y; branchBox[o + 3] = b.max.y;
      branchBox[o + 4] = l.min.x; branchBox[o + 5] = l.max.x; branchBox[o + 6] = l.min.y; branchBox[o + 7] = l.max.y;
    }
    {
      const last = new Int32Array(nbr);
      const size = new Int32Array(nbr).fill(1);
      let ok = true;
      for (let i = 0; i < nbr; i++) last[i] = i;
      for (let i = nbr - 1; i >= 0 && ok; i--) {
        const pi = branchParentIdx[i]!;
        if (pi < 0) { if (plant.branches[i]!.parentBranchId !== null) ok = false; continue; }
        if (pi >= i) { ok = false; break; }
        size[pi]! += size[i]!;
        if (last[i]! > last[pi]!) last[pi] = last[i]!;
        const o = i * 8, q = pi * 8;
        if (!(branchBox[o]! >= branchBox[q]! && branchBox[o + 1]! <= branchBox[q + 1]! &&
              branchBox[o + 2]! >= branchBox[q + 2]! && branchBox[o + 3]! <= branchBox[q + 3]!)) ok = false;
      }
      for (let i = 0; i < nbr && ok; i++) if (last[i]! - i + 1 !== size[i]!) ok = false;
      if (ok) for (let i = 0; i < nbr; i++) last[i] = i + size[i]!;
      branchSubtreeEnd = ok ? last : null;
    }
    {
      branchOwnReach = new Float64Array(nbr);
      branchPicReach = null;
      maxBranchReach = 0;
      const rooms = liefRooms(plant);
      if (rooms.size > 0) for (const b of plant.blocks) {
        const room = b.kind === "lief" ? rooms.get(b.id) : undefined;
        const i = branchIndexById.get(b.branchId);
        if (room === undefined || i === undefined || !Number.isFinite(room)) continue;
        const r = LIEF_REACH_ROOMS * room;
        if (r > branchOwnReach[i]!) branchOwnReach[i] = r;
        if (r > maxBranchReach) maxBranchReach = r;
      }
      branchReach = new Float64Array(branchOwnReach);
      subtreeMax(branchReach);
    }
    const groupRun: string[] = [];
    decisionGroupRun = groupRun;
    const groupOfFrond = new Map<string, number>();
    const groupOf = (run: string | null): number => {
      if (run === null || !runFit.has(run)) return -1;
      const frond = frondOfRun.get(run) ?? run;
      let g = groupOfFrond.get(frond);
      if (g === undefined) { g = groupRun.length; groupRun.push(run); groupOfFrond.set(frond, g); }
      return g;
    };
    decisionRows = plant.branches.map((branch, branchIdx) => {
      const rows: DecisionRow[] = [];
      for (const blockId of branch.blockIds) {
        const block = blockById.get(blockId);
        if (!block) continue;
        if (block.kind === "spacer" && block.role === "liefRun") {
          const basis = runLabelBasis.get(block.id);
          if (basis !== undefined) rows.push({ kind: 0, id: block.id, key: runDecisionKey(block.id), basis, run: runFit.has(block.id) ? block.id : null, branchIdx, group: -1, d: [null, null], at: [0, 0] });
        } else if (block.kind === "lief" || block.kind === "meristem") {
          const run = block.kind === "lief" ? (runOfLief.get(block.id) ?? null) : null;
          rows.push({ kind: block.kind === "lief" ? 1 : 2, id: block.id, key: block.id, basis: labelSizeBasis(block), run, branchIdx, group: groupOf(run), d: [null, null], at: [0, 0] });
        }
      }
      let top = -1;
      for (const row of rows) {
        byKey.set(row.key, row);
        if (row.kind === 2 && row.basis > top) top = row.basis;
      }
      branchFolderBasis[branchIdx] = top;
      return rows;
    });
  }

  // ── subtreeNormFor ────────────────────────────────────────────────────────

  function subtreeNormFor(branch: Branch): number {
    if (logMaxDescendantCount <= 0) return 0;
    const cached = subtreeNormByBranch.get(branch.id);
    if (cached !== undefined) return cached;
    const desc = branchDescendantCount.get(branch.id) ?? 0;
    let v = Math.log10(desc + 1) / logMaxDescendantCount;
    // start-here boost: lift to the largest SIBLING's subtreeNorm — peer
    // equality, not root equality. Math.max keeps already-large branches
    // unaffected ("if not already boosted"). Sibling-based means an entry-
    // point bough matches its peer boughs, not the whole-plant root.
    if (isStartHere(branch.id)) {
      const siblingMax = maxSiblingNormFor(branch);
      if (v < siblingMax) v = siblingMax;
    }
    subtreeNormByBranch.set(branch.id, v);
    return v;
  }

  /** Largest raw subtreeNorm among sibling branches (same parentBranchId),
   *  excluding self. Walks plant.branches once per call — start-here is
   *  rare so this cost is negligible. */
  function maxSiblingNormFor(branch: Branch): number {
    const plant = deps.plant();
    const parent = branch.parentBranchId;
    let best = 0;
    for (const b of plant.branches) {
      if (b.id === branch.id) continue;
      if (b.parentBranchId !== parent) continue;
      const d = branchDescendantCount.get(b.id) ?? 0;
      const sn = Math.log10(d + 1) / logMaxDescendantCount;
      if (sn > best) best = sn;
    }
    return best;
  }

  // Indirection so subtreeNormFor doesn't re-call deps every block. Refreshed
  // on each refreshMaps so the set tracks the current plant.
  let startHereSet: Set<string> = new Set();
  const isStartHere = (branchId: string): boolean => startHereSet.has(branchId);

  // ── Reveal-queue ──────────────────────────────────────────────────────────

  function scheduleRevealQueue(changes: BranchStateChange[]): void {
    revealQueue = buildRevealQueue(changes);
    if (revealRafId !== null) {
      win.cancelAnimationFrame(revealRafId);
      revealRafId = null;
    }
    runRevealQueue();
  }

  function runRevealQueue(): void {
    const batchSize = deps.stylingConfig().staggerBatchSize;
    const batch = revealQueue.splice(0, batchSize);
    for (const change of batch) {
      const g = world.querySelector<SVGGElement>(
        `g.branch[data-branch-id="${change.id}"]`,
      );
      if (!g) continue;
      setHidden(g, change.action !== "mount");
    }
    if (revealQueue.length > 0) {
      revealRafId = win.requestAnimationFrame(() => {
        revealRafId = null;
        runRevealQueue();
      });
    }
  }

  // ── runPass ───────────────────────────────────────────────────────────────

  function runPass(): void {
    const plant = deps.plant();
    const v2 = deps.stylingConfig();
    const initialLiefsHidden = deps.initialLiefsHidden();

    // Perf instrumentation — gated behind window.__LIEF_PERF so it's available
    // for tuning but silent by default (same flag/pattern as skeleton-canvas.ts).
    const log = (window as unknown as { __LIEF_PERF?: boolean }).__LIEF_PERF === true;
    const t0 = log ? performance.now() : 0;

    const panRect = svg.getBoundingClientRect();
    const viewport = { width: panRect.width, height: panRect.height };
    const view = { tx: currentTx, ty: currentTy, scale: currentZoom };

    // Build mounted set + per-branch attention.
    const mountedSet = new Set<string>();
    const attentionByBranch = new Map<string, number>();
    for (const branch of plant.branches) {
      if (mountedBranch(branch.bounds, view, viewport, v2.bubbleWidth)) {
        mountedSet.add(branch.id);
        // attention wants the LOCAL label box (viewport-fill of THIS branch's
        // own extent), not the subtree AABB. Fall back to bounds for bundles
        // predating localBounds.
        attentionByBranch.set(
          branch.id,
          attention(branch.localBounds ?? branch.bounds, view, viewport),
        );
      }
    }

    // Propagate attention from ancestors (depth-ascending order — plant.branches
    // is already preorder DFS so parents are visited before children).
    const decay = v2.attentionPropagationDecay;
    for (const branch of plant.branches) {
      if (!mountedSet.has(branch.id)) continue;
      const own = attentionByBranch.get(branch.id) ?? 0;
      const parentId = branch.parentBranchId;
      if (parentId !== null) {
        const parentEff = attentionByBranch.get(parentId) ?? 0;
        const effAtt = Math.max(own, parentEff * decay);
        attentionByBranch.set(branch.id, effAtt);
      }
    }

    const tBranchesEnd = log ? performance.now() : 0;

    // Build mount/unmount delta vs current DOM state.
    const branchGroups = world.querySelectorAll<SVGGElement>("g.branch[data-branch-id]");
    const pendingChanges: BranchStateChange[] = [];
    for (const g of branchGroups) {
      const id = g.dataset["branchId"];
      if (!id) continue;
      const currentlyVisible = !isHidden(g);
      const shouldBeVisible = mountedSet.has(id);
      if (currentlyVisible === shouldBeVisible) continue;
      const branch = branchById.get(id);
      if (!branch) continue;
      pendingChanges.push({
        id,
        action: shouldBeVisible ? "mount" : "unmount",
        depth: branch.depth,
        descendantCount: branchDescendantCount.get(id) ?? 0,
      });
    }
    if (pendingChanges.length > 0) scheduleRevealQueue(pendingChanges);

    const tBranchVisEnd = log ? performance.now() : 0;

    // Build id→element maps for O(1) lookups.
    const branchGroupMap = new Map<string, SVGGElement>();
    for (const g of branchGroups) {
      const id = g.dataset["branchId"];
      if (id) branchGroupMap.set(id, g);
    }

    const blockGroupMap = new Map<string, SVGGElement>();
    for (const bg of world.querySelectorAll<SVGGElement>("g[data-block-id]")) {
      const id = bg.dataset["blockId"];
      if (id && !blockGroupMap.has(id)) blockGroupMap.set(id, bg);
    }

    // Walk visible blocks in mounted branches only.
    let nVisited = 0;
    let nHidden = 0;
    for (const branch of plant.branches) {
      if (!mountedSet.has(branch.id)) continue;
      for (const blockId of branch.blockIds) {
        const block = blockById.get(blockId);
        if (!block) continue;
        if (block.kind !== "lief" && block.kind !== "meristem") continue;
        nVisited++;
        const g = blockGroupMap.get(block.id);
        if (!g) continue;

        // Initial-lief gate: hide liefs on first paint until first settle.
        if (
          block.kind === "lief" &&
          initialLiefsHidden &&
          v2.initialLiefCull &&
          v2.motionMode === "rest-only"
        ) {
          setHidden(g, true);
          nHidden++;
          continue;
        }

        setHidden(g, false);
        g.style.removeProperty("opacity");
      }
    }

    if (log) {
      const t1 = performance.now();
      if (t1 - t0 > 30) {
        console.debug(`V2[walk] ${(t1 - t0).toFixed(1)}ms`, {
          branchPhase: +(tBranchesEnd - t0).toFixed(1),
          branchVis: +(tBranchVisEnd - tBranchesEnd).toFixed(1),
          blockWalk: +(t1 - tBranchVisEnd).toFixed(1),
          nMountedBranches: mountedSet.size,
          nVisited,
          nHidden,
        });
      }
    }
  }

  // ── computeDecisions ─────────────────────────────────────────────────────
  // Pure math mirror of runPass's block-walk. No DOM reads or writes —
  // uses the caller-supplied view + viewport rather than
  // svg.getBoundingClientRect(). Reads closed-over cascade state
  // (blockById, branchById, subtreeNormFor, …) that refreshMaps() has built.

  // Decisions on demand. A call does only the per-branch work (mount,
  // attention, order, weight); a block's decision is made when it is first
  // asked for (`get`), from its row and its branch's numbers, with the same
  // arithmetic as before. A frame asks only for the labels it collects, so a
  // close view of a big plant no longer sizes every block of the mount region.
  //
  // Two results, alternated per call, so the previous result stays intact
  // through the next call (a caller may still hold it) while the one before
  // is reused. Each keeps its own per-branch arrays and call settings, and
  // each row keeps one decision object per result, rewritten in place.
  // Iterating a result (or reading its size) makes every decision, in the
  // old order: branches in plant order, rows in block order.
  let decisionCall = 0;
  const NO_IDS: ReadonlySet<string> = new Set();
  // One argument object for every computeTargetScreenPx call (no per-block literal).
  const targetArgs: TargetInput = {
    shortSide: 0, titleSize: 0, zoom: 0, attention: 0, subtreeNorm: 0,
    kind: "lief", isLit: false, fitPx: undefined, order: 0, cfg: null as never,
  };
  const folderOut = { targetPx: 0, weight: 0 };
  class LazyDecisions extends Map<string, BlockDecision> {
    callId = 0;
    epoch = -1;
    rows: DecisionRow[][] = [];
    rowByKey: ReadonlyMap<string, DecisionRow> = new Map();
    groupRun: readonly string[] = [];
    branches: readonly Branch[] = [];
    mounted = new Uint8Array(0);
    att = new Float64Array(0);
    order = new Float64Array(0);
    /** The mounted branches' indexes, in plant order (the first `mountedCount`). */
    mountedList = new Int32Array(0);
    mountedCount = 0;
    fill = new Float64Array(0);
    ref = new Float64Array(0);
    viewWeight = new Float64Array(0);
    byView = false;
    scale = 1;
    titleSize = 0;
    inverse = PHI;
    v2: StylingConfig | null = null;
    cfg: SizingConfig | null = null;
    measure: LabelMeasure = estimateMeasure;
    lit: ReadonlySet<string> = NO_IDS;
    hidden: ReadonlySet<string> | undefined = undefined;
    private all: Map<string, BlockDecision> | null = null;
    constructor(readonly slot: 0 | 1) { super(); }

    begin(): void { this.callId = ++decisionCall; this.all = null; }

    /** The row's decision in this result, made on first use. */
    of(row: DecisionRow): BlockDecision | undefined {
      const i = row.branchIdx;
      if (!this.mounted[i]) return undefined;
      const slot = this.slot;
      if (row.at[slot] === this.callId) return row.d[slot]!;
      // The cascade maps were rebuilt since this call: only what was made then.
      if (this.epoch !== mapsEpoch) return undefined;
      const v2 = this.v2!;
      const args = targetArgs;
      args.titleSize = this.titleSize;
      args.zoom = this.scale;
      args.cfg = this.cfg!;
      args.attention = this.att[i]!;
      const subtreeNorm = this.byView ? this.viewWeight[i]! : subtreeNormFor(this.branches[i]!);
      args.subtreeNorm = subtreeNorm;
      const fit = row.run !== null ? fitOfRun(row.run, this.scale, v2, this.measure) : null;
      let targetPx: number, show = true, effectiveShortSide: number, weight = 0, attn = 0, order = 0;
      let picFit: RunFitNow | null = null;
      if (row.kind === 0) {
        // No file in a run is lit in v1, so isLit is false for the whole run.
        effectiveShortSide = row.basis * this.inverse;
        args.shortSide = effectiveShortSide;
        args.kind = "lief";
        args.isLit = false;
        args.fitPx = fit?.textPx;
        targetPx = computeTargetScreenPx(args);
        picFit = fit;
      } else {
        const isLief = row.kind === 1;
        // Same label basis as runPass — labelSize when baked, shortSide fallback.
        effectiveShortSide = isLief ? row.basis * this.inverse : row.basis;
        args.shortSide = effectiveShortSide;
        args.kind = isLief ? "lief" : "meristem";
        args.isLit = this.lit.size > 0 && this.lit.has(row.id);
        args.fitPx = isLief ? fit?.textPx : undefined;
        args.order = this.order[i]!;
        targetPx = computeTargetScreenPx(args);
        const hidden = this.hidden;
        show = !(hidden !== undefined && hidden.size > 0 && hidden.has(row.id));
        if (isLief) picFit = fit;
        else { weight = subtreeNorm; attn = args.isLit ? 1 : 0; order = args.order; }
      }
      const kBase = targetPx / (effectiveShortSide * this.titleSize);
      let d = row.d[slot];
      if (d) {
        d.targetPx = targetPx; d.show = show; d.kBase = kBase;
        d.effectiveShortSide = effectiveShortSide; d.weight = weight; d.attention = attn; d.order = order;
        if (picFit) d.picPx = picFit.picPx;
      } else {
        d = { targetPx, show, kBase, effectiveShortSide, weight, attention: attn, order };
        // A run row is a run row in every call (rows are per plant), so the
        // pooled object keeps the same shape.
        if (picFit) d.picPx = picFit.picPx;
        row.d[slot] = d;
      }
      row.at[slot] = this.callId;
      return d;
    }

    rowOfKey(key: string): unknown { return this.rowByKey.get(key); }
    ofRow(row: unknown): BlockDecision | undefined {
      return row === undefined ? undefined : this.of(row as DecisionRow);
    }
    get groupCount(): number { return this.groupRun.length; }
    groupOfKey(key: string): number {
      const row = this.rowByKey.get(key);
      return row !== undefined && row.kind === 1 ? row.group : -1;
    }
    get branchCount(): number { return this.rows.length; }
    branchOfKey(key: string): number {
      const row = this.rowByKey.get(key);
      return row !== undefined && row.kind === 2 ? row.branchIdx : -1;
    }
    folderBound(i: number): { targetPx: number; weight: number } | null {
      if (this.epoch !== mapsEpoch || this.rows !== decisionRows || !this.mounted[i]) return null;
      const basis = branchFolderBasis[i]!;
      if (!(basis >= 0)) return null;
      const args = targetArgs;
      args.titleSize = this.titleSize;
      args.zoom = this.scale;
      args.cfg = this.cfg!;
      args.attention = this.att[i]!;
      const subtreeNorm = this.byView ? this.viewWeight[i]! : subtreeNormFor(this.branches[i]!);
      args.subtreeNorm = subtreeNorm;
      args.shortSide = basis;
      args.kind = "meristem";
      args.isLit = false;
      args.fitPx = undefined;
      args.order = this.order[i]!;
      folderOut.targetPx = computeTargetScreenPx(args);
      folderOut.weight = subtreeNorm;
      return folderOut;
    }
    groupSize(g: number): { textPx: number; picPx: number } | null {
      if (this.epoch !== mapsEpoch) return null;
      return fitOfRun(this.groupRun[g]!, this.scale, this.v2!, this.measure);
    }

    /** Every decision, in the old order (tests and anything that iterates). */
    private allOf(): Map<string, BlockDecision> {
      if (this.all) return this.all;
      const m = new Map<string, BlockDecision>();
      const rows = this.rows;
      for (let i = 0; i < rows.length; i++) {
        if (!this.mounted[i]) continue;
        const rs = rows[i];
        if (!rs) continue;
        for (let r = 0; r < rs.length; r++) {
          const d = this.of(rs[r]!);
          if (d) m.set(rs[r]!.key, d);
        }
      }
      return (this.all = m);
    }

    override get(key: string): BlockDecision | undefined {
      const row = this.rowByKey.get(key);
      return row === undefined ? undefined : this.of(row);
    }
    override has(key: string): boolean { return this.get(key) !== undefined; }
    override get size(): number { return this.allOf().size; }
    override keys(): ReturnType<Map<string, BlockDecision>["keys"]> { return this.allOf().keys(); }
    override values(): ReturnType<Map<string, BlockDecision>["values"]> { return this.allOf().values(); }
    override entries(): ReturnType<Map<string, BlockDecision>["entries"]> { return this.allOf().entries(); }
    override [Symbol.iterator](): ReturnType<Map<string, BlockDecision>["entries"]> { return this.allOf().entries(); }
    override forEach(cb: (value: BlockDecision, key: string, map: Map<string, BlockDecision>) => void, thisArg?: unknown): void {
      this.allOf().forEach((v, k) => cb.call(thisArg, v, k, this));
    }
  }
  const decisionBufs: [LazyDecisions, LazyDecisions] = [new LazyDecisions(0), new LazyDecisions(1)];
  let decisionBufIdx = 0;

  function computeDecisions(
    view: { tx: number; ty: number; scale: number },
    viewport: { width: number; height: number },
  ): Map<string, BlockDecision> {
    const plant = deps.plant();
    const v2 = deps.stylingConfig();
    // A plant handed over without a refreshMaps: rows from it and the current maps.
    if (decisionRowsPlant !== plant) buildDecisionRows(plant);
    // The result the previous call did not return.
    decisionBufIdx ^= 1;
    const buf = decisionBufs[decisionBufIdx]!;
    buf.begin();
    buf.epoch = mapsEpoch;
    buf.rows = decisionRows;
    buf.rowByKey = decisionRowByKey;
    buf.groupRun = decisionGroupRun;
    buf.v2 = v2;
    buf.scale = view.scale;
    buf.titleSize = v2.projection.titleSize;
    // Only the fields computeTargetScreenPx reads (one small object per call,
    // not a spread of the whole styling).
    buf.cfg = {
      basalMag: v2.basalMag, liefOptimalSize: v2.liefOptimalSize,
      cursorMagnification: v2.cursorMagnification, liefMaxLift: v2.liefMaxLift,
      folderCapMinPx: v2.leaf.meristemTextCapMinPx, folderCapPx: v2.leaf.meristemTextCapPx,
      depthFalloff: v2.leaf.meristemDepthFalloff, sizeWeight: v2.leaf.meristemSizeWeight,
    };
    buf.measure = deps.measure?.() ?? estimateMeasure;
    // The lit set as it is now (the host's set changes under the cursor).
    const litNow = deps.litBlockIds();
    buf.lit = litNow.size > 0 ? new Set(litNow) : NO_IDS;
    buf.hidden = deps.hiddenBlockIds?.();
    buf.inverse = deps.liefShortSideInverse ? deps.liefShortSideInverse() : PHI;

    // Mounted branches + per-branch attention (same logic as runPass, but
    // using the passed view/viewport rather than svg.getBoundingClientRect),
    // by plant.branches index.
    const branches = plant.branches;
    buf.branches = branches;
    const nb = branches.length;
    if (buf.mounted.length !== nb) {
      buf.mounted = new Uint8Array(nb);
      buf.att = new Float64Array(nb);
      buf.mountedList = new Int32Array(nb);
      buf.order = new Float64Array(nb); buf.fill = new Float64Array(nb);
      buf.ref = new Float64Array(nb); buf.viewWeight = new Float64Array(nb);
    }
    const mounted = buf.mounted;
    const att = buf.att;
    // The viewport and the mount region (the viewport inflated by
    // bubbleWidth each side) in world units, once per call; then each branch
    // is a few comparisons with no allocation (the same tests as bubble.ts's
    // mountedBranch and attention, inlined: this runs for every branch on
    // every frame).
    // (Same arithmetic as bubble.ts, so results match it bit for bit.)
    const sc = view.scale;
    const vx0 = -view.tx / sc, vy0 = -view.ty / sc;
    const vx1 = vx0 + viewport.width / sc, vy1 = vy0 + viewport.height / sc;
    const vpArea = (vx1 - vx0) * (vy1 - vy0);
    const bw = v2.bubbleWidth;
    const mx0 = -(view.tx + viewport.width * bw) / sc, my0 = -(view.ty + viewport.height * bw) / sc;
    const mx1 = mx0 + (viewport.width * (1 + 2 * bw)) / sc, my1 = my0 + (viewport.height * (1 + 2 * bw)) / sc;
    const box = branchBox, parentIdx = branchParentIdx, frond = branchFrond;
    // Deep zoom: a lief larger than the mount margin can be in the viewport
    // from a branch off the mount region. Such a branch is mounted when its
    // bounds, widened by its subtree's reach, meet the viewport; a reach
    // within the margin adds nothing (the mount region already covers it).
    // Pictures have no maximum and take the whole reach; text liefs take
    // their share of it (textReachShare: they grow at leaf.deepGrowShare).
    const marginPx = Math.min(viewport.width, viewport.height) * bw;
    const reachFrom = marginPx / sc;
    const deep = maxBranchReach > reachFrom && branchReach.length === nb;
    const textShare = deep ? textReachShare(v2.leaf, marginPx, v2.liefRuns.fitScale) : 0;
    const textReach = textShare > 0 ? branchReach : null;
    const picsReach = deep && textShare < 1 && v2.pictures.on ? picReach(plant) : null;
    // A branch off the mount region takes its subtree with it (their bounds
    // lie inside its own), so a close view tests only the branches near it.
    const subtreeEnd = branchSubtreeEnd !== null && branchSubtreeEnd.length === nb ? branchSubtreeEnd : null;
    const list = buf.mountedList;
    let nm = 0;
    for (let i = 0; i < nb; i++) {
      const o = i * 8;
      const ox = Math.min(box[o + 1]!, mx1) - Math.max(box[o]!, mx0);
      const oy = Math.min(box[o + 3]!, my1) - Math.max(box[o + 2]!, my0);
      let on = ox > 0 && oy > 0;
      if (!on && deep) {
        const r = Math.max(textReach !== null ? textShare * textReach[i]! : 0, picsReach !== null ? picsReach[i]! : 0);
        if (r > reachFrom) on = Math.min(box[o + 1]! + r, vx1) > Math.max(box[o]! - r, vx0) && Math.min(box[o + 3]! + r, vy1) > Math.max(box[o + 2]! - r, vy0);
      }
      if (on) {
        mounted[i] = 1;
        // attention wants the LOCAL label box, not the subtree AABB (fall back
        // to bounds for bundles predating localBounds).
        const ax = Math.max(0, Math.min(box[o + 5]!, vx1) - Math.max(box[o + 4]!, vx0));
        const ay = Math.max(0, Math.min(box[o + 7]!, vy1) - Math.max(box[o + 6]!, vy0));
        att[i] = vpArea <= 0 ? 0 : Math.max(0, Math.min(1, (ax * ay) / vpArea));
        list[nm++] = i;
      } else if (subtreeEnd) {
        const end = subtreeEnd[i]!;
        mounted.fill(0, i, end);
        att.fill(0, i, end);
        i = end - 1;
      } else {
        mounted[i] = 0;
        att[i] = 0;
      }
    }
    buf.mountedCount = nm;

    // Propagate attention from ancestors (same decay pass as runPass): in
    // plant order, a mounted branch takes max(own, parent's current × decay);
    // an unmounted parent counts 0.
    const decay = v2.attentionPropagationDecay;
    for (let k = 0; k < nm; k++) {
      const i = list[k]!;
      // (A root has no parent; a parent missing from the maps counts 0.)
      if (branches[i]!.parentBranchId !== null) {
        const pi = parentIdx[i]!;
        const parentEff = pi < 0 ? 0 : att[pi]!;
        att[i] = Math.max(att[i]!, parentEff * decay);
      }
    }

    // Screen order (folder names, founder 3 November 2026): a branch's depth
    // counted from the branches that fill the screen. Each ancestor adds
    // 1 − its fill, where fill = its subtree's on-screen extent over the
    // viewport's (1 when it spans the view), so a root that fills the view
    // adds nothing and zooming into a branch promotes its children
    // continuously. In plant order, parents first. (Unmounted branches too:
    // an off-screen ancestor still counts.)
    //
    // View weight (founder, 3 November 2026): a folder's weight measured
    // against what fills the screen, not the whole tree. The reference (a log
    // count) runs down the path from the root, each branch pulling it toward
    // its own count by its fill: a branch spanning the view becomes the
    // reference for everything below it, smoothly, as it grows to fill it.
    // weight = log(items + 1) / reference of its parent, at most 1.
    const order = buf.order;
    const fill = buf.fill;
    const ref = buf.ref;
    const viewWeight = buf.viewWeight;
    const byView = v2.leaf.meristemWeightByView && logCountByIdx.length === nb;
    buf.byView = byView;
    // With the tree walk, only the mounted branches: a mounted branch's
    // ancestors are all mounted (its bounds lie inside theirs), and nothing
    // reads these numbers for a branch that is not.
    const vw = Math.max(1, viewport.width), vh = Math.max(1, viewport.height);
    const every = subtreeEnd === null;
    for (let k = 0, n = every ? nb : nm; k < n; k++) {
      const i = every ? k : list[k]!;
      const o = i * 8;
      fill[i] = Math.min(1, Math.max(
        ((box[o + 1]! - box[o]!) * view.scale) / vw,
        ((box[o + 3]! - box[o + 2]!) * view.scale) / vh,
      ));
      const pi = parentIdx[i]!;
      // A frond pseudo-branch is not a folder level: its children step as if
      // they grew off its folder.
      order[i] = pi < 0 ? 0 : order[pi]! + (frond[pi] ? 0 : 1 - fill[pi]!);
      if (byView) {
        const lc = logCountByIdx[i]!;
        if (pi < 0) { ref[i] = lc; viewWeight[i] = 1; continue; }
        const pr = ref[pi]!;
        ref[i] = frond[i] ? pr : pr + fill[i]! * (lc - pr);
        viewWeight[i] = pr > 0 ? Math.min(1, lc / pr) : 1;
      }
    }

    return buf;
  }

  // ── folderSizesAt ─────────────────────────────────────────────────────────

  function folderSizesAt(scale: number, viewport: { width: number; height: number }): { targetPx: Float64Array; weight: Float64Array } {
    const plant = deps.plant();
    const v2 = deps.stylingConfig();
    if (decisionRowsPlant !== plant) buildDecisionRows(plant);
    const nb = plant.branches.length;
    const targetPx = new Float64Array(nb), weight = new Float64Array(nb);
    const order = new Float64Array(nb), fill = new Float64Array(nb), ref = new Float64Array(nb);
    const cfg: SizingConfig = {
      basalMag: v2.basalMag, liefOptimalSize: v2.liefOptimalSize,
      cursorMagnification: v2.cursorMagnification, liefMaxLift: v2.liefMaxLift,
      folderCapMinPx: v2.leaf.meristemTextCapMinPx, folderCapPx: v2.leaf.meristemTextCapPx,
      depthFalloff: v2.leaf.meristemDepthFalloff, sizeWeight: v2.leaf.meristemSizeWeight,
    };
    // computeDecisions' screen order and view weight (see there), over every branch.
    const byView = v2.leaf.meristemWeightByView && logCountByIdx.length === nb;
    const vw = Math.max(1, viewport.width), vh = Math.max(1, viewport.height);
    const box = branchBox, parentIdx = branchParentIdx, frond = branchFrond;
    const args: TargetInput = {
      shortSide: 0, titleSize: v2.projection.titleSize, zoom: scale, attention: 0, subtreeNorm: 0,
      kind: "meristem", isLit: false, fitPx: undefined, order: 0, cfg,
    };
    for (let i = 0; i < nb; i++) {
      const o = i * 8;
      fill[i] = Math.min(1, Math.max(((box[o + 1]! - box[o]!) * scale) / vw, ((box[o + 3]! - box[o + 2]!) * scale) / vh));
      const pi = parentIdx[i]!;
      order[i] = pi < 0 ? 0 : order[pi]! + (frond[pi] ? 0 : 1 - fill[pi]!);
      let w: number;
      if (byView) {
        const lc = logCountByIdx[i]!;
        if (pi < 0) { ref[i] = lc; w = 1; } else {
          const pr = ref[pi]!;
          ref[i] = frond[i] ? pr : pr + fill[i]! * (lc - pr);
          w = pr > 0 ? Math.min(1, lc / pr) : 1;
        }
      } else w = subtreeNormFor(plant.branches[i]!);
      weight[i] = w;
      const basis = branchFolderBasis[i]!;
      if (!(basis >= 0)) continue;
      args.shortSide = basis;
      args.subtreeNorm = w;
      args.order = order[i]!;
      targetPx[i] = computeTargetScreenPx(args);
    }
    return { targetPx, weight };
  }

  // ── makeStemWidthsFn ──────────────────────────────────────────────────────

  function makeStemWidthsFn(v2Stem: {
    minWidth: number;
    maxWidth: number;
    subtreeExp: number;
    tipOpacity: number;
  }): (branchId: string) => number {
    // Root (depth-0) branch size: the base of the relative-size ratio, as the
    // ray code's `baseSize` (skeleton-canvas.ts).
    const rootShortSide = deps.plant().branches.find((b) => b.depth === 0)?.shortSide ?? 0;
    return (branchId: string): number => {
      const branch = branchById.get(branchId);
      if (!branch) return 0;
      const sn = subtreeNormFor(branch);
      // Scaled by the branch's real engine size (depth taper × share taper σ)
      // so deep ribbons stay proportional to their shrunk geometry and
      // compressed giants get thinner stems.
      const rel = rootShortSide > 0 ? branch.shortSide / rootShortSide : 1;
      return stemWidthWorld(sn, rel, v2Stem);
    };
  }

  // ── setView ───────────────────────────────────────────────────────────────

  function setView(tx: number, ty: number, scale: number): void {
    currentTx = tx;
    currentTy = ty;
    currentZoom = scale;
  }

  // ── destroy ───────────────────────────────────────────────────────────────

  function destroy(): void {
    if (revealRafId !== null) { win.cancelAnimationFrame(revealRafId); revealRafId = null; }
    revealQueue = [];
  }

  return {
    refreshMaps,
    refreshMapsSteps,
    sizingChanged() { fitNow.clear(); },
    picturesChanged() {
      picBoxes.clear();
      fitNow.clear();
    },
    setView,
    runPass,
    computeDecisions,
    folderSizesAt,
    makeStemWidthsFn,
    destroy,
  };
}

