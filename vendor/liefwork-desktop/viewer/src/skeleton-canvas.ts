import { mixHex } from "./oklch.ts";
import { subtreeNormByBranch } from "./subtree-weight.ts";
import type { Plant, Branch, Bounds, Block, HierarchyNode, LiefBlock, SpacerBlock } from "../../src/types.ts";
import { fileForFilled, type RunFileIndex } from "../../src/library/run-file-lookup.ts";
import { sampleCurve } from "../../src/index.ts";
import type { StylingConfig } from "./styling.ts";
import { parseHexColor, stemScreenWidth } from "./styling.ts";
import { stemColorsFor } from "./frond-style.ts";
import { branchDepths } from "./branch-depth.ts";
import { layoutLabelLayers, comparePriorityKey, LayerFade, LAYER_FADE_MS, type LayerItem, type LayerDecision, type PriorityKey } from "./label-layers.ts";
import { spanGroupsFor, spanLabelPlan, type SpanGroup, type SpanLabelPlan } from "./frond-labels.ts";
import { RayBatch } from "./ray-batch.ts";
import { selectedShowsItself } from "./light-lens.ts";
import { UniformGrid } from "./spatial-grid.ts";
import { drawLeafLabels, leafPx, LIEF_MIN_PX, mayPaint, type LeafLabel } from "./leaf-draw.ts";
import { fileNameColor, labelLines, labelTextBox, leafBounds, ladderText, leafLadder, leaflessLabel, leafPlacement, leafTextView, pointInLeaf, textCapFor, type LabelLike, type LabelMeasure, type Leaf, type LeafPlacement, type MeasureLine } from "./leaf.ts";
import { createSkeletonMeasure, NO_METRICS_CHAR_EM, type LabelMeasurer } from "./label-measure-cache.ts";
import type { FitExtent } from "./fit.ts";
import { ASK_BUDGET_BYTES, blockHasPicture, budgetAsks, hasPicture, pictureBox, pictureKeyOf, type PictureAsk, type PictureBoxOf, type PictureSource } from "./pictures.ts";
import { branchToLight, STEM_HOVER_EXIT_PX, STEM_HOVER_MARGIN_PX, type StemHit } from "./branch-light.ts";
import { FONT_STACKS, ensureFonts, fontsReady, labelFontSpec, labelFontOf } from "./fonts.ts";
import { LENS_EXIT_PX } from "./cursor-light.ts";
import { createIconSprites, type IconSprites } from "./lief-icons.ts";
import { domSurface, type SurfaceFactory } from "./stencil-sprite.ts";
import {
  envelopeBands, dominantType, edgeStops, envelopeAlpha, envelopeFillAlpha, envelopeEdgeAlpha, paintBands,
  type EnvelopeAxis, type EnvelopeBand,
} from "./envelope-bands.ts";
import { createEnvelopeSprites, zoomBucket, bucketScale } from "./envelope-sprite.ts";
import { paintBody, collectBodies, type BodyParams } from "./body.ts";
import { watchDevicePixelRatio } from "./dpr-watch.ts";
import {
  liefSunAzimuth,
  meristemSunAzimuth,
  rayEndpoint,
  projectionVerticalAnchor,
  type LiefGeom,
} from "./projection.ts";
import { liefGroupsOf, runDecisionKey, runLabelBasisByRun, type BlockDecision, type LiefGroups } from "./cascade-pass.ts";
import {
  buildRunTable, filledRunFactory, FillCache, oversizeWindow, RunFade, type RunEntry, runIdOfBlock, runReach, runSnapsOut, selectRuns, type RunView, type FilledRun, type RunTable,
} from "./lief-runs.ts";
import { LIEF_REACH_ROOMS, liefRooms, TEXT_LIEF_REACH_EM, textReachShare } from "./lief-fit.ts";
import { wrapText, LABEL_CHAR_WIDTH_EM, LABEL_LINE_HEIGHT, LABEL_MAX_WIDTH_FACTOR } from "./label-text.ts";
import { labelSizeBasis } from "./sizing/composition.ts";
import { displayNameForBoosted } from "./start-here.ts";
import { fileTypeOf, extOf, realNameOf, FILE_TYPES, type FileType } from "./file-types.ts";
import type { ProjectionConfig } from "./styling.ts";
import { revealProgress } from "./reveal.ts";
import { buildEnvelope, partialEnvelopeInputs, runEnvelopeInput, type Envelope, type EnvelopeInput, type RunEnvelopeDeps } from "./envelope.ts";
import { compoundLeavesFor, compoundDetail, frondHullOf, type CompoundLeaf } from "./compound-leaf.ts";
import { isExpandAffordance } from "./unfurl-affordance.ts";
import { stemFloorAlpha } from "./stem-floor.ts";
import { planStemNames, drawStemNames, stemNameColor, sampleStretch, STEM_NAME_OPTS, type StemStretch } from "./stem-names.ts";
import { buildWoodSteps, pickLod, woodRamp, type WoodBranch, type WoodLod } from "./wood-geometry.ts";
import { bandPath } from "./wood-path.ts";
import { branchOrigin } from "../../src/library/wood-offset.ts";
import { fillRun, runIndex } from "../../src/library/lief-run.ts";
import type { WoodStyling } from "./styling.ts";
import { blockByIdOf } from "./plant-index.ts";
import { runSteps, STEP_ITEMS, type Steps } from "./steps.ts";
import { pipAt, type Pip } from "./agent-pips.ts";

// Canvas skeleton renderer: branch stems + leaf/bud silhouette fills +
// projection rays + canvas label text (with LOD tiers). Settle-only (no rAF
// loop) — redrawn on pan/zoom settle and resize via ctx.setTransform.
//
// Paint order mirrors the SVG skeleton (back to front):
//   1. Stems (with real per-branch widths + tip-opacity gradient)
//   2. Leaf/bud fills (paintBody — same shear/radial-gradient logic as body.ts)
//   3. Projection rays (block → label anchor)
//   4. LOD label tiers at ray endpoint:
//        "full"        → wrapped text lines
//        "dot-glyphs"  → one dot per non-space char, same layout
//        "single-dot"  → one dot at anchor
// With styling `wood.overLabels` (a preview) pass 1 paints inside pass 4
// instead: after the unpinned labels, before the pinned ones (paintWood).

// Sanity ceiling for a CSS-pixel viewport dimension. Real viewports (×2 overscan)
// top out a few thousand px; anything larger is a corrupted/transform-scaled read.
const MAX_CANVAS_CSS_PX = 20000;
const CURVE_SAMPLES = 64;
const PHI = (1 + Math.sqrt(5)) / 2;
/** The default (system) canvas label family — fonts.ts FONT_STACKS.system. */
export const LABEL_FAMILY = FONT_STACKS.system;
/** THE font string for canvas labels (fonts.ts): the draw pass, the measure
 *  cache, hitTest and the light all go through it, so a width is never
 *  measured in one face and drawn in another. */
export { labelFont } from "./fonts.ts";
/** Screen-space lift of a meristem title along its ray (px). Used by the
 *  draw pass AND hitTest — one definition so click boxes follow the glyphs.
 *  See styling.ts `meristemLiftEm`. */
export function meristemLiftPx(
  kind: "lief" | "meristem",
  fontPx: number,
  weight: number,
  em: number,
): number {
  if (kind !== "meristem" || em <= 0) return 0;
  return em * fontPx * weight;
}
/** Worst-case screen lift (the root: weight 1 at the folder cap) — reserved
 *  by a focused framing as a viewport inset (fitLabelInsetPx) so a lifted
 *  title can't be pushed off the edge. `capPx` is the folder cap's top end
 *  (leaf.meristemTextCapPx). */
export function meristemLiftInsetPx(em: number, capPx: number): number {
  return meristemLiftPx("meristem", capPx, 1, em);
}
/** What a FOCUSED camera framing (a branch, a node) reserves on every side for
 *  labels the world bounds can't express: one title height at the folder cap
 *  (the root title extends past its ray endpoint by its own height) plus the
 *  worst-case screen lift, i.e. capPx x (1 + em). The whole-coral fits no
 *  longer use it: they keep every folder title in exactly (titleFitExtents,
 *  fit.ts computeFitTransformWithExtents), width included, which this inset
 *  never covered. */
export function fitLabelInsetPx(em: number, capPx: number): number {
  return capPx + meristemLiftInsetPx(em, capPx);
}
/** Bounded overscan factor for the canvas bitmap: the canvas is drawn this many
 *  times the viewport size (centred), so a composited pan reveals already-painted
 *  periphery instead of black. 2.0 = a 50% margin on every side. mountPlant sizes
 *  the canvas element to match; the redraw offsets drawing into the margin. */
export let CANVAS_OVERSCAN = 2.0;
/** Ceiling on the canvas's device-pixel ratio (Infinity = the display's own). */
export let DPR_CAP = Infinity;

/** Sets the canvas bitmap's size for every later mount: the overscan factor
 *  (>= 1) and a device-pixel-ratio ceiling (> 0). The desktop app lowers both
 *  because WebKit paints canvas pixels slowly — at 2.0 overscan and Retina
 *  density a zoom stalled for seconds on a 2015 MacBook (v0.2 profiling,
 *  8 October 2026). Invalid values are ignored. */
export function setCanvasQuality(q: { overscan?: number; dprCap?: number }): void {
  if (q.overscan !== undefined && Number.isFinite(q.overscan) && q.overscan >= 1) CANVAS_OVERSCAN = q.overscan;
  if (q.dprCap !== undefined && q.dprCap > 0) DPR_CAP = q.dprCap;
}

// Minimum stem width in SCREEN px lives in styling.v2Stem.minScreenPx (a palette role).
export const MIN_RAY_SCREEN_PX = 0.75;
/** Marks too small to see are not drawn (founder, 15 November 2026): a ray
 *  whose length and true width are both under RAY_DROP_PX on screen, fading
 *  in (in quarter steps) up to RAY_FULL_PX so it arrives without a pop; and
 *  a folder name's lift tether under TETHER_DROP_PX. Geometry is untouched. */
export const RAY_DROP_PX = 0.5;
export const RAY_FULL_PX = 1;
export const TETHER_DROP_PX = 0.5;
/** A ray's alpha for its size on screen (px): 0 dropped, then quarter steps to 1. */
export function tinyRayAlpha(sizePx: number): number {
  if (sizePx >= RAY_FULL_PX) return 1;
  if (!(sizePx >= RAY_DROP_PX)) return sizePx !== sizePx ? 1 : 0;
  return Math.ceil(((sizePx - RAY_DROP_PX) / (RAY_FULL_PX - RAY_DROP_PX)) * 4) / 4 || 0.25;
}
// ── Stem geometry cache (built once per setPlant call) ───────────────────────
/** Per-branch cached geometry: the sampled centreline, its world-space
 *  Path2D polyline and its gradient. The Path2D is transform-independent —
 *  ctx.setTransform handles zoom/pan. The path and the gradient are made on
 *  first use: a big coral has tens of thousands of stems, and with wood on
 *  (the desktop) only the hovered ones ever need either. */
interface StemCache {
  branchId: string;
  /** The centreline polyline (through `pts`), built on first use. */
  readonly path: Path2D;
  /** The sampled centreline, world x,y pairs (the light's distance query). */
  pts: Float64Array;
  /** A coarse centreline (every 4th sample) for the stem floor's hairline, built on first use. */
  floorPath?: Path2D;
  /** World-space gradient endpoints (identical to origin / tip coords). */
  gradX0: number;
  gradY0: number;
  gradX1: number;
  gradY1: number;
  /** The base-to-tip gradient, built on first use — valid until setPlant is
   *  called again (stem colors come from styling which is stable; if styling
   *  changes setPlant is called). */
  readonly gradient: CanvasGradient;
  /** AABB for viewport culling (world coords). */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Frond pseudo-branch: hairline fallback uses the frond stem colour. */
  frond: boolean;
}

class Stem implements StemCache {
  floorPath?: Path2D;
  private pathMade: Path2D | undefined;
  private gradientMade: CanvasGradient | undefined;
  constructor(
    readonly branchId: string, readonly pts: Float64Array,
    readonly gradX0: number, readonly gradY0: number, readonly gradX1: number, readonly gradY1: number,
    readonly minX: number, readonly maxX: number, readonly minY: number, readonly maxY: number,
    readonly frond: boolean,
    private readonly ctx: CanvasRenderingContext2D, private readonly colorBase: string, private readonly colorTip: string,
  ) {}
  get path(): Path2D {
    if (this.pathMade) return this.pathMade;
    const path = new Path2D(), pts = this.pts;
    path.moveTo(pts[0]!, pts[1]!);
    for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i]!, pts[i + 1]!);
    return (this.pathMade = path);
  }
  get gradient(): CanvasGradient {
    if (this.gradientMade) return this.gradientMade;
    // Built in world space. Canvas gradients are evaluated against the CTM at
    // *paint* time, so a world-space gradient renders correctly under any
    // later transform applied via ctx.setTransform: we call
    // ctx.setTransform(world→screen) before stroking, so the endpoints are
    // interpreted in world coords exactly as intended.
    let gradient: CanvasGradient;
    try {
      gradient = this.ctx.createLinearGradient(this.gradX0, this.gradY0, this.gradX1, this.gradY1);
      gradient.addColorStop(0, this.colorBase);
      gradient.addColorStop(1, this.colorTip);
    } catch {
      // Degenerate branch (zero length) — fall back to solid.
      gradient = this.ctx.createLinearGradient(0, 0, 1, 0);
      gradient.addColorStop(0, this.colorBase);
      gradient.addColorStop(1, this.colorBase);
    }
    return (this.gradientMade = gradient);
  }
}

/** Build the StemCache array from a plant. Called once per setPlant. */
function buildStemCache(
  plant: Plant,
  ctx: CanvasRenderingContext2D,
  styling: Pick<StylingConfig, "stem" | "frond" | "v2Stem">,
): StemCache[] {
  const blockById = blockByIdOf(plant);
  const cache: StemCache[] = [];

  for (const branch of plant.branches) {
    const origin = branchOriginFor(branch, plant, blockById);
    const isFrond = branch.frond !== undefined;
    const { base: stemColorBase, tip: stemColorTip } = stemColorsFor(isFrond, styling);

    // Sample the curve ONCE here (not in redraw).
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const pts = new Float64Array(2 * (CURVE_SAMPLES + 1));

    // A straight stem is sampled here, with sampleStraight's own arithmetic
    // (one cos and sin for the branch, not one per sample and three objects).
    const curve = branch.curve, straight = curve.type === "straight";
    const cosA = straight ? Math.cos(curve.originAngle) : 0, sinA = straight ? Math.sin(curve.originAngle) : 0;
    for (let i = 0; i <= CURVE_SAMPLES; i++) {
      const t = i / CURVE_SAMPLES;
      let x: number, y: number;
      if (straight) {
        const s = t * curve.arcLength;
        x = origin.x + s * cosA; y = origin.y + s * sinA;
      } else {
        const { point } = sampleCurve(curve, t);
        x = origin.x + point.x; y = origin.y + point.y;
      }
      pts[2 * i] = x; pts[2 * i + 1] = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    // Tip world coords (= the last sampled point, t = 1).
    const tipX = pts[2 * CURVE_SAMPLES]!;
    const tipY = pts[2 * CURVE_SAMPLES + 1]!;

    cache.push(new Stem(branch.id, pts, origin.x, origin.y, tipX, tipY, minX, maxX, minY, maxY, isFrond, ctx, stemColorBase, stemColorTip));
  }

  return cache;
}

/** A plant's wood (wood-geometry.ts) with its subtree walk and its world
 *  bounds, built once per plant and outline settings and shared by every
 *  canvas and by projectedContentBounds (a mount asks for the fit bounds and
 *  then paints the same plant: one build). */
interface PlantWood {
  key: string;
  /** By plant.branches index (buildWood maps the branches in order). */
  branches: WoodBranch[];
  /** Child branch indices per branch index, and the roots (no parent branch). */
  kids: number[][];
  roots: number[];
  /** Union of every branch's own wood bounds (null: no branch has bands). */
  bounds: Bounds | null;
  /** Per branch index: its subtree's box with the wood (Branch.bounds ∪ every
   *  own-wood box in the subtree), as min x, min y, max x, max y. The off-screen
   *  cull tests this, so wood reaching into the view from just outside it is kept. */
  subtreeBox: Float64Array;
}
// Keyed by the Plant object and the outline settings only: this relies on a
// plant never being mutated in place (a changed plant is a new object).
const plantWood = new WeakMap<Plant, PlantWood>();

/** The wood pass's cull: a subtree whose `Branch.bounds` spans under `cullPx`
 *  on screen is not drawn (it leaves a speck). Hover uses the same test, so an
 *  invisible twig never takes the cursor. A subtree's bounds hold its
 *  descendants', so a culled branch's whole subtree passes this test too. */
function woodSubtreeCulled(br: Branch, scale: number, cullPx: number): boolean {
  const sb = br.bounds;
  return Math.max(sb.max.x - sb.min.x, sb.max.y - sb.min.y) * scale < cullPx;
}

/** The 2D context's calls that put pixels on the canvas: measureStill makes them do nothing. Anyone adding another
 *  raster call to redraw (or to what it calls) adds it here, or a still's fit would paint. */
const DRY_CALLS = ["fill", "stroke", "fillText", "strokeText", "fillRect", "strokeRect", "clearRect", "drawImage", "putImageData", "clip"] as const;
const dryCall = (): void => {};

/** Whether a plant carries wood (built with the desktop wood pass on). */
function plantHasWood(plant: Plant): boolean {
  return plant.branches.length > 0 && plant.branches[0]!.baseWoodHalf !== undefined;
}

/** The plant's wood under `wood` (the outline settings: flare, bands,
 *  glowWidth), or null when the plant carries none (the stem pass draws it). */
function woodOf(plant: Plant, wood: WoodStyling): PlantWood | null {
  return runSteps(woodOfSteps(plant, wood));
}

/** woodOf in steps (a growth film's opening). */
function* woodOfSteps(plant: Plant, wood: WoodStyling): Steps<PlantWood | null> {
  if (!plantHasWood(plant)) return null;
  const key = `${wood.flare}|${wood.bands}|${wood.glowWidth}`;
  const hit = plantWood.get(plant);
  if (hit && hit.key === key) return hit;
  const branches = yield* buildWoodSteps(plant, wood);
  yield;
  const index = new Map<string, number>();
  plant.branches.forEach((b, i) => index.set(b.id, i));
  const kids: number[][] = plant.branches.map(() => []);
  const roots: number[] = [];
  plant.branches.forEach((b, i) => {
    const p = b.parentBranchId === null ? undefined : index.get(b.parentBranchId);
    if (p === undefined) roots.push(i); else kids[p]!.push(i);
  });
  let bounds: Bounds | null = null;
  for (const w of branches) {
    if (!w.hasWood) continue; // no wood: a centreline box only
    if (!bounds) bounds = { min: { ...w.bounds.min }, max: { ...w.bounds.max } };
    else {
      if (w.bounds.min.x < bounds.min.x) bounds.min.x = w.bounds.min.x;
      if (w.bounds.min.y < bounds.min.y) bounds.min.y = w.bounds.min.y;
      if (w.bounds.max.x > bounds.max.x) bounds.max.x = w.bounds.max.x;
      if (w.bounds.max.y > bounds.max.y) bounds.max.y = w.bounds.max.y;
    }
  }
  // Subtree boxes with the wood, children before parents (a post-order of the walk).
  const subtreeBox = new Float64Array(4 * plant.branches.length);
  const order: number[] = [];
  const st = roots.slice();
  while (st.length > 0) { const i = st.pop()!; order.push(i); for (const k of kids[i]!) st.push(k); }
  for (let n = order.length - 1; n >= 0; n--) {
    const i = order[n]!, sb = plant.branches[i]!.bounds, w = branches[i]!;
    let a = sb.min.x, b = sb.min.y, c = sb.max.x, d = sb.max.y;
    if (w.hasWood) {
      a = Math.min(a, w.bounds.min.x); b = Math.min(b, w.bounds.min.y);
      c = Math.max(c, w.bounds.max.x); d = Math.max(d, w.bounds.max.y);
    }
    for (const k of kids[i]!) {
      a = Math.min(a, subtreeBox[4 * k]!); b = Math.min(b, subtreeBox[4 * k + 1]!);
      c = Math.max(c, subtreeBox[4 * k + 2]!); d = Math.max(d, subtreeBox[4 * k + 3]!);
    }
    subtreeBox[4 * i] = a; subtreeBox[4 * i + 1] = b; subtreeBox[4 * i + 2] = c; subtreeBox[4 * i + 3] = d;
  }
  const out: PlantWood = { key, branches, kids, roots, bounds, subtreeBox };
  plantWood.set(plant, out);
  return out;
}

/** Test seam: how many leaf placements litNear has resolved (cached per redraw). */
export const litStats = {
  resolves: 0, fileWindows: 0, unitBoxes: 0, rejectBoxes: 0,
  /** Filled-run factories built (lazily on first use, or by the idle warm). */
  factoryBuilds: 0,
  /** Branch-light promotions litNear gave up to a drawn label under the cursor; the last one's ids. */
  yields: 0, lastYield: null as { drawn: string; folder: string } | null,
  /** Labels the light's click rule (drawnLabelAt) tested: only those near the cursor. */
  lightHitChecks: 0,
};

/** Screen px of click slack around a label's glyph box or leaf (hitTest). */
const HIT_PAD_PX = 4;
/** hitTest's running best: the leaf/text hit (priority key, then centre
 *  distance; the key's id is blank so equal kind/depth/weight ties) and the
 *  nearest node hit, at scale `s`. */
type LabelHitAcc = {
  s: number;
  leaf: { id: string; key: PriorityKey; dist: number } | null;
  nodeId: string | null;
  nodeDist: number;
};

/** The scale litNear's unit-box pre-reject uses: a leaf box scales by px, a text box by fontPx. */
export function preRejectScale(fromLeaf: boolean, px: number, fontPx: number): number {
  return fromLeaf ? px : fontPx;
}

/** What the cursor light can light (spec 2026-10-22 §3.2): a drawn label
 *  (with its leaf, if it has one) or a drawn stem. */
export interface LightLabelTarget {
  kind: "label"; id: string; d: number; item: LeafLabel; leaf: Leaf | null;
  /** Its leaf is under cullSubPx in breadth, so the draw pass skips it: it
   *  never glows but can take the lens (spec 2026-10-23 §2.1). A promoted
   *  folder whose name is hidden is undrawn too. */
  undrawn?: true;
  /** The folder of the branch under the cursor, where that branch's files are
   *  with a folder (branch-light.ts): it takes the lens ahead of any label but a
   *  drawn one under (or held at) the cursor. */
  promoted?: true;
  /** The label a click at the cursor selects (hitTest's rule), or the lensed
   *  one (heldId) still within LENS_EXIT_PX of that reach: the lens's target. */
  under?: true;
  /** A tinted folder's agent pips as the last redraw painted them (canvas CSS
   *  px, the ones agentPipAt hits); absent when it drew none. */
  pips?: readonly Pip[];
}
/** A stem near the cursor (stemPools). `d`: screen px to its centreline, or,
 *  for wood, to the wood's edge (0 inside it). `widthPx`: its drawn width, or
 *  the wood's full on-screen width at the nearest point. `wood`: the outline
 *  the pool fills (the drawn level of detail; band 0 is the outer polygon);
 *  absent on a wood-off plant, whose pool re-strokes `path`. */
export interface LightStemTarget {
  kind: "stem"; id: string; d: number; path: Path2D; widthPx: number; wood?: WoodLod;
  /** The branch lit whole (spec 2026-10-28 §3): its own wood, base to tip, filled
   *  in the light colour at glowOpacity (no falloff) — the branch under the
   *  cursor, or the one whose folder name is lensed. `id` is `whole:<branchId>`,
   *  so it never shares a glow with the branch's radial pool. */
  whole?: true; branchId?: string;
}
/** A file still inside an envelope (spec 2026-10-23 §4): never drawn, so
 *  it carries its label params and its anchor (ray end) in canvas CSS px. */
export interface LightFileTarget {
  kind: "file"; id: string; d: number; lp: LabelParams; ax: number; ay: number;
  /** The cursor is in the file's slot (fileNear): it may take the lens. */
  under?: true;
}
export type LightTarget = LightLabelTarget | LightStemTarget | LightFileTarget;

/** Options for installSkeletonCanvas. All optional — defaults to safe behaviour
 *  when omitted (constant stem width, no rays). */
export interface SkeletonCanvasOptions {
  /** Per-branch stem width function (screen pixels), produced by
   *  `cascade.makeStemWidthsFn(styling.v2Stem)`. When omitted the renderer
   *  falls back to a hairline stroke. */
  stemWidthForBranch?: (branchId: string) => number;
  /** Called at the end of every redraw (settle-only — see the pan/zoom commit
   *  gate) with this redraw's timing, unconditionally (no `window.__LIEF_PERF`
   *  gate). Lets a host surface the ACTUAL skeleton/label redraw cost, as
   *  opposed to a live pan/zoom's rAF frame time, which mostly measures
   *  compositing, not this renderer. No-op when omitted; adding it changes no
   *  drawing behaviour. */
  onRedrawTimed?: (t: {
    totalMs: number; labelsMs: number; visibleLabels: number;
    /** Lief runs filled this redraw, and their files (0 for a full plant). */
    filledRuns: number; filledFiles: number;
  }) => void;
  /** Called after every redraw, after onRedrawTimed (the light overlay
   *  redraws over the new frame). */
  onAfterRedraw?: () => void;
  /** File identity for a count-only plant's lief runs: filled files take
   *  their names from it. Absent → filled files draw rays but no labels. */
  runFiles?: RunFileIndex;
  /** Offscreen surfaces for the baked envelope sprites (default: the canvas's
   *  own document; fixed at install). A factory that makes nothing turns the
   *  sprites off and the bands are painted directly. */
  envelopeSurface?: SurfaceFactory;
  /** Per plant: the projection config of a lief run's filled file `ordinal`
   *  (mount-plant `projectionConfigForFilledFn`). Absent → global projection. */
  projectionConfigForFilled?: (plant: Plant) => (run: SpacerBlock, ordinal: number) => ProjectionConfig;
  /** Size the backing store at install but do not paint: the host's first
   *  camera-fit commit is the first paint. Until something has painted, a
   *  usable resize() still paints (so a coral can never stay blank) while
   *  setFurlState's redraw is skipped (its transform is still the identity
   *  default). Default false — other hosts keep painting on install. */
  deferInitialRedraw?: boolean;
  /** Make every in-view label's light item during the frame, however small
   *  (the frame's old way). Off by default: a label too small to paint is only
   *  noted, and its item is made when the light or the lens asks near it. The
   *  two must answer alike; tests compare them. */
  eagerLabelItems?: boolean;
  /** Schedules `fn` in quiet time and returns its cancel (see idleWarmScheduler).
   *  Given, a plant's filled-run factory (~0.3–0.8 s on a big plant) is built
   *  there once a settle has drawn an envelope run in view (what the light's
   *  file lens reaches), not on the first hover that needs it. A plant never
   *  zoomed to an envelope never pays; a plant change or destroy cancels a
   *  pending warm. Absent (the default) → built lazily, on first use. */
  warmFiles?: (fn: () => void) => () => void;
  /** The host's pictures (spec 2026-10-29): a media lief whose picture is
   *  known or pending is laid out as its picture box, and each redraw at rest
   *  asks for the pictures it painted (`want`). Absent → text liefs only, as before. */
  pictures?: PictureSource;
  /** The camera is moving: a redraw then asks for no pictures (the settle
   *  redraw, or the host's `askPictures` at rest, asks). Absent → never moving. */
  inMotion?: () => boolean;
  /** The look's bundled face has loaded after install (never for the system
   *  stack, nor when it was already in): every width is measured anew, so the
   *  titles' fit extents (fitExtents) are not the fallback face's. The host
   *  may fit again; it returns true when it did (its commit redraws, and the
   *  skeleton then skips the redraw it held for the face). */
  onFontsLoaded?: () => boolean;
  /** This canvas's own device-pixel ratio (a growth film's frame: 1), whatever
   *  the window's and DPR_CAP. Absent → the window's, capped by DPR_CAP. */
  pixelRatio?: number;
  /** This canvas's own overscan factor (>= 1; a still: 1). Absent → CANVAS_OVERSCAN. */
  overscan?: number;
  /** Every redraw stands alone (a growth film's frame): nothing carries over
   *  from the last redraw (the label placement's and the run fill's
   *  hysteresis), and no ease or frame probe is started. Pair it with fades of
   *  0 (labelLayers.fadeMs, liefRuns.fadeMs) and an envelope surface that makes
   *  nothing, so a redraw is a function of the plant, the mask and the camera. */
  still?: boolean;
}

const NO_HIDDEN: ReadonlySet<string> = new Set();

/** What a still frame leaves out (setStillMask): the furl gate's two sets, the
 *  shown interior files of a partly shown lief run, and which names are drawn. */
export interface StillMask {
  hiddenBranchIds: ReadonlySet<string>;
  hiddenBlockIds: ReadonlySet<string>;
  /** Per lief run (run block id) only partly shown: 1 for each of its
   *  folder's run files shown, by file index (0 and the last are the run's
   *  endpoint liefs, an interior file is its ordinal + 1), 0 for one not. Its
   *  envelope (and a frond's hull over it) then lies over the shown files only,
   *  and a filled run draws only those. A run absent here is shown whole (or
   *  hidden whole, by its id in hiddenBlockIds). */
  runShown: ReadonlyMap<string, Uint8Array>;
  /** Whether a label's text is drawn (absent: every label's). */
  textOf?: (lp: { kind?: "lief" | "meristem" | undefined; blockId: string }) => boolean;
  /** False: no folder names along the wood. */
  stemNames?: boolean;
}

/** The default scheduler for `warmFiles`: `fn` runs only after QUIET_MS with
 *  no input — pointermove/pointerdown/pointerup/pointercancel/wheel/keydown on
 *  `win` (capture), or a `poke()` (the host's camera changes) re-arm the wait —
 *  and never while a pointer button is held (a still, held drag is not quiet:
 *  pointerdown holds it off until pointerup/pointercancel, or a pointermove
 *  with no button down) — then in an idle callback where there is one
 *  (WKWebView has none: it runs at the end of the quiet second). One job at a
 *  time; scheduling replaces it. */
export type IdleWarmScheduler = ((fn: () => void) => () => void) & { poke(): void };
const WARM_QUIET_MS = 1000;
const WARM_INPUT_EVENTS = ["pointermove", "pointerdown", "pointerup", "pointercancel", "wheel", "keydown"] as const;
export function idleWarmScheduler(win: Window): IdleWarmScheduler {
  const w = win as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
  let job: (() => void) | null = null;
  let timer: number | null = null;
  let idle: number | null = null;
  // A pointer button is down: the quiet second waits for its release.
  let held = false;
  const clear = (): void => {
    if (timer !== null) win.clearTimeout(timer);
    if (idle !== null) w.cancelIdleCallback?.(idle);
    timer = idle = null;
  };
  const stop = (): void => {
    clear();
    if (job) for (const t of WARM_INPUT_EVENTS) win.removeEventListener(t, onInput, true);
    job = null;
  };
  const run = (): void => { const f = job; stop(); f?.(); };
  const quiet = (): void => {
    timer = null;
    if (held) return; // the release re-arms
    if (typeof w.requestIdleCallback === "function") idle = w.requestIdleCallback(() => { idle = null; if (!held) run(); });
    else run();
  };
  function arm(): void {
    if (!job) return;
    clear();
    if (!held) timer = win.setTimeout(quiet, WARM_QUIET_MS);
  }
  function onInput(e?: Event): void {
    const type = e?.type;
    if (type === "pointerdown") held = true;
    else if (type === "pointerup" || type === "pointercancel") held = false;
    else if (type === "pointermove") held = ((e as PointerEvent).buttons ?? 0) !== 0;
    arm();
  }
  const schedule = ((fn: () => void) => {
    stop();
    // `held` carries over: a job replaced mid-gesture (a plant change during
    // a still, held drag) must still wait for the release.
    job = fn;
    for (const t of WARM_INPUT_EVENTS) win.addEventListener(t, onInput, { capture: true, passive: true });
    arm();
    return () => { if (job === fn) stop(); };
  }) as IdleWarmScheduler;
  schedule.poke = arm;
  return schedule;
}

/** Device-pixel backing-store size for a CSS size, or null when unusable
 *  (non-finite, <= 0, or above the corrupted-read ceiling). */
export function backingStoreSize(
  cssW: number,
  cssH: number,
  dpr: number,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(cssW) || !Number.isFinite(cssH) ||
    cssW <= 0 || cssH <= 0 || cssW > MAX_CANVAS_CSS_PX || cssH > MAX_CANVAS_CSS_PX
  ) {
    return null;
  }
  return { width: Math.max(1, Math.floor(cssW * dpr)), height: Math.max(1, Math.floor(cssH * dpr)) };
}

/** Callback that returns per-block LOD decisions for the current view/viewport.
 *  Wired to `cascade.computeDecisions` in mount-plant. */
export type GetDecisionsFn = (
  view: { tx: number; ty: number; scale: number },
  viewport: { width: number; height: number },
) => Map<string, BlockDecision>;

/** Stable per-block label data, pre-computed in setPlant. */
export interface LabelParams {
  blockId: string;
  /** Key into the cascade decisions; absent → `blockId`. A lief run's label
   *  (if it ever gets one) shares the run's single decision. */
  decisionKey?: string;
  /** World-space ray endpoint (= label anchor). */
  anchorX: number;
  anchorY: number;
  /** World-space node position (= block.position). Used as secondary hit target. */
  nodeX: number;
  nodeY: number;
  /** Sun azimuth in radians (from projection geometry). */
  sunAz: number;
  /** Branch subtree weight (subtree-weight.ts), 0 for liefs. Drives the
   *  screen-space meristem lift. */
  weight: number;
  /** Branch depth (root branch = 0) — the layered-label priority (desktop spec §4.4). */
  depth: number;
  /** `labelBasis × titleSize` — world-unit "font size at k=1", where labelBasis
   *  is the engine-baked `labelSize` (fallback: `shortSide`). */
  baseWorldFontSize: number;
  /** Box length = labelBasis × PHI — word-wrap budget. */
  boxLength: number;
  /** Intrinsic font size = labelBasis × titleSize (zoom-independent, for wrap calc). */
  intrinsicFontSize: number;
  /** Label string (block.name, possibly with Start-Here prefix). */
  label: string;
  /** Horizontal anchor: "right" when cos(sunAz)<0, else "left". "center" is used
   *  only for the root title, which is centred directly over the root. */
  anchorH: "right" | "left" | "center";
  /** Vertical anchor — the edge nearest the branch, so the ray connects to the
   *  text's inner edge (for liefs AND meristems). */
  anchorV: "top" | "middle" | "bottom";
  /** kind — drives colour selection. */
  kind: "lief" | "meristem";
  /** Owning branch id — the render-gate (Task 5) branch cull key. */
  branchId: string;
  /** A frond pseudo-branch's meristem label: italic, frond.text (Plan 7b1). */
  frond?: true;
  /** Per-block label colour (from ProjectionConfig.light / meristemLight). */
  color: string;
  /** File liefs only: the type (from the real file name, never the displayed
   *  label), the lowercased last extension ("" if none), size in bytes and ISO
   *  modified time for the readout. */
  fileType?: FileType;
  ext?: string;
  sizeBytes?: number;
  modifiedAt?: string;
  takenAt?: string;
  /** File liefs only: the file's hierarchyId (root-relative), for its picture. */
  path?: string;
  /** File liefs only: an explicit picture key (the web), asked instead of the path. */
  picture?: string;
}

/** Rotate an RGB color's hue by `deg` — the CSS `hue-rotate` matrix (Rec. 601
 *  luma weights), so no HSL round-trip per frame. Used by the spectral shift. */
function rotateHue(
  [r, g, b]: readonly [number, number, number],
  deg: number,
): readonly [number, number, number] {
  const a = (deg * Math.PI) / 180;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const m = [
    0.213 + cosA * 0.787 - sinA * 0.213, 0.715 - cosA * 0.715 - sinA * 0.715, 0.072 - cosA * 0.072 + sinA * 0.928,
    0.213 - cosA * 0.213 + sinA * 0.143, 0.715 + cosA * 0.285 + sinA * 0.140, 0.072 - cosA * 0.072 - sinA * 0.283,
    0.213 - cosA * 0.213 - sinA * 0.787, 0.715 - cosA * 0.715 + sinA * 0.715, 0.072 + cosA * 0.928 + sinA * 0.072,
  ] as const;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return [
    clamp(r * m[0] + g * m[1] + b * m[2]),
    clamp(r * m[3] + g * m[4] + b * m[5]),
    clamp(r * m[6] + g * m[7] + b * m[8]),
  ];
}

/** Where the whole-plant fit sizes the titles (titleFitExtents `sizes`): the
 *  bounds-only fit scale over the viewport, and the cascade's folder sizes
 *  there (cascade folderSizesAt), asked only when the memo misses. */
export type FitSizesAt = {
  scale: number; width: number; height: number;
  sizes: (scale: number, viewport: { width: number; height: number }) => FolderSizes;
};
/** Folder title target px and weight by plant.branches index. */
export type FolderSizes = { targetPx: Float64Array; weight: Float64Array };

export type SkeletonCanvasHandle = {
  redraw(tx: number, ty: number, scale: number): void;
  /** Redraw at the last known transform — for host-driven styling changes
   *  (e.g. the text-sizing knobs) that don't move the camera. */
  redrawLast(): void;
  /** The picture source has news: new dims (`dimsChanged`: a box may change
   *  shape, so the unit-box memo is cleared) or new bitmaps. Redraws at the
   *  last transform. */
  picturesChanged(dimsChanged: boolean): void;
  /** Ask the picture source for the last redraw's pictures (the host calls it
   *  when motion comes to rest: a redraw during motion asks for none). */
  askPictures(): void;
  /** The camera is moving (a pan / zoom / tween frame): its settle redraw is
   *  coming, so a bake repaint waits (BAKE_REDRAW_MIN_MS after the last move). */
  noteCameraMove(): void;
  /** projectedContentBounds of the plant, from the labels collected at the
   *  last setPlant (no re-collect): equal to projectedContentBounds(plant,
   *  styling, projection map) for the arguments that setPlant was given, as
   *  long as the styling has not changed since — and only when setPlant had
   *  null meristem labels and an empty boosted set (projectedContentBounds
   *  takes neither, so renamed folders or boosted branches can differ). */
  contentBounds(): Bounds;
  /** For the whole-plant fit: every folder title of the plant (labels from the
   *  last setPlant) as a screen-anchored box at its largest drawn size, in the
   *  label measure (titleFitExtents). Memoised like contentBounds, and anew
   *  when the measure is cleared (a face has loaded) or the caps change. */
  fitExtents(at?: FitSizesAt): readonly FitExtent[];
  /** Runs `fn` with every redraw it asks for (through any handle method)
   *  coalesced into ONE, at the last transform asked for, when `fn` returns.
   *  Each intermediate frame of a synchronous multi-step change (a live
   *  plant update) is painted over before the browser ever shows it.
   *  Nests; a frame asked for only as a fade frame stays one. If `fn`
   *  throws, nothing is painted (no half-applied frame) and the error is rethrown.
   *  `paint` false: the coalesced redraw is dropped too (a still's change of
   *  plant, painted by the drawStill that follows it). */
  batchRedraws(fn: () => void, paint?: boolean): void;
  setPlant(
    plant: Plant,
    opts?: SkeletonCanvasOptions,
    projectionConfigByBlockId?: Map<string, ProjectionConfig>,
    meristemLabelByBlockId?: Map<string, string> | null,
    boostedBranchIds?: Set<string>,
  ): void;
  /** Update the stem-width function without triggering a redraw.
   *  Call after cascade.makeStemWidthsFn (i.e. inside render()) so the next
   *  redraw (fired by panzoom.onCommit) uses the updated widths. */
  updateStemWidthFn(fn: (branchId: string) => number): void;
  /** Highlight the block with the given id (or clear selection with null).
   *  Triggers a redraw at the last known transform. */
  setSelected(blockId: string | null): void;
  /** Multi-select sibling of setSelected: emphasise EVERY block in the set
   *  (empty set clears). Single-select remains a set of one via setSelected. */
  setSelectedMany(blockIds: ReadonlySet<string>): void;
  /** The block the selected held lens holds (the light overlay's "selected"
   *  role), or null — always null with no light overlay. That one selected
   *  block takes the held-lens look (drawn as its neighbours are until it is
   *  past a held lens, then the white border); every other selected block
   *  keeps selection's own look (selectedMinPx, the span cap exemption, the
   *  selectionGlow border, the selectedOpacity glass). No redraw: the caller
   *  sets it before the selection (which redraws), or redraws itself. */
  setLensHolder(blockId: string | null): void;
  /** Apply per-branch agent tint maps (meristem label by block id, stem by branch id).
   *  Triggers a redraw at the last known transform. */
  setAgentTints(meristemColors: Map<string, string[]>, stemColors: Map<string, string[]>): void;
  /** Pulse the tinted branch `branchId` for `ms` (restarting a live pulse), then
   *  stop its loop and leave it at full strength. No-op without a tint, and when
   *  the last full redraw was slow (over 50 ms): the branch stays at full strength. */
  pulseBranch(branchId: string, ms: number): void;
  /** No-op: not drawn in leaf mode; kept for Agent Integration. */
  setSeedBadges(blockIds: ReadonlySet<string>): void;
  /** When on, a single-agent tint drifts through neighbouring hues in time with
   *  the pulse (spectral shift — a Liefwork Pro perk, gated by the plugin).
   *  Off by default; multi-agent cross-fades are unaffected. */
  setSpectralShift(on: boolean): void;
  /** No-op: not drawn in leaf mode; kept for Agent Integration. */
  setNodeMetadata(summaryByName: Map<string, string>): void;
  /** When on, meristem labels are forced to full-text regardless of the size
   *  verdict. Enable only for growth-render stills; reset to false after each
   *  renderSnapshot so interactive LOD rendering is unaffected. */
  setStableMeristems(on: boolean): void;
  /** Apply the current furl render-gate sets (Task 5/6): hidden branch ids
   *  (stem cull) + hidden block ids (body/ray/label cull). Empty sets are a
   *  no-op — the default-off state before unfurling wiring lands. Triggers a
   *  redraw at the last known transform. */
  setFurlState(hiddenBranchIds: ReadonlySet<string>, hiddenBlockIds: ReadonlySet<string>): void;
  /** A still frame's mask (StillMask): the furl gate's sets, the partly shown
   *  runs and the names drawn; null: nothing left out. Stores only (no
   *  redraw): the caller redraws. */
  setStillMask(mask: StillMask | null): void;
  /** With `still`: the box (canvas CSS px) of everything the last redraw
   *  painted (the wood, the envelopes, every label's leaf and text), null
   *  when it painted nothing. */
  drawnExtent(): { minX: number; minY: number; maxX: number; maxY: number } | null;
  /** With `still`: a redraw that paints nothing, for its drawnExtent (a still's fit). The canvas's pixels are
   *  then undefined until the next redraw. */
  measureStill(tx: number, ty: number, scale: number): void;
  /** Builds, in steps, what a first paint at `scale` would build as it went (the label lookups and the wood's
   *  outlines at the detail that scale picks): a growth film's opening, so its first paint is not three in one.
   *  Changes nothing drawn. */
  warmSteps(scale: number): Steps<void>;
  /** Fade reveal (Task 8): start a `durationMs` reveal ramp for each
   *  branch id in `branchIds` (the just-unfurled parent's direct children).
   *  Drives a self-cancelling rAF loop — mirrors the pulse loop — that
   *  redraws every frame until every tracked branch reaches full opacity,
   *  then clears its state (zero cost once idle). A fresh call supersedes/
   *  extends any in-flight reveal (new branches added, existing ones
   *  restarted). No-op call shape when `branchIds` is empty. */
  beginReveal(branchIds: string[], durationMs: number): void;
  /** Per-block alpha channel (Task 7 transition frames): sets a map of blockId
   *  → alpha in [0,1] that the body / ray / label draw passes multiply into the
   *  block's existing alpha (blocks absent from the map draw at full 1). This is
   *  the SAME multiply used by the per-branch reveal ramp — the two compose
   *  (branch reveal × block alpha). `null` (or an empty map) clears the channel
   *  so those passes take their untouched path. Stores only; the caller drives
   *  the redraw (renderTransitionFrame does setPlant → redraw right after). */
  setBlockAlpha(alphaById: Map<string, number> | null): void;
  /** Lief-text reveal channel (unfurl entry animation): scales the TEXT fill
   *  alpha of every `kind === "lief"` OR `kind === "meristem"` label by
   *  `frac` (clamped to [0,1]) — a lief is basically its text, so this is
   *  what hides it while its arc grows (Phase A) and fades it in as it opens
   *  (Phase B); the unfurling branch's meristem TITLE does the same
   *  zoom-adaptive-sizing jitter during growth, so it mirrors the lief
   *  behaviour too (hidden during grow, fading in as the branch unfolds).
   *  SCOPED via the setter's `scopeBlockIds` — only the unfurling branch's
   *  subtree titles/liefs dim during a sweep; the rest of the coral stays
   *  fully lit (see `setLiefTextReveal`). Only label TEXT alpha is scaled; meristem
   *  glyph/dot and agent-tint rendering are untouched. `1` (the default) is
   *  a no-op: rendering is byte-identical to before this channel existed.
   *  Stores only; the caller drives the redraw.
   *
   *  `scopeBlockIds` restricts the reveal to labels whose `blockId` is in the
   *  set (the unfurling branch's SUBTREE) — every other label draws at full
   *  alpha, so an unfurl no longer dims the whole coral's titles. `null` (the
   *  default / reset) makes the channel inert everywhere regardless of `frac`. */
  setLiefTextReveal(frac: number, scopeBlockIds?: ReadonlySet<string> | null): void;
  /** Hit-test a world-space point against the rendered labels + node positions.
   *  Only considers blocks that are currently shown (decision.show === true).
   *  Returns the blockId of the nearest hit (to either label anchor OR node),
   *  or null if nothing is within threshold. */
  hitTest(worldX: number, worldY: number, scale: number): string | null;
  /** As hitTest; where hitTest answers null, the drawn item nearest the point within `reachPx` screen px that
   *  `allow` does not refuse, else null. An item's distance is the least slack at which hitLabel's own
   *  leaf-or-text-box test passes for it (exact for a text box; for a leaf, found by halving `pointInLeaf`'s
   *  pad to within 1 px). Equal distances: hitLabel's paint order, then the nearer centre. Only labels hitTest
   *  itself considers (shown in the last frame; a filled run's files). `reachPx` 0 or less: hitTest. */
  hitTestNear(worldX: number, worldY: number, scale: number, reachPx: number, allow?: (blockId: string) => boolean): string | null;
  /** The agent pip drawn in the last redraw nearest a world-space point,
   *  within its pointer target (agent-pips.ts pipAt): the folder's block id,
   *  the pip's index (its terminal's place in tab order) and whether the point
   *  is inside its drawn circle; null if none. What is drawn wins over a pip:
   *  inside the circle, a label painted over it; in the padding, the folder's
   *  own name box. (The mount gives the padding to any other block hit.) */
  agentPipAt(worldX: number, worldY: number): { blockId: string; index: number; inCircle: boolean } | null;
  /** The label placement as drawn in the last redraw (spec §7.3): each placed
   *  label's eased shift (screen px) and text alpha, by block id. Empty while
   *  placement is off. A read for hosts, the dev panel and tests. */
  placement(): ReadonlyMap<string, LayerDecision>;
  /** Labels and stems drawn within radiusPx of canvas point (sx, sy), in the
   *  canvas's CSS px (overscan included), nearest first. Labels whose files
   *  are still in an envelope (run fill < 1) are left out. Leaf mode only.
   *  The label a click at (sx, sy) selects comes back flagged `under` (the
   *  lens's only label), as does `heldId` (the current lens) while the cursor
   *  is within LENS_EXIT_PX beyond a click's reach of it. */
  litNear(sx: number, sy: number, radiusPx: number, heldId?: string): LightTarget[];
  /** A canvas point (CSS px, as litNear takes) at which a click selects this
   *  block's drawn label, so the light there lenses it by the ordinary rule.
   *  `at` places the point within the label's hit box (x across, y down, each
   *  −1..1; the centre when omitted); it is pulled toward the centre until the
   *  click rule holds there. null: not drawn in the last redraw, or no shape
   *  a click can hit. `near`: the block's world position, so a label too
   *  small to paint (noted, not made) can be found as the light finds it.
   *  For a host that lights a node from outside (lightNode). */
  lightPointOf(blockId: string, at?: { x: number; y: number }, near?: { x: number; y: number }): { sx: number; sy: number } | null;
  /** The target the light lenses for this block when a lens is held on it
   *  (not on the cursor): at `d` 0, `under`. A label item of the last redraw
   *  (found as lightPointOf finds it, `near` included), as litNear makes its
   *  target; else a file of a run still drawn as an envelope, as fileNear
   *  makes its target (the same label params and anchor); else null. */
  heldTargetOf(blockId: string, near?: { x: number; y: number }): LightLabelTarget | LightFileTarget | null;
  /** The selected blocks besides the held lens's own (setLensHolder), in
   *  selection order: the light covers each in place (every selected item
   *  shows the inverted look). Each is sized selected (selectedMinPx). */
  selectedOthers(): string[];
  /** A folder's own stem as the last redraw drew it, for its branch pulses
   *  (light-overlay.ts): its sampled centreline from where it leaves its
   *  parent to its meristem, curves included, in canvas CSS px (the space of
   *  litNear), and its drawn width (the wood's mean on-screen width, else
   *  stemScreenWidth). Null for a block that is not a folder, the root folder
   *  (no stem), or a stem not drawn (furled, a frond's faded pseudo-stem,
   *  culled wood). */
  heldStemOf(blockId: string): { pts: [number, number][]; widthPx: number } | null;
  /** The part of the canvas the viewport shows, in canvas CSS px (the space
   *  of litNear and lightPointOf): the last redraw's canvas less its overscan
   *  margin. Empty (x1 <= x0) before a redraw. */
  viewBox(): { x0: number; y0: number; x1: number; y1: number };
  /** Block ids of the labels the last redraw can paint whose hit box lies
   *  wholly inside viewBox(), in any order. A label too small to paint (or
   *  only noted), fading out, or clipped by an edge is left out. Read-only:
   *  for a host that asks what is on screen (foldersOnScreen). */
  labelsInView(): string[];
  /** The nearest file within radiusPx of canvas point (sx, sy) inside a run
   *  that is still an envelope (displayed fill < 0.99), in view, not furled
   *  away — plus the file `heldId` (the current stencil) when it is a file of
   *  such a run within radiusPx, so the switchPx hold can work between
   *  neighbouring files; sorted by d, [] if none. Nothing is filled: band arithmetic, then a 3-file
   *  window of the filled-run factory for the exact name and anchor. */
  fileNear(sx: number, sy: number, radiusPx: number, heldId?: string): LightFileTarget[];
  /** The light has let go (leave, reset): forget the branch litNear promoted,
   *  so a click from now on uses the plain stem reach. A gesture's suspend
   *  (the pointerdown before a click) keeps it: that click previews the light. */
  releaseLight(): void;
  /** The last redraw's world → canvas CSS px transform: px = world · scale + t. */
  view(): { tx: number; ty: number; scale: number };
  /** THE label text-width source (the family-keyed measure cache): the light
   *  sizes its lens with it, so it matches the drawn liefs. */
  readonly measure: LabelMeasure;
  /** A media lief's picture box at px, the lens's when `lens` (pictureBox
   *  through the picture source's dims): the light lays its lens out with it,
   *  so a picture lens matches the drawn picture liefs. */
  readonly picOf: PictureBoxOf;
  /** A file inside a lief run, when its run is built (filled or fading) —
   *  synthetic, so not in `plant.blocks`; null otherwise. */
  filledBlock(blockId: string): LiefBlock | null;
  /** Runs (by run block id) of selected or highlighted files: built whenever
   *  in view (off-screen ones are culled) and exempt from the detail budget,
   *  drawn at their pitch's fill like any run (a band at wide zoom) — the
   *  selected files themselves always at alpha 1. Replaces the previous set.
   *  Stores only; the caller drives the redraw (setSelected/Many follows). */
  pinRuns(runIds: ReadonlySet<string>): void;
  /** The run a block belongs to as a file (endpoint or interior, built or
   *  not), by run block id; undefined for a full plant or a non-file block. */
  runOfBlock(blockId: string): string | undefined;
  /** The current plant's lief-run table (null for a full plant) — the one the
   *  renderer draws from; hosts read it, never mutate it. */
  runTable(): RunTable | null;
  destroy(): void;
};

/** Pure gating decision for the lief-text-reveal channel: the alpha factor a
 *  label's TEXT paint should be multiplied by, given its `kind` and the
 *  current reveal fraction. Both `"lief"` and `"meristem"` labels are scaled
 *  by `reveal` — a meristem's TITLE does the same zoom-adaptive-sizing
 *  jitter during growth that liefs hide, so it mirrors the lief behaviour.
 *  Any call site that doesn't know/care about kind (i.e. `undefined`) is
 *  always full alpha. Exported so the decision is unit-testable without
 *  mounting a canvas. */
export function liefLabelRevealFactor(
  kind: "lief" | "meristem" | undefined,
  reveal: number,
): number {
  return kind === "lief" || kind === "meristem" ? reveal : 1;
}

/** Clamp a reveal fraction to the valid [0,1] range — the shape
 *  `setLiefTextReveal` enforces on its input. */
export function clampUnitInterval(frac: number): number {
  return Math.min(1, Math.max(0, frac));
}

/** Scoped variant of the lief-text-reveal gate. The reveal factor applies ONLY
 *  to labels whose `blockId` is in `scope` (the unfurling branch's subtree);
 *  every label outside the scope — and ALL labels when `scope` is `null` — draws
 *  at full alpha (factor 1). `null` scope is the safe default used by the
 *  snapshot reset: the channel is then inert regardless of `reveal`. Within the
 *  scope the kind-gate (`liefLabelRevealFactor`) still applies, so bodies/rays
 *  (which pass `kind === undefined`) are untouched even when in scope. Exported
 *  so the decision is unit-testable without mounting a canvas. */
export function scopedLabelRevealFactor(
  blockId: string,
  kind: "lief" | "meristem" | undefined,
  reveal: number,
  scope: ReadonlySet<string> | null,
): number {
  if (scope === null) return 1;
  if (!scope.has(blockId)) return 1;
  return liefLabelRevealFactor(kind, reveal);
}

/** Leaf-mode label font px: the target rounded (at least 1px), capped at the
 *  kind's text cap (files textCapPx; folders graded between meristemTextCapMinPx
 *  and meristemTextCapPx by weight, the top when hovered). The selectedMinPx
 *  floor of a selected label the held lens does not hold is the skeleton's
 *  (drawFontPxOf). One definition for the draw pass and hitTest (the meristem
 *  lift follows it). */
export function leafLabelFontPx(
  targetPx: number, leaf: StylingConfig["leaf"], kind: "lief" | "meristem",
  weight?: number, attention?: number,
): number {
  return Math.min(Math.max(1, Math.round(targetPx)), Math.round(textCapFor(kind, leaf, weight, attention, targetPx)));
}

/** Distance from (px, py) to the segment (ax, ay)–(bx, by). */
/** A landed envelope bake repaints at most once per this many ms after the
 *  last painted frame or camera move (see envSprites). */
export const BAKE_REDRAW_MIN_MS = 250;

/** The hover grids (stems, runs) narrow the pointer queries; off = the plain
 *  linear scans (tests compare the two). */
let gridOn = true;
export function __setHoverGridForTest(on: boolean): void { gridOn = on; }
/** Test seam: off, no size group is skipped (every tiny label is noted by the frame). */
let groupSkipOn = true;
export function __setGroupSkipForTest(on: boolean): void { groupSkipOn = on; }
/** Counts for tests: groups a frame skipped, and skipped groups noted later for the light. */
export const groupSkipStats = { skipped: 0, noted: 0 };

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const k = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

/** The interior file ordinal nearest arc position c on the run's branch. File k
 *  sits at runStart + s + l/2 + k·(s + l) (fillRun). Clamped to [0, n − 1];
 *  −1 for an empty run. */
export function arcOrdinal(c: number, runStart: number, s: number, l: number, n: number): number {
  if (!(n > 0)) return -1;
  const pitch = s + l;
  if (!(pitch > 0)) return 0;
  return Math.min(n - 1, Math.max(0, Math.round((c - runStart - s - l / 2) / pitch)));
}

/** A label the redraw's label pass collected (pooled across redraws). */
/** A label in view that is too small to paint: what the frame keeps of it. */
interface TinyLabel {
  lp: LabelParams;
  decision: BlockDecision;
  fileAlpha: number;
  idx: number;
  fontPx: number;
  px: number;
  /** Its light / lens item, once something asked for it. */
  entry: { it: LeafLabel; fileAlpha: number } | undefined;
}
/** How far a tiny label may reach from its ray end, beyond 2 em per character:
 *  in em (icon, readout, petiole, a picture's mould) and in px (the lift, rounding). */
const TINY_REACH_EM = 120;
const TINY_REACH_PX = 8;

interface VisibleLabel {
  /** A still's ghost: a label its mask leaves out, placed (so every other
   *  label lies where it does in the whole coral) but never drawn. */
  ghost?: boolean;
  /** Unlifted screen anchor (the ray's world endpoint) — for the lift tether. */
  sx0: number; sy0: number;
  /** Screen ray end, lift (and layer moves) applied — where the tether ends
   *  and the petiole starts. Equal to (sx, sy) outside leaf mode. */
  rex: number; rey: number;
  /** Leaf mode: the label's leaf placement at `px` (text anchor = ray end +
   *  (textDx, textDy)); null outside leaf mode or for an empty label. */
  place: LeafPlacement | null;
  lp: LabelParams;
  decision: BlockDecision;
  /** The label's one weight (decision.weight): size cap, priority and lift. */
  weight: number;
  /** Screen-space anchor in CSS px. */
  sx: number;
  sy: number;
  /** Quantized integer font size in CSS px (screen space). */
  fontPx: number;
  /** Continuous on-screen size (leaf mode: `leafPx`; otherwise = fontPx). */
  px: number;
  /** Lief-run fill alpha (1 for every label outside a run). */
  fileAlpha: number;
  /** selectedBlockIds.has(lp.blockId), looked up once per redraw. */
  selected: boolean;
  /** Its labelParams index (rayWByLabel, labelBranch), or −1 for a filled run's file. */
  idx: number;
  /** The placement's drawn decision (layerDrawn.get, looked up once). */
  drawn: LayerDecision | undefined;
}

/** Sorts `arr` by fontPx ascending in place, in exactly the order of
 *  `arr.sort((a, b) => a.fontPx - b.fontPx)` (Array#sort is stable): a stable
 *  counting sort when every fontPx is a small non-negative integer (as
 *  leafLabelFontPx makes them), else that sort. `scratch` is reused. */
function sortByFontPx(arr: VisibleLabel[], scratch: VisibleLabel[]): void {
  const n = arr.length;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const f = arr[i]!.fontPx;
    if (!(Number.isInteger(f) && f >= 0 && f <= 4096)) { arr.sort((a, b) => a.fontPx - b.fontPx); return; }
    if (f > max) max = f;
  }
  if (fontCounts.length < max + 2) fontCounts = new Uint32Array(Math.max(max + 2, 2 * fontCounts.length));
  const counts = fontCounts;
  counts.fill(0, 0, max + 2);
  for (let i = 0; i < n; i++) counts[arr[i]!.fontPx + 1]!++;
  for (let f = 1; f <= max + 1; f++) counts[f]! += counts[f - 1]!;
  scratch.length = n;
  for (let i = 0; i < n; i++) { const v = arr[i]!; scratch[counts[v.fontPx]!++] = v; }
  for (let i = 0; i < n; i++) arr[i] = scratch[i]!;
}
let fontCounts = new Uint32Array(64);

export function installSkeletonCanvas(
  canvas: HTMLCanvasElement,
  plant: Plant,
  styling: StylingConfig,
  opts: SkeletonCanvasOptions = {},
  getDecisions?: GetDecisionsFn,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  meristemLabelByBlockId?: Map<string, string> | null,
  boostedBranchIds?: Set<string>,
): SkeletonCanvasHandle {
  return runSteps(installSkeletonCanvasSteps(canvas, plant, styling, opts, getDecisions, projectionConfigByBlockId, meristemLabelByBlockId, boostedBranchIds));
}

/** installSkeletonCanvas in steps (a growth film's opening). Every step before the last only builds the plant's
 *  draw data: nothing is listened to, observed or timed until the last, so steps left unfinished leave nothing
 *  behind but the canvas's context. */
export function* installSkeletonCanvasSteps(
  canvas: HTMLCanvasElement,
  plant: Plant,
  styling: StylingConfig,
  opts: SkeletonCanvasOptions = {},
  getDecisions?: GetDecisionsFn,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  meristemLabelByBlockId?: Map<string, string> | null,
  boostedBranchIds?: Set<string>,
): Steps<SkeletonCanvasHandle> {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas context unavailable");

  // The pop-out window the canvas lives in (its own DPR / rAF / resize), falling
  // back to the global window for canvases in the main document.
  const win = canvas.ownerDocument.defaultView ?? window;

  // THE text-width source (spec §9): one family-keyed measure cache for leaf
  // geometry, the layer boxes, hitTest, the light and the envelopes. It reads
  // the live styling, so a weight or look change never returns a stale width.
  const measure: LabelMeasurer = createSkeletonMeasure(canvas.ownerDocument, ctx, () => styling);
  // Icon sprites (4 Mpx of device pixels at most); a fresh cache per mount, and
  // the colour and style are in the key, so a look change shows no stale icon.
  const iconSprites: IconSprites = createIconSprites(domSurface(canvas.ownerDocument), 4_000_000);
  // Baked stained-glass envelopes (spec 2026-10-24 §8): 16 Mpx of device pixels
  // at most. Once the bake queue drains, the last frame is repainted with the
  // new sprites: a fade frame (the settle's decisions, runs and placement
  // re-used — a bake changes pixels, not what is shown), and none at all when
  // an animation frame is already queued (it stamps them anyway). Coalesced:
  // at most one bake repaint per BAKE_REDRAW_MIN_MS after the last painted
  // frame (a redraw on a big tree is long; back-to-back bake repaints were
  // 1-2 s each), none while the camera is moving (its settle redraw is coming
  // and stamps them), and any redraw meanwhile satisfies it.
  let bakeRedrawPending = false;
  let bakeRedrawTimer: number | null = null;
  let lastPaintEnd = -Infinity;
  let lastCameraMove = -Infinity;
  const armBakeRedraw = (): void => {
    if (bakeRedrawTimer !== null || destroyed) return;
    const t = performance.now();
    const wait = Math.max(0, lastPaintEnd + BAKE_REDRAW_MIN_MS - t, lastCameraMove + BAKE_REDRAW_MIN_MS - t);
    bakeRedrawTimer = win.setTimeout(fireBakeRedraw, wait);
  };
  const fireBakeRedraw = (): void => {
    bakeRedrawTimer = null;
    if (destroyed || !bakeRedrawPending || !hasPainted) return;
    const t = performance.now();
    // An animation frame is queued (it stamps them), the camera moved or a frame
    // painted within the interval: look again later (any redraw clears the flag).
    if (runFadeRaf !== null || layerFadeRaf !== null || pulseRaf !== null || revealRaf !== null ||
        t - lastCameraMove < BAKE_REDRAW_MIN_MS || t - lastPaintEnd < BAKE_REDRAW_MIN_MS) {
      armBakeRedraw();
      return;
    }
    redraw(lastTx, lastTy, lastScale, true);
  };
  const envSprites = createEnvelopeSprites(opts.envelopeSurface ?? domSurface(canvas.ownerDocument), 16_000_000, {
    onBaked: () => {
      if (destroyed || !hasPainted) return;
      bakeRedrawPending = true;
      armBakeRedraw();
    },
  });
  // The font gate (spec §6.2): ready at once for the system stack; for DIN,
  // once document.fonts has loaded the bundled face. Then every width is
  // re-measured — the measure cache, and the envelopes built from it.
  // A still's host waited for the face before mounting (loaded or failed): it draws at once, in whatever face
  // there is, and never waits on a load of its own (that would leave a frame unpainted).
  let fontsOk = opts.still === true || fontsReady(canvas.ownerDocument, styling.look);
  let fontsPending = false;
  let destroyed = false;
  if (!fontsOk) {
    void ensureFonts(canvas.ownerDocument, styling.look).then(() => {
      if (destroyed) return;
      fontsOk = true;
      measure.clear();
      iconSprites.clear();
      envSprites.clear();
      if (runsPlant) rebuildRuns(runsPlant);
      // The owner hears first: the titles' extents are measured anew (the
      // fitExtents memo keys on the measurer's face, which the clear above
      // replaced), so a fit solved in the fallback face may be fitted again.
      // A refit commits, and its commit redraws: then no second redraw here.
      const pending = fontsPending;
      fontsPending = false;
      const refitted = currentOpts.onFontsLoaded?.() === true;
      if (pending && !refitted) redraw(lastTx, lastTy, lastScale);
    });
  }


  // Track the last known transform so resize can redraw correctly.
  let lastTx = 0;
  let lastTy = 0;
  let lastScale = 1;
  // The canvas-coords transform of the last redraw (overscan applied) and its
  // leaf-mode label items with their run fill — the light's query (litNear).
  let lastTxc = 0;
  let lastTyc = 0;
  // The viewport within the last redraw's canvas (canvas CSS px): viewBox().
  let lastViewBox = { x0: 0, y0: 0, x1: 0, y1: 0 };
  // The agent pips the last redraw painted, by folder block id, in canvas CSS
  // px (the label pass's space): what agentPipAt hits. Emptied per redraw.
  let agentPipsDrawn = new Map<string, { pips: Pip[]; name: { minX: number; maxX: number; minY: number; maxY: number } }>();
  // `res` is the item's leaf and bounds, resolved lazily on the first litNear
  // after a redraw and cached on the entry (the list is rebuilt per redraw).
  let lastLeafItems: { it: LeafLabel; fileAlpha: number; res?: { leaf: Leaf | null; box: { minX: number; maxX: number; minY: number; maxY: number } };
    /** The pre-reject box in canvas CSS px, built on the first litNear after a redraw (0: never lit). Every input is fixed for the redraw, so later frames reject with four compares. */
    rej?: 0 | { x0: number; x1: number; y0: number; y1: number };
    /** Its click hit box in canvas CSS px (hitBoxOf), built on first need after a redraw. */
    hb?: 0 | { x0: number; x1: number; y0: number; y1: number } }[] = [];
  type LeafItemEntry = (typeof lastLeafItems)[number];
  // The ray pass's state, kept across redraws (no per-frame garbage). Each
  // block's world ray width — its petiole continues the ray at the same width
  // (R1): the plant's rays (rp.w is fixed per plant; built once per rayParams)
  // and this redraw's filled-run files (a few hundred at most).
  let rayWByBlock = new Map<string, number>();
  let rayWFor: RayParams[] | null = null;
  const filledRayW = new Map<string, number>();
  // Each labelParams entry's rayWByBlock width, by index (rebuilt with
  // labelParams / rayParams): the label pass reads it with no Map lookup.
  let rayWByLabel: (number | undefined)[] = [];
  let rayWByLabelFor: { labels: LabelParams[]; rays: RayParams[] } | null = null;
  // The label pass's collected records, pooled across redraws (sized up, never
  // shrunk; every field is rewritten when a record is reused) and the redraw's
  // list of them. Local to the label pass: nothing keeps a record past it.
  const visiblePool: VisibleLabel[] = [];
  const visibleLabels: VisibleLabel[] = [];
  const sortScratch: VisibleLabel[] = [];
  // Labels in view too small to paint (at a wide view of a big folder, nearly
  // all of them): the frame only notes them here. The light, the lens and the
  // branch light still find them: their items are made on demand, near the
  // cursor (tinyNear) or by branch (branchIdx), by the redraw's own `make`,
  // so each is exactly the item the frame would have made. Pooled like
  // visiblePool; `entry` is the item once made.
  let boundsMemo: { plant: Plant; labels: LabelParams[]; wood: PlantWood | null; bounds: Bounds } | null = null;
  let extentsMemo: { plant: Plant; labels: LabelParams[]; face: MeasureLine; key: string; boosted: ReadonlySet<string>; at: string; extents: FitExtent[] } | null = null;
  const tinyPool: TinyLabel[] = [];
  let tinyCount = 0;
  let tinyMake: ((t: TinyLabel) => LeafItemEntry) | null = null;
  /** The lift tethers of the tiny folder names, as (x0, y0, x1, y1) runs. */
  const tinyTethers: number[] = [];
  /** Makes the items of the tiny labels that may lie within `reachPx` of a
   *  canvas point (a generous box: a label reaches no farther than its text
   *  at its size), so a query walks them like any other item. A label that
   *  can never be lit (px 0, or a run file still fading in) is never made. */
  // Size groups (cascade-pass.ts LiefGroups): the run liefs of one frond are
  // one size, so the label pass rules on a group once. A group too small to
  // paint is skipped whole: its labels are not even noted, and tinyNear notes
  // them (tinyExpand: the frame's own gates and collect) when the cursor
  // comes within reach of the group. Selected and lit liefs never skip.
  let groupIdxFor: { labels: LabelParams[]; rows: unknown } | null = null;
  let labelGroup = new Int32Array(0);
  /** Each label's decision row (LiefGroups.rowOfKey), by labelParams index. */
  let labelRow: unknown[] = [];
  /** Each group's labels: groupLabels[groupStart[g] .. groupStart[g + 1]). */
  let groupStart = new Int32Array(1);
  let groupLabels = new Int32Array(0);
  /** Each group's anchor box in world units: minX, maxX, minY, maxY. */
  let groupBox = new Float64Array(0);
  let groupMaxLen = new Int32Array(0);
  /** This redraw's ruling per group: 0 none yet, 1 skipped, 2 kept, 3 skipped then noted. */
  let groupVerdict = new Uint8Array(0);
  /** A skipped group's font px bound, for its labels' reach. */
  let groupReach = new Float64Array(0);
  const skippedGroups: number[] = [];
  let tinyExpand: ((g: number) => void) | null = null;
  /** A branch's folder group, by the branch id its folder labels carry. */
  let folderGroupOfBranch = new Map<string, number>();
  const ensureGroups = (gr: LiefGroups): void => {
    // The size groups first, then one group per branch for its folder names
    // (ruled by LiefGroups.folderBound).
    const liefGroups = gr.groupCount;
    const ng = liefGroups + gr.branchCount;
    if (groupVerdict.length !== ng) { groupVerdict = new Uint8Array(ng); groupReach = new Float64Array(ng); }
    else groupVerdict.fill(0);
    if (groupIdxFor !== null && groupIdxFor.labels === labelParams && groupIdxFor.rows === gr.rows) return;
    groupIdxFor = { labels: labelParams, rows: gr.rows };
    const n = labelParams.length;
    labelGroup = new Int32Array(n).fill(-1);
    folderGroupOfBranch = new Map();
    labelRow = labelParams.map((lp) => gr.rowOfKey(lp.decisionKey ?? lp.blockId));
    groupStart = new Int32Array(ng + 1);
    groupBox = new Float64Array(ng * 4);
    groupMaxLen = new Int32Array(ng);
    for (let g = 0; g < ng; g++) {
      groupBox[g * 4] = Infinity; groupBox[g * 4 + 1] = -Infinity;
      groupBox[g * 4 + 2] = Infinity; groupBox[g * 4 + 3] = -Infinity;
    }
    for (let i = 0; i < n; i++) {
      const lp = labelParams[i]!;
      const key = lp.decisionKey ?? lp.blockId;
      let g: number;
      if (lp.kind === "lief") g = gr.groupOfKey(key);
      else {
        const b = gr.branchOfKey(key);
        g = b < 0 ? -1 : liefGroups + b;
        if (g >= 0 && !folderGroupOfBranch.has(lp.branchId)) folderGroupOfBranch.set(lp.branchId, g);
      }
      if (g < 0 || g >= ng) continue;
      labelGroup[i] = g;
      groupStart[g + 1]!++;
      const o = g * 4;
      if (lp.anchorX < groupBox[o]!) groupBox[o] = lp.anchorX;
      if (lp.anchorX > groupBox[o + 1]!) groupBox[o + 1] = lp.anchorX;
      if (lp.anchorY < groupBox[o + 2]!) groupBox[o + 2] = lp.anchorY;
      if (lp.anchorY > groupBox[o + 3]!) groupBox[o + 3] = lp.anchorY;
      if (lp.label.length > groupMaxLen[g]!) groupMaxLen[g] = lp.label.length;
    }
    for (let g = 0; g < ng; g++) groupStart[g + 1]! += groupStart[g]!;
    groupLabels = new Int32Array(groupStart[ng]!);
    const next = groupStart.slice(0, ng);
    for (let i = 0; i < n; i++) {
      const g = labelGroup[i]!;
      if (g >= 0) groupLabels[next[g]!++] = i;
    }
  };
  const tinyNear = (sx: number, sy: number, reachPx: number): void => {
    // The skipped groups within reach are noted first (as the frame would have).
    if (tinyExpand && skippedGroups.length > 0) {
      const wx = (sx - lastTxc) / lastScale, wy = (sy - lastTyc) / lastScale;
      for (let k = 0; k < skippedGroups.length; k++) {
        const g = skippedGroups[k]!;
        if (groupVerdict[g] !== 1) continue;
        const reach = (reachPx + groupReach[g]! * (2 * groupMaxLen[g]! + TINY_REACH_EM) + TINY_REACH_PX) / lastScale;
        const o = g * 4;
        if (groupBox[o]! > wx + reach || groupBox[o + 1]! < wx - reach ||
            groupBox[o + 2]! > wy + reach || groupBox[o + 3]! < wy - reach) continue;
        groupVerdict[g] = 3;
        groupSkipStats.noted++;
        tinyExpand(g);
      }
    }
    if (tinyCount === 0 || !tinyMake) return;
    for (let i = 0; i < tinyCount; i++) {
      const t = tinyPool[i]!;
      if (t.entry !== undefined) continue;
      if (!(t.px > 0) || t.fileAlpha < 0.99) continue;
      const lp = t.lp;
      // (A text-only name is boxed at its quantised size, never under 1 px.)
      const reach = reachPx + Math.max(t.px, t.fontPx) * (2 * lp.label.length + TINY_REACH_EM) + TINY_REACH_PX;
      const x = lp.anchorX * lastScale + lastTxc;
      if (x < sx - reach || x > sx + reach) continue;
      const y = lp.anchorY * lastScale + lastTyc;
      if (y < sy - reach || y > sy + reach) continue;
      lastLeafItems.push((t.entry = tinyMake(t)));
    }
  };
  const rayBatch = new RayBatch();
  // The branch light's per-redraw indexes (branch-light.ts), built on the first
  // query after a redraw: each branch's folder item, and each stem's drawn
  // width (by stemCache index) with the widest reach. Reset with lastLeafItems.
  let lastBranchIdx: { folder: { get(branchId: string): LeafItemEntry | undefined; has(branchId: string): boolean } } | null = null;
  let lastStemW: { widthPx: number[]; maxReachPx: number } | null = null;
  // The branch whose folder litNear last promoted (null: none): its reach is
  // STEM_HOVER_EXIT_PX wider for the light and the click alike (hysteresis).
  let litHeld: string | null = null;
  // Per-label unit boxes (the leaf, or a leafless label's text, at px 1). Leaf
  // geometry and labelTextBox are linear in px (the measure scales widths
  // measured at one reference size, so no hinting margin is needed), so
  // box(scale) = scale · unit exactly in the text-driven parts:
  // litNear rejects far labels with it before building any leaf (I1). `fromLeaf`
  // records which box was built (a non-leafless label whose leafPlacement is null
  // falls back to the text box, which scales by fontPx). Only a replaced
  // styling.leaf or styling.look object resets the memo; an in-place mutation
  // would not (likewise styling.pictures). A lief whose content depends on px thresholds (the icon
  // slot and readout block) is boxed with the FULL content, as if every look
  // threshold were met, so the scaled box is a superset of the real leaf at any px.
  // A media label's box follows its picture's dims: `dk` keys the entry by
  // them (w×h, "?" pending, "0" no picture) and a change rebuilds it. A
  // picture box is linear in px (the lens cap never applies here); only its
  // corner radius is not, and that is never read from a unit box.
  type UnitBox = { u: { minX: number; maxX: number; minY: number; maxY: number }; fromLeaf: boolean; dk: string | undefined };
  // Keyed per face (a label's measure function): files, folders and fronds
  // measure in different faces, and a cleared measurer hands out new face
  // functions, so its old boxes lapse with them.
  let unitBoxes = new WeakMap<MeasureLine, WeakMap<LabelParams, UnitBox>>();
  let unitBoxesFor: unknown = styling.leaf;
  let unitBoxesLook: unknown = styling.look;
  let unitBoxesPictures: unknown = styling.pictures;
  let fullLook = { ...styling.look, icons: true, readout: true, lens: true };
  /** A media label's picture box at px (pictureBox), or null (no picture: a
   *  text lief); undefined when it is no picture lief at all (no source,
   *  pictures off, no picture, no key). */
  /** The picture source, when `lp` is a picture lief (a source, pictures on,
   *  a picture — a key or a media file — and a key to ask it by). */
  const picSourceFor = (lp: LabelLike): PictureSource | undefined => {
    const src = currentOpts.pictures;
    return src && styling.pictures.on && hasPicture(lp) && pictureKeyOf(lp) ? src : undefined;
  };
  /** The picture box at a picture lief's px (its own size: drawPxOf). */
  const picOf: PictureBoxOf = (lp, px, lens) => {
    const src = picSourceFor(lp);
    return src ? pictureBox(src.dims(pictureKeyOf(lp)!), lp.fileType === "video", px, styling.pictures, lens) : undefined;
  };
  /** A label's drawn px: a picture lief (a picture source, a media file not
   *  known to have no picture) is its run's picture px (BlockDecision.picPx:
   *  pictures have their own maximum, apart from the text liefs' cap; a lief
   *  with a picture key is one whatever its type); every
   *  other label its leafPx; `sized` (sizedSelected) never below
   *  selectedMinPx. Draw pass and hitTest both use it. */
  const drawPxOf = (lp: LabelParams, decision: BlockDecision, sized: boolean, weight: number, attention: number): number => {
    let px: number | undefined;
    if (decision.picPx !== undefined && lp.kind === "lief") {
      const src = picSourceFor(lp);
      if (src && src.dims(pictureKeyOf(lp)!) !== null) px = decision.picPx;
    }
    px ??= leafPx(decision.targetPx, styling.leaf, lp.kind, weight, attention);
    return sized ? Math.max(px, styling.leaf.selectedMinPx) : px;
  };
  /** A label's font px (leafLabelFontPx); `sized` (sizedSelected) never below selectedMinPx. */
  const drawFontPxOf = (lp: LabelParams, decision: BlockDecision, sized: boolean, weight: number, attention: number): number => {
    const f = leafLabelFontPx(decision.targetPx, styling.leaf, lp.kind, weight, attention);
    return sized ? Math.max(f, Math.round(styling.leaf.selectedMinPx)) : f;
  };
  /** The unit-box key of a label's picture dims (undefined: no picture lief). */
  const dimsKeyOf = (lp: LabelLike): string | undefined => {
    const src = picSourceFor(lp);
    if (!src) return undefined;
    const d = src.dims(pictureKeyOf(lp)!);
    return d === undefined ? "?" : d === null ? "0" : `${d.w}×${d.h}`;
  };
  /** The painter's picture box: the canvas's own, never the lens's. */
  const picOfDrawn = (lp: LabelLike, px: number): { w: number; h: number } | null | undefined => picOf(lp, px, false);
  /** The last ask's paths over the budget (spec §4.7). */
  let picOverflow: ReadonlySet<string> = new Set();
  /** One ask per painted media lief of the last redraw (spec §4): under the
   *  swatch size only its dims, a selected one (big or not) first; then `want`, once. */
  const askPictures = (): void => {
    const src = currentOpts.pictures;
    if (!src || !styling.pictures.on) { picOverflow = new Set(); return; }
    const dpr = pixelRatioNow();
    const asks: PictureAsk[] = [];
    for (const { it } of lastLeafItems) {
      const lp = it.lp;
      if (!(it.px >= LIEF_MIN_PX) || !mayPaint(it, styling.leaf)) continue;
      const box = picOf(lp, it.px, false);
      if (!box) continue; // not media, or known to have no picture
      const long = Math.max(box.w, box.h);
      const ask: PictureAsk = {
        path: pictureKeyOf(lp)!, video: lp.fileType === "video", devicePx: long * dpr,
        dimsOnly: long < styling.pictures.swatchPx, priority: selectedBlockIds.has(lp.blockId) ? "selected" : "screen",
      };
      const v = lp.modifiedAt !== undefined ? Date.parse(lp.modifiedAt) : NaN;
      if (Number.isFinite(v)) ask.v = v;
      asks.push(ask);
    }
    // Within the bitmap budget and the frame cap; the rest dims only, painted as swatches.
    const b = budgetAsks(asks, styling.pictures.frameCap, ASK_BUDGET_BYTES);
    picOverflow = b.overflow;
    src.want(b.asks);
  };
  const unitBoxOf = (lp: LabelParams, leafless: boolean): UnitBox => {
    const face = measure(lp);
    if (unitBoxesFor !== styling.leaf || unitBoxesLook !== styling.look || unitBoxesPictures !== styling.pictures) {
      unitBoxes = new WeakMap(); unitBoxesFor = styling.leaf; unitBoxesLook = styling.look; unitBoxesPictures = styling.pictures;
      fullLook = { ...styling.look, icons: true, readout: true, lens: true };
    }
    let byLabel = unitBoxes.get(face);
    if (!byLabel) { byLabel = new WeakMap(); unitBoxes.set(face, byLabel); }
    let e = byLabel.get(lp);
    const dk = dimsKeyOf(lp);
    if (!e || e.dk !== dk) {
      litStats.unitBoxes++;
      // The unit box is a superset at any px (box(px) = px · unit): a file lief
      // laid out with everything on (name measured, icon, readout, as on the
      // lens) and as dots (sized by character count), a folder with its text on
      // and off. A picture lief takes no name band here (no lens).
      const pic = leafless ? undefined : picOf(lp, 1, false);
      const look1 = pic ? { ...fullLook, lens: false } : fullLook;
      const textOn = { ...styling.leaf, textFloorPx: 0, turnPx: 0 };
      const textOff = { ...styling.leaf, textFloorPx: 1e9 };
      const leaf = leafless ? null : (leafPlacement(lp, 1, textOn, measure, look1, pic)?.leaf ?? null);
      let u = leaf ? leafBounds(leaf) : labelTextBox(lp, 1, face);
      if (leaf && !pic) {
        const off = leafPlacement(lp, 1, textOff, measure, look1)?.leaf;
        if (off) {
          const b = leafBounds(off);
          u = { minX: Math.min(u.minX, b.minX), maxX: Math.max(u.maxX, b.maxX), minY: Math.min(u.minY, b.minY), maxY: Math.max(u.maxY, b.maxY) };
        }
      }
      e = { u, fromLeaf: leaf !== null, dk };
      byLabel.set(lp, e);
    }
    return e;
  };

  // The emphasised (selected) blocks — a SET: multi-select emphasises every
  // member; classic single-select is just a set of one. A selected block is
  // pinned (LeafLabel.pinned: never thinned or culled, painted last, its run
  // kept built). How it is styled: styledSelected.
  let selectedBlockIds: ReadonlySet<string> = new Set();
  /** The block the selected held lens holds (setLensHolder); null without the light. */
  let lensHolder: string | null = null;
  /** A selected block the held lens does not hold (no light overlay, or a
   *  second selected block) keeps selection's own look, size included: the
   *  selectedMinPx floor and exemption from its frond's span cap. */
  const sizedSelected = (blockId: string): boolean => blockId !== lensHolder && selectedBlockIds.has(blockId);
  /** Whether a selected label, as drawn, is styled selected (LeafLabel.selected:
   *  the border and edge, the selectedOpacity glass). The held lens's own
   *  block only while it is shown by itself — the light overlay's own rule,
   *  shared (light-lens.ts selectedShowsItself: 9 px or more with its name
   *  drawn; a picture past a held lens), so the main canvas marks it through
   *  a pan or zoom, while the overlay is hidden, exactly when the overlay
   *  shows it by itself; below that its lens marks it and it is drawn as its
   *  neighbours are. Any other selected block always, as selection looked
   *  before held lenses (sizedSelected). */
  const styledSelected = (blockId: string, it: LeafLabel, leaf: Leaf | null): boolean =>
    sizedSelected(blockId) || (blockId === lensHolder && selectedBlockIds.has(blockId)
      && selectedShowsItself(it, leaf, leaf !== null && 2 * leaf.b < styling.leaf.cullSubPx, styling));

  // Furl render-gate (Task 5): sets of branch/block ids hidden by unfurling
  // state, populated via setFurlState (Task 6 wires them from mount state).
  // Empty by default — every cull guard below is then a no-op (default-off).
  let hiddenBranchIds: ReadonlySet<string> = new Set();
  let hiddenBlockIds: ReadonlySet<string> = new Set();
  // A still frame's mask beyond the furl gate (setStillMask): null, none.
  let stillMask: StillMask | null = null;
  // With `still`: the box of everything the last redraw painted (canvas CSS px).
  let stillExtent: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  const growExtent = (minX: number, minY: number, maxX: number, maxY: number): void => {
    if (!(minX <= maxX) || !(minY <= maxY)) return;
    const e = stillExtent;
    if (!e) { stillExtent = { minX, minY, maxX, maxY }; return; }
    if (minX < e.minX) e.minX = minX; if (minY < e.minY) e.minY = minY;
    if (maxX > e.maxX) e.maxX = maxX; if (maxY > e.maxY) e.maxY = maxY;
  };
  // "click to expand" affordance liefs are never drawn — clicking the meristem
  // is the natural gesture, so the label is visual noise. Recomputed per setPlant
  // (ids are ephemeral per rebuild AND per growth-sweep frame, so this must track
  // the current plant, not a one-off set). The blocks stay in the plant, so their
  // geometry/layout is unchanged; they're just culled from body/ray/label draw.
  // Empty for any plant without injected affordances (plugin/Studio) — a no-op.
  let expandAffordanceBlockIds: Set<string> = new Set();
  const recomputeExpandAffordances = (p: Plant): void => {
    expandAffordanceBlockIds = new Set(
      p.blocks.filter((b) => isExpandAffordance(b)).map((b) => b.id),
    );
  };
  recomputeExpandAffordances(plant);

  // Agent tint maps — set by setAgentTints, applied in redraw. Each entry is the
  // LIST of agent colors on that branch (≥2 = several terminals; combined below).
  let meristemColorsByBlockId = new Map<string, string[]>();
  let stemColorsByBranchId = new Map<string, string[]>();

  // ── Muted pulse (gated rAF loop) ─────────────────────────────────────────
  // Runs ONLY while ≥1 tint is active; zero cost when no agent is bound.
  const PULSE_PERIOD_MS = 2200; // slow — alive, not distracting
  const PULSE_MIN_ALPHA = 0.62; // muted: never fully fades (trough deepened a tad for a clearer pulse)
  let pulseRaf: number | null = null;
  let pulsePhase = 0; // 0..1, advanced by elapsed rAF time (not wall-clock)

  // Spectral shift (setSpectralShift): a single-agent tint drifts ±DRIFT_DEG
  // around its hue in time with the pulse. Off by default — the site and
  // Studio never enable it; the plugin gates it behind Liefwork Pro. Rides the
  // existing pulse rAF loop, so it costs nothing while no tint is bound.
  const SPECTRAL_DRIFT_DEG = 18;
  let spectralShift = false;

  // Timed pulses (pulseBranch): branch id → its duration and the rAF time of its
  // first frame (null until then). Live only while the clock runs.
  const timedPulses = new Map<string, { ms: number; startTs: number | null }>();
  // A timed pulse redraws the whole coral every frame. When the last full redraw
  // cost more than this (a 50 ms frame is 20 fps; a large folder measured about
  // 300 ms), the pulse would only stall typing for its length, so pulseBranch
  // leaves the branch at full strength instead.
  const TIMED_PULSE_MAX_REDRAW_MS = 50;

  /** The tint alpha of `branchId`: the muted pulse curve when `agentGlow.pulse`
   *  is on or this branch is mid timed pulse; otherwise a still 1. */
  const pulseAlpha = (branchId?: string): number =>
    styling.agentGlow.pulse || (branchId !== undefined && timedPulses.has(branchId))
      ? PULSE_MIN_ALPHA + (1 - PULSE_MIN_ALPHA) * 0.5 * (1 + Math.cos(pulsePhase * Math.PI * 2))
      : 1;

  /** The branch's current tint as RGB: a single color as-is (hue-drifted when
   *  the spectral shift is on), or — when several agents share a branch — a
   *  smooth cross-fade through their colors driven by the pulse phase (so the
   *  branch cycles teal→coral→teal). */
  const tintRgb = (colors: string[]): readonly [number, number, number] => {
    if (colors.length === 1) {
      const rgb = parseHexColor(colors[0]!);
      if (!spectralShift) return rgb;
      return rotateHue(rgb, SPECTRAL_DRIFT_DEG * Math.sin(pulsePhase * Math.PI * 2));
    }
    const seg = pulsePhase * colors.length; // 0..n
    const i = Math.floor(seg) % colors.length;
    const f = seg - Math.floor(seg);
    const [r0, g0, b0] = parseHexColor(colors[i]!);
    const [r1, g1, b1] = parseHexColor(colors[(i + 1) % colors.length]!);
    const m = (a: number, b: number) => Math.round(a + (b - a) * f);
    return [m(r0, r1), m(g0, g1), m(b0, b1)];
  };
  /** A folder name's colour: white (projection.light) on the branches that
   *  fill the screen, leaning toward amber (meristemLight) by labelDepthTint ×
   *  (1 − falloff^order) deeper down, in 16 steps (founder's review, 11 Nov 2026). */
  const folderTint = new Map<string, string>();
  const folderNameColor = (order: number): string => {
    const s = styling, max = s.labelDepthTint, light = s.projection.light;
    if (!(max > 0) || !(order > 0)) return light;
    const f = s.leaf.meristemDepthFalloff;
    const step = Math.round(max * (1 - Math.pow(f > 0 && f < 1 ? f : 0.5, order)) * 16);
    if (step <= 0) return light;
    const key = `${light}|${s.projection.meristemLight}|${step}`;
    let c = folderTint.get(key);
    if (c === undefined) {
      if (folderTint.size > 256) folderTint.clear();
      c = mixHex(s.projection.meristemLight, light, step / 16);
      folderTint.set(key, c);
    }
    return c;
  };
  const tintColor = (colors: string[]): string => {
    const [r, g, b] = tintRgb(colors);
    return `rgb(${r},${g},${b})`;
  };

  // A tinted folder's pips (leaf-draw.ts paintPips): one per colour, at the
  // name's alpha less the pulse a single tint puts on it (leafItemOf), so a
  // pulsing branch does not pulse its pips. Recorded for agentPipAt.
  // The seed badge's folders (setSeedBadges): meristem block ids, drawn only
  // while styling.agentGlow.seedBadges is on (the Obsidian plugin; off in the app).
  let seedBadgeBlockIds: ReadonlySet<string> = new Set();
  const seedBadgePaint = {
    has: (it: LeafLabel): boolean => it.lp.kind === "meristem" && seedBadgeBlockIds.has(it.lp.blockId),
  };
  const agentPipsPaint = {
    of: (it: LeafLabel): { colors: readonly string[]; alpha: number } | undefined => {
      const colors = it.lp.kind === "meristem" ? meristemColorsByBlockId.get(it.lp.blockId) : undefined;
      if (!colors || colors.length === 0) return undefined;
      return { colors, alpha: it.alpha / (colors.length === 1 ? pulseAlpha(it.lp.branchId) : 1) };
    },
    drawn: (it: LeafLabel, pips: Pip[], name: { minX: number; maxX: number; minY: number; maxY: number }): void => {
      agentPipsDrawn.set(it.lp.blockId, { pips, name });
    },
  };

  // A redraw from an animation loop (pulse, reveal) at the same camera: the
  // label placement re-uses the settle's targets (see the placement pass).
  let loopFrame = false;
  const loopRedraw = (): void => {
    loopFrame = true;
    try { redraw(lastTx, lastTy, lastScale); } finally { loopFrame = false; }
  };
  let lastFrameTs: number | null = null;
  // Every animation loop measures the frame its last redraw cost (measureFrame):
  // while one redraws every frame the ease's own loop never runs and the probe
  // always finds a newer redraw, so without this the ease would stay snapped.
  const pulseLoop = (ts: number): void => {
    measureFrame();
    if (lastFrameTs !== null) {
      pulsePhase = (pulsePhase + (ts - lastFrameTs) / PULSE_PERIOD_MS) % 1;
    }
    lastFrameTs = ts;
    for (const [id, t] of timedPulses) {
      t.startTs ??= ts;
      if (ts - t.startTs >= t.ms) timedPulses.delete(id);
    }
    loopRedraw();
    pulseRaf = pulseWanted() ? win.requestAnimationFrame(pulseLoop) : null;
  };
  const pulseWanted = (): boolean =>
    (styling.agentGlow.pulse && meristemColorsByBlockId.size + stemColorsByBranchId.size > 0) || timedPulses.size > 0;
  const syncPulse = (): void => {
    // Runs while a tint is bound and the pulse is on, or a timed pulse is live; else stopped.
    const active = pulseWanted();
    if (active && pulseRaf === null) {
      lastFrameTs = null;
      // A loop for timed pulses only starts at the top of the curve (full
      // strength) and dips from there, not at the phase the last one ended on.
      if (!(styling.agentGlow.pulse && meristemColorsByBlockId.size + stemColorsByBranchId.size > 0)) pulsePhase = 0;
      pulseRaf = win.requestAnimationFrame(pulseLoop);
    } else if (!active && pulseRaf !== null) {
      win.cancelAnimationFrame(pulseRaf);
      pulseRaf = null;
    }
  };

  // ── Fade reveal (Task 8, gated rAF loop) ───────────────────────────
  // Runs ONLY while ≥1 branch is mid-reveal; zero cost (no rAF, no per-item
  // alpha work) once the map empties — mirrors the pulse loop above exactly.
  const revealStartByBranch: Map<string, number> = new Map();
  // The duration passed to the most recent beginReveal call. In practice a
  // single stable config value (styling.unfurl.revealMs), so one shared
  // duration for every tracked branch is sufficient.
  let revealDurationMs = 0;
  let revealRaf: number | null = null;

  /** Reveal alpha for `branchId` at time `now` (rAF timestamp / performance.now()
   *  — same clock as the pulse loop). 1 (fully revealed, no-op) when the branch
   *  isn't tracked — i.e. every branch outside an in-flight reveal, and ALL
   *  branches whenever `unfurl` is off (beginReveal is only ever called from
   *  the expand click routes, which only fire when enabled). */
  const revealAlpha = (branchId: string, now: number): number =>
    revealStartByBranch.has(branchId)
      ? revealProgress(revealStartByBranch.get(branchId)!, now, revealDurationMs)
      : 1;

  const revealLoop = (ts: number): void => {
    measureFrame();
    loopRedraw();
    let allDone = true;
    for (const start of revealStartByBranch.values()) {
      if (revealProgress(start, ts, revealDurationMs) < 1) { allDone = false; break; }
    }
    if (allDone) {
      revealStartByBranch.clear();
      revealRaf = null;
      return;
    }
    revealRaf = win.requestAnimationFrame(revealLoop);
  };

  // ── Lief-run crossfade (gated rAF loop) ────────────────────────────
  // Runs ONLY while a run's displayed fill is easing toward its settle target
  // (RunFade); never started for a full plant (no run table). Each frame is a
  // fade frame: it re-uses the settle redraw's decisions and selection.
  let runFadeRaf: number | null = null;
  // Redraws from outside (a commit) are coming every frame or so during a
  // motion (pan-zoom's live redraw): a fade frame would be a second redraw of
  // the same frame, so the fade loops idle; each commit's redraw carries the
  // fade forward by the clock.
  const LIVE_STREAM_MS = 70;
  let lastOuterRedrawAt = -Infinity;
  const liveStream = (): boolean =>
    (currentOpts.inMotion?.() ?? false) && layerNow() - lastOuterRedrawAt < LIVE_STREAM_MS;
  const runFadeLoop = (): void => {
    runFadeRaf = null;
    if (liveStream()) { runFadeRaf = win.requestAnimationFrame(runFadeLoop); return; }
    measureFrame();
    inFrame = true;
    try { redraw(lastTx, lastTy, lastScale, true); } finally { inFrame = false; }
  };
  // Label placement ease (gated rAF loop): runs ONLY while a label's shift or
  // text alpha is easing toward a new target (LayerFade, 180 ms). Each frame
  // is a fade frame (the settle's decisions and runs re-used); none is started
  // while another loop (pulse, reveal, run crossfade) already redraws every frame.
  let layerFadeRaf: number | null = null;
  // The canvas window's clock (a pop-out has its own timeline); a stub window without one reads the global.
  const layerNow = (): number => (win.performance ?? performance).now();
  const layerFadeLoop = (): void => {
    layerFadeRaf = null;
    if (liveStream()) { layerFadeRaf = win.requestAnimationFrame(layerFadeLoop); return; }
    measureFrame();
    inFrame = true;
    try { redraw(lastTx, lastTy, lastScale, true); } finally { inFrame = false; }
  };
  // The whole cost of the last measured frame (ms), raster and commit
  // included (the JS alone stayed under the gate on a big tree while each
  // ease frame cost a full repaint, 35-560 ms: the 25 Oct freeze).
  // rAF callbacks run at a frame's start, BEFORE its paint: a redraw made in
  // a callback is rastered before the next callback, so that interval is the
  // whole frame. A redraw made in a task (a settle) is rastered after the
  // first callback: that interval is only a lower bound (it can raise the
  // cost, never lower it). Measured by the ease's own frames; while it holds
  // the ease snapped, a settle queues a two-frame probe (no redraw) — the
  // second callback, less one frame interval — so a cheaper view re-arms it.
  let lastFrameMs = 0;
  let redrawStartL = 0;
  let inFrame = false;          // a redraw from an animation-frame callback
  let redrawInFrame = false;    // ... the last redraw was one
  let frameProbeRaf: number | null = null;
  const FRAME_MS = 1000 / 60;
  const measureFrame = (): void => {
    const ms = layerNow() - redrawStartL;
    lastFrameMs = redrawInFrame ? ms : Math.max(lastFrameMs, ms);
  };
  const probeFrame = (): void => {
    const start = redrawStartL;
    frameProbeRaf = win.requestAnimationFrame(() => {
      const t1 = layerNow();
      frameProbeRaf = win.requestAnimationFrame(() => {
        frameProbeRaf = null;
        if (redrawStartL !== start) return; // redrawn meanwhile: that redraw measures itself
        const t2 = layerNow();
        lastFrameMs = Math.max(t1 - start, t2 - start - FRAME_MS);
      });
    });
  };
  const easeGateMs = (): number => (styling.labelLayers.fadeMs ?? LAYER_FADE_MS) / 3;

  // Mutable options (stem width fn changes when setPlant is called).
  let currentOpts: SkeletonCanvasOptions = opts;
  /** The canvas's device-pixel ratio and overscan (its own, else the window's and the global). */
  const pixelRatioNow = (): number => {
    const own = currentOpts.pixelRatio;
    return own !== undefined && own > 0 ? own : Math.min(DPR_CAP, win.devicePixelRatio || 1);
  };
  const overscanNow = (): number => {
    const own = currentOpts.overscan;
    return own !== undefined && Number.isFinite(own) && own >= 1 ? own : CANVAS_OVERSCAN;
  };

  // Mutable label callback + per-block config (update on setPlant).
  let currentGetDecisions: GetDecisionsFn | undefined = getDecisions;
  let currentProjConfigById: Map<string, ProjectionConfig> | undefined = projectionConfigByBlockId;
  let currentMeristemLabelById: Map<string, string> | null = meristemLabelByBlockId ?? null;
  let currentBoostedBranchIds: Set<string> = boostedBranchIds ?? new Set();
  // Per-block alpha channel (Task 7): blockId -> alpha in [0,1], multiplied into
  // the body/ray/label passes alongside the per-branch reveal ramp. null (the
  // default, and whenever no transition frame is in flight) means the passes
  // take their original per-branch-only path.
  let currentAlphaById: Map<string, number> | null = null;
  // Lief-text-reveal channel (unfurl entry animation): scales the TEXT fill
  // alpha of `kind === "lief"` AND `kind === "meristem"` labels (both mirror
  // the same hidden-during-grow / fade-in-during-unfold behaviour). SCOPED via
  // `liefTextRevealScope` — the reveal applies only to labels in that set (the
  // unfurling branch's subtree); every other label (and ALL labels when the
  // scope is null) draws at full alpha, so a sweep no longer dims the whole
  // coral's titles. Default 1 / null scope (the untouched-by-this-channel
  // state) — see `setLiefTextReveal` / `scopedLabelRevealFactor`.
  let liefTextReveal = 1;
  let liefTextRevealScope: ReadonlySet<string> | null = null;
  // Cached from the last redraw — used by hitTest so it sees the same decisions
  // as were actually painted (including show/hide state and targetPx thresholds).
  let lastDecisions: Map<string, BlockDecision> = new Map();
  // Placement (spec §7.3): the last pass's targets (the next pass's
  // hysteresis), their eased drawn state, and the drawn shifts hitTest uses.
  let layerTargets: Map<string, LayerDecision> = new Map();
  const layerFade = new LayerFade();
  // Cost of the previous redraw's JS (ms). A tree whose frame costs more than
  // a third of the ease would only show one or two invisible, full-price ease
  // frames, so the next placement snaps to its targets instead (the gate takes
  // the larger of this and lastFrameMs, the whole frame with its raster).
  let lastRedrawMs = 0;
  let lastLayerDrawn: ReadonlyMap<string, LayerDecision> = new Map();

  // Growth render mode: when on, meristem labels are forced shown
  // regardless of the cascade verdict. Enabled only from renderSnapshot (the
  // growth-only path) so interactive LOD rendering is unchanged.
  let stableMeristems = false;

  // Pre-computed per-plant draw params.
  let bodies: BodyParams[] = collectBodies(plant);
  let rayParams: RayParams[] = collectRayParams(plant, styling, currentProjConfigById);
  yield;
  let labelParams: LabelParams[] = yield* collectLabelParamsSteps(
    plant, styling, currentProjConfigById, currentMeristemLabelById, currentBoostedBranchIds,
  );
  yield;
  // blockId -> owning branchId, for the reveal pass: bodies/rays only carry a
  // blockId (unlike labelParams, which already has `branchId`), so this map
  // is how their draw loops find the right revealAlpha bucket.
  let blockBranchId: Map<string, string> = buildBlockBranchId(plant);
  // Lief runs (count-only plants, §4.6 — see lief-runs.ts). A full plant has
  // no run table, and every run step below is skipped. Rebuilt with the plant
  // (and with the summary map, which filled labels read).
  let runTable: RunTable | null = null;
  let fillCache: FillCache | null = null;
  // fileNear's access to the filled-run factory (set per rebuild) and a small
  // cache of the 3-file windows it built, keyed `${runId}|${k0}`.
  let fileMake: ReturnType<typeof filledRunFactory> | null = null;
  // The current plant's factory warm (warmFiles): the job, until it is armed
  // by a settle with an envelope in view or the factory is built; its cancel
  // while pending.
  let warmJob: (() => void) | null = null;
  let cancelWarm: (() => void) | null = null;
  const fileWindows = new Map<string, FilledRun>();
  // Mutable and reused: selectRuns reads it only during its call.
  let prevFilled = new Set<string>();
  // Runs drawn filled in the last redraw → displayed fill (hitTest skips the
  // endpoint labels of unfilled runs, as the draw pass does).
  let lastFill: ReadonlyMap<string, number> = new Map();
  const shownFill = new Map<string, number>();
  // Runs drawn in the last redraw with their displayed fill (> 0, or a pinned
  // run at 0 whose selected file draws): hitTest's only filled-file
  // candidates, so invisible files are never hit.
  let lastFilledRuns: { fr: FilledRun; fill: number }[] = [];
  // Runs pinned (a selected/highlighted file's run), see pinRuns; and those
  // the last settle found in view (built even at fill 0).
  let pinnedRuns: ReadonlySet<string> = new Set();
  let settlePinned: ReadonlySet<string> = new Set();
  // Displayed fill per run, eased toward each settle's selection. Kept across
  // rebuilds (run ids are stable), so a metadata/plant rebuild doesn't re-fade.
  const runFade = new RunFade(styling.liefRuns.fadeMs);
  // The last settle redraw's decisions and built runs, re-used by fade frames.
  let settleDecisions: Map<string, BlockDecision> | undefined;
  let settleBuilt: FilledRun[] = [];
  // Each run's file types in file order (RunFileIndex; else its endpoints'),
  // and its lief size on screen at scale 1 (the crossfade's envelopeAlpha).
  let typesByRun: Map<string, FileType[]> = new Map();
  let liefPxByRun: Map<string, number> = new Map();
  // Bands per envelope id (a run id, or "c:" + a compound's folder), cleared
  // with the sprites when the look changes.
  type EnvBands = { bands: EnvelopeBand[]; stops: { t: number; type: FileType }[] };
  const bandsMemo = new Map<string, EnvBands>();
  let envLookKey = "";
  // `${id}|${envLookKey}` per envelope id: the sprite cache key, built once per look.
  const spriteKeyMemo = new Map<string, string>();
  // Each run's envelope (leaf mode), built once per plant in world space.
  let envelopeByRun = new Map<string, { env: Envelope; path: Path2D | null; inp?: EnvelopeInput | undefined }>();
  // A still's partly shown envelopes (a run's, a frond's hull), by id: the last one made and what it was made for.
  const stillEnvs = new Map<string, { key: string; env: Envelope | null; path: Path2D | null; parts?: Envelope[] }>();
  /** A run's shown files as a key (count and a hash of which). */
  const shownKey = (m: Uint8Array): string => {
    let h = 2166136261, c = 0;
    for (let i = 0; i < m.length; i++) if (m[i] === 1) { c++; h = Math.imul(h ^ i, 16777619) >>> 0; }
    return `${c}:${h}:${m.length}`;
  };
  /** Several envelopes as one: their outlines one after another, the widest breadth, the union of bounds. */
  const unionEnvs = (envs: Envelope[]): { env: Envelope | null; path: Path2D | null } => {
    if (envs.length === 0) return { env: null, path: null };
    if (envs.length === 1) return { env: envs[0]!, path: envelopePath(envs[0]!) };
    const outline: number[] = [];
    let maxBreadth = 0;
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    let path: Path2D | null = typeof Path2D === "undefined" ? null : new Path2D();
    for (const e of envs) {
      for (const v of e.outline) outline.push(v);
      maxBreadth = Math.max(maxBreadth, e.maxBreadth);
      bounds.minX = Math.min(bounds.minX, e.bounds.minX); bounds.minY = Math.min(bounds.minY, e.bounds.minY);
      bounds.maxX = Math.max(bounds.maxX, e.bounds.maxX); bounds.maxY = Math.max(bounds.maxY, e.bounds.maxY);
      const p = envelopePath(e);
      if (path && p) path.addPath(p); else path = null;
    }
    return { env: { outline, maxBreadth, bounds }, path };
  };
  /** The envelopes of run `id`'s shown files, one per stretch of consecutive ones (a still's partly shown run),
   *  made once per set of files. `parts`: each stretch's own envelope (a frond's hull is made over them). */
  const partialRunEnv = (id: string, pitch: number, m: Uint8Array): { key: string; env: Envelope | null; path: Path2D | null; parts: Envelope[] } => {
    const key = shownKey(m);
    const had = stillEnvs.get(id);
    if (had && had.key === key && had.parts) return had as { key: string; env: Envelope | null; path: Path2D | null; parts: Envelope[] };
    const inp = envelopeByRun.get(id)?.inp;
    const parts: Envelope[] = [];
    for (const part of inp ? partialEnvelopeInputs(inp, m, pitch) : []) {
      const env = buildEnvelope(part);
      if (env) parts.push(env);
    }
    const made = { key, ...unionEnvs(parts), parts };
    stillEnvs.set(id, made);
    return made;
  };
  /** A still's partly shown frond: its hull made again over its shown files (null: shown whole), one hull per
   *  group of shown pieces (a member run's stretch of shown files, a whole member run, a lone lief) that meet
   *  along the hull's axis, so the files not shown yet between them stay uncovered. */
  const partialHull = (c: CompoundLeaf & { runBranchIds: string[] }): { env: Envelope | null; path: Path2D | null } | null => {
    const mask = stillMask;
    if (!mask) return null;
    const parts: string[] = [];
    let whole = true;
    const state: (Uint8Array | 0 | 1)[] = [];
    for (let i = 0; i < c.runIds.length; i++) {
      const id = c.runIds[i]!;
      if (hiddenBranchIds.has(c.runBranchIds[i]!) || hiddenBlockIds.has(id)) { whole = false; parts.push("-"); state.push(0); continue; }
      const m = mask.runShown.get(id);
      if (m) { whole = false; parts.push(shownKey(m)); state.push(m); continue; }
      parts.push("+"); state.push(1);
    }
    for (const l of c.lone) {
      const on = !hiddenBlockIds.has(l.id);
      if (!on) whole = false;
      parts.push(on ? "+" : "-");
    }
    if (whole) return null;
    const key = parts.join("|"), cid = `c:${c.rootBranchId}`;
    const had = stillEnvs.get(cid);
    if (had && had.key === key) return had;
    // The pieces, each with its stretch along the hull's axis.
    const ax = c.axis.x1 - c.axis.x0, ay = c.axis.y1 - c.axis.y0, al = Math.hypot(ax, ay) || 1;
    const ux = ax / al, uy = ay / al;
    const pieces: { lo: number; hi: number; pts: [number, number][] }[] = [];
    const piece = (pts: [number, number][]): void => {
      if (pts.length === 0) return;
      let lo = Infinity, hi = -Infinity;
      for (const [x, y] of pts) { const t = (x - c.axis.x0) * ux + (y - c.axis.y0) * uy; if (t < lo) lo = t; if (t > hi) hi = t; }
      pieces.push({ lo, hi, pts });
    };
    const ofOutline = (o: number[] | undefined): [number, number][] => {
      const pts: [number, number][] = [];
      if (o) for (let i = 0; i + 1 < o.length; i += 2) pts.push([o[i]!, o[i + 1]!]);
      return pts;
    };
    for (let i = 0; i < c.runIds.length; i++) {
      const id = c.runIds[i]!, st = state[i]!;
      if (st === 0) continue;
      if (st === 1) { piece(ofOutline(envelopeByRun.get(id)?.env.outline)); continue; }
      const e = runTable?.byRunId.get(id);
      if (e) for (const env of partialRunEnv(id, e.pitchWorld, st).parts) piece(ofOutline(env.outline));
    }
    for (const l of c.lone) if (!hiddenBlockIds.has(l.id)) piece([...l.points]);
    pieces.sort((a, b) => a.lo - b.lo);
    const hulls: Envelope[] = [];
    let group: [number, number][] = [], reach = -Infinity;
    const close = (): void => { if (group.length > 0) { const h = c.rebuild(group); if (h) hulls.push(h); } group = []; };
    for (const p of pieces) {
      if (p.lo > reach) close();
      for (const q of p.pts) group.push(q);
      reach = Math.max(reach, p.hi);
    }
    close();
    const made = { key, ...unionEnvs(hulls) };
    stillEnvs.set(cid, made);
    return made;
  };
  /** A folder title a still's mask draws no text for: its ray and lift tether go too (no line to nothing). */
  const titleOff = (lp: { kind?: "lief" | "meristem" | undefined; blockId: string }): boolean =>
    lp.kind === "meristem" && stillMask?.textOf !== undefined && !stillMask.textOf(lp);
  /** A still's partly shown filled run: whether its filled file `blockId` is shown; null when the run is whole. */
  const filledShown = (fr: FilledRun): ((blockId: string) => boolean) | null => {
    if (!stillMask) return null;
    // A run hidden whole is filled as in the whole coral (its files are placed as ghosts), but shows nothing.
    if (hiddenBlockIds.has(fr.entry.run.id) || hiddenBranchIds.has(fr.entry.branchId)) return () => false;
    const m = stillMask.runShown.get(fr.entry.run.id);
    if (!m) return null;
    const base = Number(fr.entry.run.id.slice("blk_".length));
    // A filled file's lief is blk_(base + 2k + 1): its folder's file index is k + 1.
    return (blockId) => m[(Number(blockId.slice("blk_".length)) - base - 1) / 2 + 1] === 1;
  };
  // Compound leaves (one per fronded folder) and, per frame, each member run's
  // and pseudo-branch's detail g (Plan 7b1, frond spec §6.2).
  // Each leaf carries its members' branch ids (parallel to runIds) for the
  // per-run hidden test. The detail maps are reused across frames.
  let compoundLeaves: (CompoundLeaf & { path: Path2D | null; runBranchIds: string[]; liefPx: number })[] = [];
  const detailByRun = new Map<string, number>();
  const detailByBranch = new Map<string, number>();
  // Frond pseudo-branch ids of the current plant (envelope tint).
  let frondBranchIds = new Set(plant.branches.filter((b) => b.frond).map((b) => b.id));
  // Span labels grouped by the stem they depart from, and the plan for the
  // current scale (cap + thinning), shared by the draw pass and hitTest.
  let spanGroups: SpanGroup[] = spanGroupsFor(plant);
  let spanPlan: Map<string, SpanLabelPlan> = new Map();
  // The plant the run state belongs to: a same-plant rebuild (setNodeMetadata)
  // keeps the hysteresis set, so a camera sitting in the 5–6 px margin keeps
  // its runs selected.
  let runsPlant: Plant | null = null;
  // The hover grid over the run spans (fileNear).
  let runGrid: UniformGrid | null = null;
  let runGridFor: RunTable | null = null;
  const runQueryOut: number[] = [];
  const runGridOf = (table: RunTable): UniformGrid | null => {
    if (runGridFor === table) return runGrid;
    runGridFor = table;
    const entries = table.entries;
    // Padded by the run's wood (its files sit off the centreline, alternating sides).
    return (runGrid = UniformGrid.build(entries.length, (i, emit) => {
      const sp = entries[i]!.span, o = entries[i]!.run.runWoodHalf ?? 0;
      emit(sp.min.x - o, sp.min.y - o, sp.max.x + o, sp.max.y + o);
    }));
  };
  const rebuildRuns = (p: Plant): void => runSteps(rebuildRunsSteps(p));
  // rebuildRuns in steps: the envelopes, a few hundred runs at a time.
  const rebuildRunsSteps = function* (p: Plant): Steps<void> {
    cancelWarm?.(); cancelWarm = null; warmJob = null;
    fileMake = null; fileWindows.clear();
    fillCache?.clear();
    runTable = buildRunTable(p);
    runGrid = null; runGridFor = null; // built on the first fileNear (runGridOf)
    fillCache = null;
    if (p !== runsPlant) prevFilled = new Set();
    runsPlant = p;
    lastFill = new Map();
    lastFilledRuns = [];
    settleBuilt = [];
    settlePinned = new Set();
    envSprites.clear();
    bandsMemo.clear();
    stillEnvs.clear();
    // labelParams is current: setPlant / setNodeMetadata collect it first.
    envelopeByRun = runTable && styling.leaf.enabled
      ? yield* envelopesForSteps(p, runTable, labelParams, styling, currentOpts.runFiles, measure, currentOpts.still === true)
      : new Map();
    yield;
    typesByRun = new Map();
    liefPxByRun = new Map();
    if (runTable && styling.leaf.enabled) {
      const lpById = new Map(labelParams.map((lp) => [lp.blockId, lp]));
      const worldPx = styling.basalMag * Math.max(1, styling.liefMaxLift || 1);
      for (const e of runTable.entries) {
        // The cheapest correct source: the folder's files in run order. Without
        // a RunFileIndex, the run's two endpoints.
        const files = currentOpts.runFiles?.get(e.folderId);
        const ends = e.endpointIds.map((id) => lpById.get(id)).filter((x): x is LabelParams => x !== undefined);
        typesByRun.set(e.run.id, files ? files.map((f) => fileTypeOf(realNameOf(f))) : ends.map((lp) => lp.fileType ?? "notes"));
        if (ends[0]) liefPxByRun.set(e.run.id, ends[0].intrinsicFontSize * worldPx);
      }
    }
    yield;
    if (runTable && styling.leaf.enabled) {
      const members = runTable.entries.map((e) => ({ runId: e.run.id, branchId: e.branchId }));
      const branchOfRun = new Map(members.map((m) => [m.runId, m.branchId]));
      compoundLeaves = compoundLeavesFor(p, members, envelopeByRun, typesByRun, frondHullOf(styling)).map((c) => ({
        ...c, path: envelopePath(c.env), runBranchIds: c.runIds.map((id) => branchOfRun.get(id)!),
        liefPx: Math.max(0, ...c.runIds.map((id) => liefPxByRun.get(id) ?? 0)),
      }));
    } else {
      compoundLeaves = [];
    }
    if (!runTable) return;
    // The fill inputs (label / ray / projection ctx, fan info, label basis) are
    // built on the first cache miss, not here: a plant that is never zoomed
    // into far enough to fill pays nothing for them at mount or rebuild. The
    // inputs are snapshotted now, so a late build sees this rebuild's state.
    const proj = currentProjConfigById;
    const meristemLabels = currentMeristemLabelById;
    const boosted = currentBoostedBranchIds;
    const opts = currentOpts;
    let make: ReturnType<typeof filledRunFactory> | null = null;
    const build = (): ReturnType<typeof filledRunFactory> => {
      if (make) return make;
      litStats.factoryBuilds++;
      if (fileMake === lazyMake) { warmJob = null; cancelWarm?.(); cancelWarm = null; } // built: nothing left to warm
      return (make = filledRunFactory({
        plant: p,
        runFiles: opts.runFiles,
        labelBasisByRun: runLabelBasisByRun(p),
        projectionConfigForFilled: opts.projectionConfigForFilled?.(p),
        ...filledParamsFns(
          makeLabelParamsCtx(p, styling, proj, meristemLabels, boosted),
          makeRayParamsCtx(p, styling, proj),
        ),
      }));
    };
    const lazyMake: ReturnType<typeof filledRunFactory> = (e, w) => build()(e, w);
    fileMake = lazyMake;
    fillCache = new FillCache(styling.liefRuns.cacheRuns, lazyMake, runTable);
    // The warm: build the factory and fill one file of one run, which also
    // builds its lazy plant index and label/ray contexts (most of the cost).
    // Armed by the first settle that draws an envelope in view (see redraw).
    const first = runTable.entries[0];
    if (opts.warmFiles && first) warmJob = () => { cancelWarm = null; if (!destroyed) build()(first, { k0: 0, k1: 1 }); };
  };
  yield* rebuildRunsSteps(plant);
  yield;
  /** Owning branch of a block or filled file (I-11: filled ids aren't plant blocks). */
  const branchOf = (blockId: string): string | undefined => {
    const b = blockBranchId.get(blockId);
    if (b !== undefined || !runTable) return b;
    const runId = runTable.byFilledId.get(blockId);
    return runId === undefined ? undefined : runTable.byRunId.get(runId)?.branchId;
  };
  /** A light item's leaf and box (resolved once per redraw, cached on the
   *  entry) and its distance from the canvas point (sx, sy). */
  const resolveNear = (entry: LeafItemEntry, sx: number, sy: number): { leaf: Leaf | null; d: number } => {
    const it = entry.it;
    let res = entry.res;
    if (!res) {
      litStats.resolves++;
      const leafless = leaflessLabel(it.lp.kind);
      const px = it.px;
      const leaf = leafless ? null : (leafPlacement(it.lp, px, styling.leaf, measure, styling.look, picOf(it.lp, px, false))?.leaf ?? null);
      res = entry.res = { leaf, box: leaf ? leafBounds(leaf) : labelTextBox(it.lp, it.fontPx, measure(it.lp)) };
    }
    const { leaf, box } = res;
    const lx = sx - it.sx, ly = sy - it.sy;
    const dx = Math.max(box.minX - lx, 0, lx - box.maxX), dy = Math.max(box.minY - ly, 0, ly - box.maxY);
    return { leaf, d: Math.hypot(dx, dy) };
  };
  /** A folder item's name is drawn readable: not culled, allowed by the
   *  placement, above the folder text floor. */
  const folderNameShown = (it: LeafLabel): boolean =>
    !it.culled && it.textAllowed && leafLadder(it.px, styling.leaf, "meristem").text > 0;
  /** The branch light's per-redraw indexes (built once per redraw, on demand). */
  const branchIdx = (): NonNullable<typeof lastBranchIdx> => {
    if (lastBranchIdx) return lastBranchIdx;
    const made = new Map<string, LeafItemEntry>();
    // A folder the light can take: drawn at full fill (not fading out).
    const takes = (entry: LeafItemEntry): boolean => entry.fileAlpha >= 0.99 && entry.it.alpha > 0 && entry.it.px > 0;
    for (const entry of lastLeafItems) {
      const it = entry.it;
      if (it.lp.kind === "meristem" && !made.has(it.lp.branchId) && takes(entry)) made.set(it.lp.branchId, entry);
    }
    // The tiny folder names, by branch: an item is made only for the branch asked.
    const tiny = new Map<string, TinyLabel>();
    // (The notes grow after the frame, as skipped groups are noted: indexed up to here.)
    let indexed = 0;
    const indexTiny = (): void => {
      for (; indexed < tinyCount; indexed++) {
        const t = tinyPool[indexed]!;
        if (t.lp.kind === "meristem" && t.entry === undefined && t.px > 0 && t.fileAlpha >= 0.99 && !tiny.has(t.lp.branchId)) tiny.set(t.lp.branchId, t);
      }
    };
    indexTiny();
    const get = (branchId: string): LeafItemEntry | undefined => {
      const hit = made.get(branchId);
      if (hit) return hit;
      // Its folder names were skipped by the frame: noted now.
      const g = folderGroupOfBranch.get(branchId);
      if (g !== undefined && groupVerdict[g] === 1 && tinyExpand) {
        groupVerdict[g] = 3;
        groupSkipStats.noted++;
        tinyExpand(g);
      }
      indexTiny();
      const t = tiny.get(branchId);
      if (!t || !tinyMake) return undefined;
      tiny.delete(branchId);
      const entry = t.entry ?? (t.entry = tinyMake(t));
      if (!lastLeafItems.includes(entry)) lastLeafItems.push(entry);
      if (!takes(entry)) return undefined;
      made.set(branchId, entry);
      return entry;
    };
    return (lastBranchIdx = { folder: { get, has: (branchId: string) => get(branchId) !== undefined } });
  };
  /** Each stem's drawn width (screen px, by stemCache index) at the last
   *  redraw, and the widest "on the branch" reach (built once per redraw). */
  const stemWidths = (): NonNullable<typeof lastStemW> => {
    if (lastStemW) return lastStemW;
    const widthFn = currentOpts.stemWidthForBranch;
    const widthPx: number[] = new Array(stemCache.length);
    let maxReachPx = 0;
    for (let i = 0; i < stemCache.length; i++) {
      const w = widthFn ? widthFn(stemCache[i]!.branchId) : 0;
      const px = stemScreenWidth(w > 0 ? w : 1, lastScale, styling.v2Stem);
      widthPx[i] = px;
      maxReachPx = Math.max(maxReachPx, px / 2 + STEM_HOVER_MARGIN_PX + STEM_HOVER_EXIT_PX);
    }
    return (lastStemW = { widthPx, maxReachPx });
  };
  /** promotedBranchAt on a plant with wood: the hit area is the wood's real
   *  shape. Per branch, the nearest centreline segment by EDGE distance (the
   *  distance to the centreline less the local half-width, halfAt at the
   *  segment's foot, flare included); the cursor is on the branch within
   *  STEM_HOVER_MARGIN_PX of that edge (STEM_HOVER_EXIT_PX more for `held`).
   *  Only branches the cursor is on are passed to branchToLight, so thick
   *  wood under the cursor is never shadowed by a thin twig whose centreline
   *  happens to be nearer; among them the nearer centreline decides, as before.
   *  The StemHit's widthPx is the wood's full on-screen width at the hit point,
   *  so branchToLight's reach (widthPx / 2 + margin) is the same edge test.
   *  With `stemsIn`, also each branch whose wood is within radiusPx of the
   *  cursor (d: the edge distance, 0 inside), carrying the outline to fill. */
  const woodBranchAt = (pw: PlantWood, sx: number, sy: number, radiusPx: number, stemsIn?: LightTarget[], held?: string | null): string | null => {
    const s = lastScale;
    const wx = (sx - lastTxc) / s, wy = (sy - lastTyc) / s;
    const reachPx = Math.max(stemsIn ? radiusPx : 0, STEM_HOVER_MARGIN_PX + STEM_HOVER_EXIT_PX);
    // Grid boxes hold the wood, so the query box need only reach the slack.
    const rw = reachPx / s;
    const qr = rw * (1 + 1e-9) + 1e-9;
    const wh = woodHoverOf(pw);
    const near = gridOn && wh.grid ? wh.grid.query(wx - qr, wy - qr, wx + qr, wy + qr, stemQueryOut) : null;
    const nCand = near ? near.length : stemCache.length;
    const hits: StemHit[] = [];
    for (let c = 0; c < nCand; c++) {
      const i = near ? near[c]! : c;
      const sc = stemCache[i]!, wb = pw.branches[i]!, bx = wb.bounds;
      if (wx < bx.min.x - rw || wx > bx.max.x + rw || wy < bx.min.y - rw || wy > bx.max.y + rw) continue;
      if (hiddenBranchIds.has(sc.branchId) || (detailByBranch.get(sc.branchId) ?? 1) <= 0.001) continue;
      if (woodSubtreeCulled(plant.branches[i]!, s, styling.wood.cullPx)) continue; // not drawn: not hit
      const p = sc.pts, h = wh.halves[i]!;
      let bestE = Infinity, bestD = 0, bestH = 0;
      for (let j = 2; j < p.length; j += 2) {
        const ax = p[j - 2]!, ay = p[j - 1]!, dx = p[j]! - ax, dy = p[j + 1]! - ay;
        const len2 = dx * dx + dy * dy;
        const k = len2 > 0 ? Math.min(1, Math.max(0, ((wx - ax) * dx + (wy - ay) * dy) / len2)) : 0;
        const d = Math.hypot(wx - (ax + k * dx), wy - (ay + k * dy));
        const hk = h[j / 2 - 1]! + k * (h[j / 2]! - h[j / 2 - 1]!);
        if (d - hk < bestE) { bestE = d - hk; bestD = d; bestH = hk; }
      }
      const ePx = bestE * s, widthPx = 2 * bestH * s;
      if (ePx <= STEM_HOVER_MARGIN_PX + (sc.branchId === held ? STEM_HOVER_EXIT_PX : 0)) hits.push({ branchId: sc.branchId, d: bestD * s, widthPx });
      if (stemsIn && ePx < radiusPx) stemsIn.push({ kind: "stem", id: sc.branchId, d: Math.max(0, ePx), path: sc.path, widthPx, wood: pickLod(wb, s) });
    }
    if (hits.length === 0) return null;
    const idx = branchIdx();
    return branchToLight(hits, (b) => idx.folder.has(b), held);
  };
  /** The whole-branch light target (spec 2026-10-28 §3) for `branchId`: its own
   *  wood at the drawn level of detail (never its children's), or null where the
   *  branch has no wood, is hidden or is not drawn. */
  let wholeIdxFor: PlantWood | null = null;
  let wholeIdx = new Map<string, number>();
  const wholeStemOf = (branchId: string): LightStemTarget | null => {
    const pw = plantWoodNow;
    if (!pw || !(lastScale > 0)) return null;
    if (wholeIdxFor !== pw) { wholeIdxFor = pw; wholeIdx = new Map(pw.branches.map((w, i) => [w.branchId, i])); }
    const i = wholeIdx.get(branchId);
    const sc = i === undefined ? undefined : stemCache[i];
    const wb = i === undefined ? undefined : pw.branches[i];
    if (i === undefined || !sc || sc.branchId !== branchId || !wb || wb.branchId !== branchId) return null;
    if (hiddenBranchIds.has(branchId) || (detailByBranch.get(branchId) ?? 1) <= 0.001) return null;
    if (woodSubtreeCulled(plant.branches[i]!, lastScale, styling.wood.cullPx)) return null;
    return { kind: "stem", id: `whole:${branchId}`, branchId, whole: true, d: 0, path: sc.path, widthPx: 0, wood: pickLod(wb, lastScale) };
  };
  /** heldStemOf: by branch id, the stemCache index (rebuilt with stemCache),
   *  and each asked stem's screen polyline for the redraw it was made at. */
  let stemIdxFor: StemCache[] | null = null;
  let stemIdx = new Map<string, number>();
  const heldStems = new Map<string, { scale: number; txc: number; tyc: number; wood: PlantWood | null; stem: { pts: [number, number][]; widthPx: number } }>();
  const heldStemOf = (blockId: string): { pts: [number, number][]; widthPx: number } | null => {
    if (!(lastScale > 0)) return null;
    const block = blockByIdOf(plant).get(blockId);
    if (!block || block.kind !== "meristem") return null;
    if (stemIdxFor !== stemCache) { stemIdxFor = stemCache; stemIdx = new Map(stemCache.map((sc, i) => [sc.branchId, i])); heldStems.clear(); }
    const i = stemIdx.get(block.branchId);
    const sc = i === undefined ? undefined : stemCache[i];
    const br = i === undefined ? undefined : plant.branches[i];
    if (i === undefined || !sc || !br || br.id !== block.branchId || br.parentBranchId === null) return null;
    if (hiddenBranchIds.has(br.id) || (detailByBranch.get(br.id) ?? 1) <= 0.001) return null;
    const pw = plantWoodNow;
    if (pw && woodSubtreeCulled(br, lastScale, styling.wood.cullPx)) return null;
    // The same redraw: the same polyline (no array per pulse frame).
    const hit = heldStems.get(br.id);
    if (hit && hit.scale === lastScale && hit.txc === lastTxc && hit.tyc === lastTyc && hit.wood === pw) return hit.stem;
    let widthPx: number;
    if (pw) {
      const h = woodHoverOf(pw).halves[i]!;
      let sum = 0;
      for (let j = 0; j < h.length; j++) sum += h[j]!;
      widthPx = h.length > 0 ? (2 * sum / h.length) * lastScale : 0;
    } else widthPx = stemWidths().widthPx[i]!;
    const p = sc.pts, pts: [number, number][] = [];
    for (let j = 0; j + 1 < p.length; j += 2) pts.push([p[j]! * lastScale + lastTxc, p[j + 1]! * lastScale + lastTyc]);
    const stem = { pts, widthPx };
    // Only the few held or hovered folders are asked: a small map, emptied when it grows.
    if (heldStems.size > 32) heldStems.clear();
    heldStems.set(br.id, { scale: lastScale, txc: lastTxc, tyc: lastTyc, wood: pw, stem });
    return stem;
  };
  /** The one stem scan (light and click): every drawn stem within reach of
   *  the canvas point (sx, sy), as StemHits for branchToLight; with `stemsIn`,
   *  also each stem within radiusPx as a light target. `held` (the branch the
   *  light promotes now) keeps its reach STEM_HOVER_EXIT_PX wider. Returns the
   *  branch whose folder the cursor lights (and a click selects), or null. */
  const promotedBranchAt = (sx: number, sy: number, radiusPx: number, stemsIn?: LightTarget[], held?: string | null): string | null => {
    if (!(lastScale > 0) || stemCache.length === 0) return null;
    if (plantWoodNow) return woodBranchAt(plantWoodNow, sx, sy, radiusPx, stemsIn, held);
    const { widthPx, maxReachPx } = stemWidths();
    const wx = (sx - lastTxc) / lastScale, wy = (sy - lastTyc) / lastScale;
    // Any stem nearer than an in-reach one lies within maxReachPx, so the
    // nearest-centreline rule sees every stem it must.
    const reachPx = Math.max(stemsIn ? radiusPx : 0, maxReachPx);
    const rw = reachPx / lastScale;
    const hits: StemHit[] = [];
    // Only the stems with a segment near the cursor (spatial-grid.ts; null:
    // the reach spans too much of the plant — every stem, as before).
    const qr = rw * (1 + 1e-9) + 1e-9;
    const sg = gridOn ? stemGridOf() : null;
    const near = sg ? sg.query(wx - qr, wy - qr, wx + qr, wy + qr, stemQueryOut) : null;
    const nCand = near ? near.length : stemCache.length;
    for (let c = 0; c < nCand; c++) {
      const i = near ? near[c]! : c;
      const sc = stemCache[i]!;
      if (wx < sc.minX - rw || wx > sc.maxX + rw || wy < sc.minY - rw || wy > sc.maxY + rw) continue;
      if (hiddenBranchIds.has(sc.branchId) || (detailByBranch.get(sc.branchId) ?? 1) <= 0.001) continue;
      const p = sc.pts;
      let best = Infinity;
      for (let j = 2; j < p.length; j += 2) best = Math.min(best, segDist(wx, wy, p[j - 2]!, p[j - 1]!, p[j]!, p[j + 1]!));
      const d = best * lastScale;
      if (d < maxReachPx) hits.push({ branchId: sc.branchId, d, widthPx: widthPx[i]! });
      if (stemsIn && d < radiusPx) stemsIn.push({ kind: "stem", id: sc.branchId, d, path: sc.path, widthPx: widthPx[i]! });
    }
    if (hits.length === 0) return null;
    const idx = branchIdx();
    return branchToLight(hits, (b) => idx.folder.has(b), held);
  };
  /** The click rule for one label (real, or a filled run's file — its
   *  decision is the run's), shared by hitTest and the light (drawnLabelAt):
   *  the target is the label's TEXT box (labelTextBox, the draw pass's one
   *  width source) or its leaf, plus a meristem's node dot. A bare lief block
   *  on a stem is not a target — only its painted label is. Folds the hit into
   *  `acc` (leaf hits by paint priority then centre distance; node hits by distance).
   *  `pad`: the slack around the leaf or text box (HIT_PAD_PX; the light's
   *  held lens adds LENS_EXIT_PX). Returns whether the label had a leaf or
   *  text-box target at all (false: not shown, or no shape to hit). */
  const hitLabel = (lp: LabelParams, worldX: number, worldY: number, acc: LabelHitAcc, pad = HIT_PAD_PX): boolean => {
    const s = acc.s;
    const decision = lastDecisions.get(lp.decisionKey ?? lp.blockId);
    // Only hit-test blocks that were shown in the last frame.
    if (!decision || !decision.show) return false;
    // A lief run's endpoint is hidden while its run is unfilled.
    if (endpointFill(lp.blockId, lastFill) <= 0) return false;

    // Click position relative to the label anchor, in screen px — the
    // anchor carries the same screen-space lift the draw pass applied.
    const weight = decision.weight;
    const attention = decision.attention;
    const hitSized = sizedSelected(lp.blockId);
    const hitSpan = lp.frond === true && !hitSized ? spanPlan.get(lp.branchId) : undefined;
    // The draw pass drops a thinned span (a selected label is never dropped)
    // when no placement pass culls it.
    if (hitSpan?.thinned && !styling.labelLayers.enabled && !selectedBlockIds.has(lp.blockId)) return false;
    const hitFont = drawFontPxOf(lp, decision, hitSized, weight, attention);
    const hitLift = meristemLiftPx(
      lp.kind,
      hitSpan ? Math.max(1, Math.min(hitFont, Math.round(hitSpan.capPx))) : hitFont,
      weight,
      styling.projection.meristemLiftEm,
    );
    // ...and the placement's drawn shift (spec §7.3: clicks follow the drawn label).
    const shifted = lastLayerDrawn.get(lp.blockId);
    const relX = (worldX - lp.anchorX) * s - Math.cos(lp.sunAz) * hitLift - (shifted?.dx ?? 0);
    const relY = (worldY - lp.anchorY) * s - Math.sin(lp.sunAz) * hitLift - (shifted?.dy ?? 0);

    // Leaf mode (desktop): the leaf is the click target — the same
    // geometry the draw pass paints, at every zoom; a leaf under 1 px is
    // not a target. A meristem's node stays hittable (the folder).
    const px = Math.min(drawPxOf(lp, decision, hitSized, weight, attention), hitSpan ? hitSpan.capPx : Infinity);
    // A folder (no lief): its text box at its inherited anchor is
    // the target while its text shows (ranked as a leaf hit — same
    // paint order); no leaf.
    const bare = leaflessLabel(lp.kind);
    // A text-only folder is clickable only while its name is drawn: not
    // culled and above its text floor (only what you see is selectable).
    const shown = bare && !shifted?.culled && leafLadder(px, styling.leaf, "meristem").text > 0;
    // relX/relY are relative to the (lifted) ray end; the leaf is placed
    // relative to the moved text anchor (R1).
    const place = bare ? null : leafPlacement(lp, px, styling.leaf, measure, styling.look, picOf(lp, px, false));
    const leaf = place?.leaf;
    const lx = relX - (place ? place.textDx : 0), ly = relY - (place ? place.textDy : 0);
    const box = shown ? labelTextBox(lp, px, measure(lp)) : null;
    const shaped = (!!box && box.maxX > box.minX) || (!!leaf && leaf.L >= 1);
    const boxHit = !!box && box.maxX > box.minX &&
      lx >= box.minX - pad && lx <= box.maxX + pad && ly >= box.minY - pad && ly <= box.maxY + pad;
    const leafHit = boxHit || (!!leaf && leaf.L >= 1 && pointInLeaf(leaf, lx, ly, pad));
    let nodeDist = Infinity;
    let nodeHit = false;
    if (lp.kind === "meristem" && (!bare || shown)) {
      nodeDist = Math.hypot(lp.nodeX - worldX, lp.nodeY - worldY) * s;
      nodeHit = nodeDist <= Math.max(decision.targetPx * 0.5, 14);
    }
    if (!leafHit && !nodeHit) return shaped;
    if (leafHit) {
      // Leaf hits outrank node hits. Overlapping leaves resolve to the
      // one painted on top — higher priority, the paint pass's order;
      // only equal-priority leaves (e.g. sibling files) fall back to
      // the nearest centre.
      const key: PriorityKey = { id: "", kind: lp.kind, depth: lp.depth, weight };
      if (leaf?.shape === "picture") key.picture = true;
      const dist = box
        ? Math.hypot(lx - (box.minX + box.maxX) / 2, ly - (box.minY + box.maxY) / 2)
        : Math.hypot(lx - (leaf!.bx + (leaf!.dir * leaf!.L) / 2), ly - leaf!.by);
      const order = acc.leaf ? comparePriorityKey(key, acc.leaf.key) : -1;
      if (order < 0 || (order === 0 && dist < acc.leaf!.dist)) {
        acc.leaf = { id: lp.blockId, key, dist };
      }
      return true;
    }
    if (nodeDist < acc.nodeDist) {
      acc.nodeDist = nodeDist;
      acc.nodeId = lp.blockId;
    }
    return shaped;
  };
  /** Whether a label painted after folder `blockId`'s name (and so after its
   *  pips) is drawn at the world point: another label's leaf or text box under
   *  it, unpadded, that the paint order puts on top — selected labels paint
   *  last, then the higher priority (hitLabel's rule, the paint sort's keys).
   *  Text-less file liefs batch under every name, and folders outrank files,
   *  so only a selected file or a higher folder can cover a pip. */
  const labelPaintedOver = (blockId: string, worldX: number, worldY: number): boolean => {
    const own = labelParams.find((lp) => lp.blockId === blockId);
    if (!own) return false;
    const acc: LabelHitAcc = { s: lastScale, leaf: null, nodeId: null, nodeDist: Infinity };
    for (const lp of labelParams) if (lp.blockId !== blockId) hitLabel(lp, worldX, worldY, acc, 0);
    for (const { fr, fill: f } of lastFilledRuns) {
      if (hiddenBranchIds.has(fr.entry.branchId) || hiddenBlockIds.has(fr.entry.run.id)) continue;
      for (const lp of fr.labels) if (f > 0 || selectedBlockIds.has(lp.blockId)) hitLabel(lp, worldX, worldY, acc, 0);
    }
    const over = acc.leaf;
    if (!over) return false;
    const overSel = selectedBlockIds.has(over.id), ownSel = selectedBlockIds.has(blockId);
    if (overSel !== ownSel) return overSel;
    const ownKey: PriorityKey = { id: "", kind: own.kind, depth: own.depth, weight: lastDecisions.get(own.decisionKey ?? own.blockId)?.weight ?? 0 };
    return comparePriorityKey(over.key, ownKey) < 0;
  };
  /** Canvas px of a light item's hit box (lazy, once per redraw): its unit box
   *  scaled by every size hitTest may place it at (px, and fontPx for a text
   *  box), grown by HIT_PAD_PX + 1 px of rounding slack, so it holds every
   *  point hitLabel can hit. 0: never hit (zero size). */
  const hitBoxOf = (entry: LeafItemEntry): 0 | { x0: number; x1: number; y0: number; y1: number } => {
    if (entry.hb !== undefined) return entry.hb;
    const it = entry.it;
    if (!(it.px > 0)) return (entry.hb = 0);
    const leafless = leaflessLabel(it.lp.kind);
    const { u, fromLeaf } = unitBoxOf(it.lp, leafless);
    const ka = it.px;
    const kb = fromLeaf ? ka : it.fontPx;
    const g = HIT_PAD_PX + 1;
    return (entry.hb = {
      x0: it.sx + Math.min(ka * u.minX, kb * u.minX) - g, x1: it.sx + Math.max(ka * u.maxX, kb * u.maxX) + g,
      y0: it.sy + Math.min(ka * u.minY, kb * u.minY) - g, y1: it.sy + Math.max(ka * u.maxY, kb * u.maxY) + g,
    });
  };
  /** The drawn label a click at canvas point (sx, sy) of the last redraw
   *  takes (hitTest's own leaf/text rule, hitLabel), among `entries` — the
   *  items litNear found near the cursor, so the light can ask every frame
   *  without a pass over every label — or null. `pad`: hitLabel's slack. */
  const drawnLabelAt = (sx: number, sy: number, entries: readonly LeafItemEntry[], pad = HIT_PAD_PX): string | null => {
    if (!(lastScale > 0) || entries.length === 0) return null;
    const acc: LabelHitAcc = { s: lastScale, leaf: null, nodeId: null, nodeDist: Infinity };
    const wx = (sx - lastTxc) / lastScale, wy = (sy - lastTyc) / lastScale;
    const g = pad - HIT_PAD_PX;
    for (const entry of entries) {
      const hb = hitBoxOf(entry);
      if (hb === 0 || sx < hb.x0 - g || sx > hb.x1 + g || sy < hb.y0 - g || sy > hb.y1 + g) continue;
      litStats.lightHitChecks++;
      hitLabel(entry.it.lp, wx, wy, acc, pad);
    }
    return acc.leaf?.id ?? null;
  };
  /** The last redraw's light item for a block, or undefined. A label too small
   *  to paint was only noted: with `near` (the block's world position) its
   *  item is made as the light makes it near a cursor there. */
  const lightEntryOf = (blockId: string, near?: { x: number; y: number }): LeafItemEntry | undefined => {
    const find = (): LeafItemEntry | undefined => lastLeafItems.find((e) => e.it.lp.blockId === blockId);
    let entry = find();
    if (!entry && near && lastScale > 0) {
      tinyNear(near.x * lastScale + lastTxc, near.y * lastScale + lastTyc, styling.cursorLight.radiusPx);
      entry = find();
    }
    return entry;
  };
  /** A light item as a label target, `d` from the cursor: flagged undrawn when
   *  the draw pass culls its sub-pixel leaf (never glowed, still a lens candidate). */
  const labelTargetOf = (it: LeafLabel, leaf: Leaf | null, d: number): LightLabelTarget => {
    const t: LightLabelTarget = leaf && 2 * leaf.b < styling.leaf.cullSubPx
      ? { kind: "label", id: it.lp.blockId, d, item: it, leaf, undrawn: true }
      : { kind: "label", id: it.lp.blockId, d, item: it, leaf };
    // The pips the last redraw painted past this folder's name (agentPipsDrawn).
    const pips = agentPipsDrawn.get(it.lp.blockId)?.pips;
    if (pips && pips.length > 0) t.pips = pips;
    return t;
  };
  /** An envelope run that can be lit at all: filled, furled or faded runs are not. */
  const envelopeUsable = (e: RunEntry): boolean => {
    const id = e.run.id;
    if ((e.run.runCount ?? 0) <= 0 || (lastFill.get(id) ?? 0) >= 0.99) return false;
    if (hiddenBranchIds.has(e.branchId) || hiddenBlockIds.has(id)) return false;
    return (detailByRun.get(id) ?? 1) > 0.001;
  };
  /** Files k0 ≤ k < k1 of envelope run `e`, built by the filled-run factory
   *  (a small LRU of windows). */
  const envelopeWindow = (e: RunEntry, k0: number, k1: number): FilledRun => {
    const key = `${e.run.id}|${k0}|${k1}`;
    let fr = fileWindows.get(key);
    if (fr) { fileWindows.delete(key); } // true LRU: a hit is refreshed
    else {
      litStats.fileWindows++;
      fr = fileMake!(e, { k0, k1 });
      if (fileWindows.size >= 16) fileWindows.delete(fileWindows.keys().next().value!);
    }
    fileWindows.set(key, fr);
    return fr;
  };
  /** The 1-file window of a file still in a usable envelope run, by its block
   *  id; null when it is no such file. */
  const envelopeFileWindow = (blockId: string): FilledRun | null => {
    if (!runTable || !fileMake) return null;
    const runId = runIdOfBlock(runTable, blockId);
    const e = runId === undefined ? undefined : runTable.byRunId.get(runId);
    if (!e || !envelopeUsable(e)) return null;
    const k = (Number(blockId.slice(4)) - Number(e.run.id.slice(4)) - 1) / 2;
    if (!Number.isInteger(k) || k < 0 || k >= (e.run.runCount ?? 0)) return null;
    return envelopeWindow(e, k, k + 1);
  };
  /** An envelope file's light target, `d` from the cursor: its label params
   *  and its anchor (ray end) in the last redraw's canvas CSS px. */
  const fileTargetOf = (lp: LabelParams, d: number, under: boolean): LightFileTarget =>
    ({ kind: "file", id: lp.blockId, d, lp, ax: lp.anchorX * lastScale + lastTxc, ay: lp.anchorY * lastScale + lastTyc, ...(under ? { under: true as const } : {}) });
  /** Draw alpha of a real block: an endpoint lief of a lief run shows only as
   *  far as its run is filled (a selected one always fully); every other
   *  block is 1. */
  const endpointFill = (blockId: string, fill: ReadonlyMap<string, number>): number => {
    if (!runTable) return 1;
    const runId = runTable.byEndpointId.get(blockId);
    return runId === undefined || selectedBlockIds.has(blockId) ? 1 : (fill.get(runId) ?? 0);
  };
  // Per-index lookups, fixed while the plant's params, its block → branch map
  // and the run table are (each is replaced, never mutated): every ray's and
  // label's owning branch (branchOf) and lief-run endpoint run
  // (runTable.byEndpointId). The ray and label passes read them by index
  // instead of a Map lookup per item per redraw.
  let byIdxFor: { labels: LabelParams[]; rays: RayParams[]; bb: Map<string, string>; rt: RunTable | null } | null = null;
  let rayBranch: (string | undefined)[] = [];
  let rayEndRun: (string | undefined)[] = [];
  /** Each ray's size in world units: the larger of its length and its width. */
  let raySize = new Float64Array(0);
  /** Each label's ray (its block's), by labelParams index: a rayParams index, or −1. */
  let rayOfLabel = new Int32Array(0);
  let labelBranch: (string | undefined)[] = [];
  let labelEndRun: (string | undefined)[] = [];
  /** Each label's reach (world units, zoom-free): how far its lief's body can
   *  lie from its ray end (LIEF_REACH_ROOMS × its room); 0 for a label that is
   *  no counted file. `labelPic`: 1 for a file with a picture (hasPicture).
   *  The largest reach of any label, and of one with a picture. */
  let labelReach = new Float64Array(0);
  let labelPic = new Uint8Array(0);
  let maxLabelReach = 0, maxPicReach = 0;
  /** The largest reach of any run (runReach), and whether each run has a file
   *  with a picture (read on first use; for the run files it was read with). */
  let maxRunReach = 0;
  let endPicRuns = new Set<string>();
  let runPic = new Map<string, boolean>();
  let runPicFiles: unknown;
  const runHasPicture = (e: RunEntry): boolean => {
    const rf = currentOpts.runFiles;
    if (runPicFiles !== rf) { runPic = new Map(); runPicFiles = rf; }
    let has = runPic.get(e.run.id);
    if (has === undefined) {
      has = endPicRuns.has(e.run.id) || (rf?.get(e.folderId)?.some(blockHasPicture) ?? false);
      runPic.set(e.run.id, has);
    }
    return has;
  };
  const ensureByIdx = (): void => {
    if (byIdxFor !== null && byIdxFor.labels === labelParams && byIdxFor.rays === rayParams &&
        byIdxFor.bb === blockBranchId && byIdxFor.rt === runTable) return;
    byIdxFor = { labels: labelParams, rays: rayParams, bb: blockBranchId, rt: runTable };
    const rt = runTable;
    rayBranch = rayParams.map((rp) => branchOf(rp.blockId));
    rayEndRun = rayParams.map((rp) => rt?.byEndpointId.get(rp.blockId));
    raySize = new Float64Array(rayParams.length);
    for (let i = 0; i < rayParams.length; i++) {
      const rp = rayParams[i]!;
      raySize[i] = Math.max(Math.hypot(rp.x1 - rp.x0, rp.y1 - rp.y0), rp.w);
    }
    labelBranch = labelParams.map((lp) => branchOf(lp.blockId));
    labelEndRun = labelParams.map((lp) => rt?.byEndpointId.get(lp.blockId));
    const rooms = liefRooms(plant);
    labelReach = new Float64Array(labelParams.length);
    labelPic = new Uint8Array(labelParams.length);
    maxLabelReach = 0; maxPicReach = 0;
    if (rooms.size > 0) for (let i = 0; i < labelParams.length; i++) {
      const lp = labelParams[i]!;
      const room = lp.kind === "lief" ? rooms.get(lp.blockId) : undefined;
      if (room === undefined || !Number.isFinite(room)) continue;
      const r = (labelReach[i] = LIEF_REACH_ROOMS * room);
      if (r > maxLabelReach) maxLabelReach = r;
      if (hasPicture(lp)) { labelPic[i] = 1; if (r > maxPicReach) maxPicReach = r; }
    }
    maxRunReach = 0;
    endPicRuns = new Set();
    runPic = new Map();
    if (rt) {
      for (const e of rt.entries) maxRunReach = Math.max(maxRunReach, runReach(e));
      for (let i = 0; i < labelParams.length; i++) if (labelPic[i] === 1 && labelEndRun[i] !== undefined) endPicRuns.add(labelEndRun[i]!);
    }
    const rayIdx = new Map<string, number>();
    for (let i = 0; i < rayParams.length; i++) rayIdx.set(rayParams[i]!.blockId, i);
    rayOfLabel = new Int32Array(labelParams.length);
    for (let i = 0; i < labelParams.length; i++) rayOfLabel[i] = rayIdx.get(labelParams[i]!.blockId) ?? -1;
  };

  // Static stem geometry cache — rebuilt in setPlant, used in redraw.
  yield;
  let stemCache: StemCache[] = buildStemCache(plant, ctx, styling);
  yield;
  // The wood (woodblocks): built with the plant when it carries wood; null →
  // the stem pass draws it (a wood-off plant: non-desktop configs, tests).
  let plantWoodNow: PlantWood | null = yield* woodOfSteps(plant, styling.wood);
  yield;
  // The band shades (rim → core), rebuilt only when the ramp settings change.
  let woodShades: string[] = [];
  let woodShadesKey = "";
  const woodShadesOf = (w: WoodStyling): string[] => {
    const key = `${w.ramp.rim}|${w.ramp.core}|${w.bands}|${w.coreDarken}`;
    if (key !== woodShadesKey) { woodShadesKey = key; woodShades = woodRamp(w.ramp, w.bands, w.coreDarken); }
    return woodShades;
  };
  // Fronds' own shades (frond.ramp), the same band count; the wood's when absent.
  let frondShades: string[] = [];
  let frondShadesKey = "";
  const frondShadesOf = (w: WoodStyling, shades: string[]): string[] => {
    const r = styling.frond.ramp;
    if (!r) return shades;
    const key = `${r.rim}|${r.core}|${w.bands}|${w.coreDarken}`;
    if (key !== frondShadesKey) { frondShadesKey = key; frondShades = woodRamp(r, w.bands, w.coreDarken); }
    return frondShades.length === shades.length ? frondShades : shades;
  };
  // fileNear's arc projection: each branch's sampled centreline and arc length.
  let stemByBranch = new Map<string, StemCache>();
  let arcByBranch = new Map<string, number>();
  // The hover grid over the stems' centreline segments (promotedBranchAt).
  let stemGrid: UniformGrid | null = null;
  let stemGridFor: StemCache[] | null = null;
  const stemQueryOut: number[] = [];
  /** The stem grid for the current stemCache, built on first need: one box per
   *  run of STEM_GRID_RUN centreline segments (their AABB). */
  const STEM_GRID_RUN = 16;
  const stemGridOf = (): UniformGrid | null => {
    if (stemGridFor === stemCache) return stemGrid;
    stemGridFor = stemCache;
    const stems = stemCache;
    let nb = 0;
    for (const sc of stems) nb += Math.ceil(Math.max(0, sc.pts.length / 2 - 1) / STEM_GRID_RUN);
    const owner = new Int32Array(nb);
    const boxes = new Float64Array(4 * nb);
    let k = 0;
    for (let i = 0; i < stems.length; i++) {
      const q = stems[i]!.pts;
      const segs = q.length / 2 - 1;
      for (let s0 = 0; s0 < segs; s0 += STEM_GRID_RUN) {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        const e = Math.min(segs, s0 + STEM_GRID_RUN);
        for (let p = s0; p <= e; p++) {
          const x = q[2 * p]!, y = q[2 * p + 1]!;
          if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
        }
        owner[k] = i; boxes[4 * k] = a; boxes[4 * k + 1] = b; boxes[4 * k + 2] = c; boxes[4 * k + 3] = d; k++;
      }
    }
    return (stemGrid = UniformGrid.fromBoxes(stems.length, owner, boxes));
  };
  // The wood's hover data (woodBranchAt), for the current stemCache and wood:
  // each branch's half-width at its stemCache centreline samples (the same
  // t = s / arcLength the outline uses) and a grid over runs of STEM_GRID_RUN
  // segments, each box padded by the run's widest half-width (the wood).
  let woodHover: { halves: Float64Array[]; grid: UniformGrid | null } | null = null;
  let woodHoverFor: { stems: StemCache[]; wood: PlantWood } | null = null;
  const woodHoverOf = (pw: PlantWood): { halves: Float64Array[]; grid: UniformGrid | null } => {
    if (woodHover && woodHoverFor?.stems === stemCache && woodHoverFor.wood === pw) return woodHover;
    woodHoverFor = { stems: stemCache, wood: pw };
    const stems = stemCache;
    const halves = stems.map((sc, i) => {
      const wb = pw.branches[i]!, n = sc.pts.length / 2, h = new Float64Array(n);
      for (let j = 0; j < n; j++) h[j] = wb.halfAt(n > 1 ? (j / (n - 1)) * wb.lengthWorld : 0);
      return h;
    });
    let nb = 0;
    for (const sc of stems) nb += Math.ceil(Math.max(0, sc.pts.length / 2 - 1) / STEM_GRID_RUN);
    const owner = new Int32Array(nb);
    const boxes = new Float64Array(4 * nb);
    let k = 0;
    for (let i = 0; i < stems.length; i++) {
      const q = stems[i]!.pts, h = halves[i]!;
      const segs = q.length / 2 - 1;
      for (let s0 = 0; s0 < segs; s0 += STEM_GRID_RUN) {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity, r = 0;
        const e = Math.min(segs, s0 + STEM_GRID_RUN);
        for (let p = s0; p <= e; p++) {
          const x = q[2 * p]!, y = q[2 * p + 1]!;
          if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
          if (h[p]! > r) r = h[p]!;
        }
        owner[k] = i; boxes[4 * k] = a - r; boxes[4 * k + 1] = b - r; boxes[4 * k + 2] = c + r; boxes[4 * k + 3] = d + r; k++;
      }
    }
    return (woodHover = { halves, grid: UniformGrid.fromBoxes(stems.length, owner, boxes) });
  };
  const indexStems = (p: Plant): void => {
    stemByBranch = new Map(stemCache.map((sc) => [sc.branchId, sc]));
    arcByBranch = new Map(p.branches.map((b) => [b.id, b.arcLength]));
    stemGrid = null; // built on the first hover query (stemGridOf)
  };
  indexStems(plant);

  // DPR-aware resize. Size from the LAYOUT box (clientWidth/Height), NOT
  // getBoundingClientRect(): gBCR includes the composited motionLayer transform,
  // so a ResizeObserver firing mid-composite (seen in Obsidian pop-out windows)
  // reads a wildly transform-scaled size and corrupts the backing store. The
  // layout metrics are transform-independent, which also breaks the feedback
  // loop (stable size on every fire). The guard rejects degenerate (unlaid-out)
  // or absurd (corrupted) sizes outright.
  let hasPainted = false;
  const resize = (): void => {
    const size = backingStoreSize(canvas.clientWidth, canvas.clientHeight, pixelRatioNow());
    if (!size) return;
    // Unchanged backing store → nothing to do (re-assigning canvas.width would
    // also clear the bitmap). A DPR change at the same CSS size changes `size`.
    if (hasPainted && canvas.width === size.width && canvas.height === size.height) return;
    canvas.width = size.width;
    canvas.height = size.height;
    // A still is painted only when asked (its next drawStill paints at the new size).
    if (currentOpts.still === true) return;
    redraw(lastTx, lastTy, lastScale);
  };

  /** The wood pass (woodblocks spec, "The look", "Wide zoom", "Performance"):
   *  the branches parent-first, each subtree skipped in one check when off
   *  screen (its box with the wood) or under `wood.cullPx` on screen (its
   *  `Branch.bounds`) (an
   *  outermost too-small subtree leaves a one-device-pixel speck in its light
   *  colour). Every drawn branch appends its LOD's band polygons to one Path2D
   *  per (band, colour); each is filled once, rim bands first, so the cores
   *  lie over the rims. Band k takes ramp[k] for every branch; every band is
   *  a share of the width, so the ramp shows at every thickness. A branch only
   *  a few device px wide draws fewer bands, spread evenly over the ramp (one
   *  under ¾ px a ring: the rim). The glow: its two halo outlines, batched
   *  per colour, filled faint under all the wood. Fronds take the frond tint and an
   *  agent-tinted branch its tint on the light band. Branches drawn at an
   *  alpha (reveal, frond detail, the agent pulse) are rare: one batch per
   *  alpha, filled after the opaque wood. No strokes. */
  const drawWood = (
    pw: PlantWood, scale: number, dpr: number, txc: number, tyc: number,
    cullLeft: number, cullRight: number, cullTop: number, cullBot: number,
    revealing: boolean, now: number,
  ): void => {
    const W = styling.wood;
    const shades = woodShadesOf(W);
    const nShades = shades.length;
    if (nShades === 0) return;
    const frondLight = styling.frond.stem;
    const fShades = frondShadesOf(W, shades);
    const stemFloor = styling.frond.stemFloor ?? 0;
    type Layers = (Map<string, Path2D> | undefined)[];
    const opaque: Layers = new Array(nShades);
    const faded = new Map<number, Layers>();
    // A folder's frond stretch, in the frond's shades over its own wood.
    const opaqueOver: Layers = new Array(nShades);
    const fadedOver = new Map<number, Layers>();
    const specks = new Map<string, Path2D>();
    const glowOuter = new Map<string, Path2D>(), glowInner = new Map<string, Path2D>();
    const addGlow = (m: Map<string, Path2D>, colour: string, poly: Float64Array): void => {
      let p = m.get(colour);
      if (!p) m.set(colour, (p = new Path2D()));
      p.addPath(bandPath(poly));
    };
    /** Device pixels already specked, per colour: many tiny subtrees share one at the fit. */
    const speckedPx = new Map<string, Set<number>>();
    const add = (layers: Layers, k: number, colour: string, poly: Float64Array): void => {
      let m = layers[k];
      if (!m) layers[k] = m = new Map();
      let p = m.get(colour);
      if (!p) m.set(colour, (p = new Path2D()));
      p.addPath(bandPath(poly));
    };
    const s = scale * dpr; // device px per world unit
    const px = 1 / s;
    const cullPx = W.cullPx;
    // Stem names (spec §5): a branch qualifies when its widest wood could carry letters of nameMinPx.
    const nameMinW = W.names ? W.nameMinPx / STEM_NAME_OPTS.widthShare : Infinity;
    const branches = plant.branches;
    const stack = pw.roots.slice();
    while (stack.length > 0) {
      const i = stack.pop()!;
      const br = branches[i]!;
      const sb = br.bounds;
      const box = pw.subtreeBox;
      if (box[4 * i + 2]! < cullLeft || box[4 * i]! > cullRight || box[4 * i + 3]! < cullTop || box[4 * i + 1]! > cullBot) continue;
      const wb = pw.branches[i]!;
      const hidden = hiddenBranchIds.has(br.id);
      const g = Math.max(detailByBranch.get(br.id) ?? 1, stemFloor);
      const light = wb.frond ? frondLight : shades[0]!;
      if (woodSubtreeCulled(br, scale, cullPx)) {
        // Too small to see: the whole subtree goes, and leaves a speck (only
        // this outermost one: its descendants are never visited).
        if (W.specks && !hidden && g > 0.001 && wb.hasWood) {
          // Snapped to the device-pixel grid so the speck is one crisp pixel.
          const dx = Math.floor(((sb.min.x + sb.max.x) / 2) * s + txc * dpr);
          const dy = Math.floor(((sb.min.y + sb.max.y) / 2) * s + tyc * dpr);
          let done = speckedPx.get(light);
          if (!done) speckedPx.set(light, (done = new Set()));
          const key = dx * 1048576 + dy; // exact for |dy| < 2^20 device px (the canvas is far smaller)
          if (!done.has(key)) {
            done.add(key);
            let p = specks.get(light);
            if (!p) specks.set(light, (p = new Path2D()));
            p.rect((dx - txc * dpr) / s, (dy - tyc * dpr) / s, px, px);
          }
        }
        continue;
      }
      // Furled: the whole subtree is hidden with it.
      if (hidden) continue;
      const kids = pw.kids[i]!;
      for (let j = 0; j < kids.length; j++) stack.push(kids[j]!);
      // A frond pseudo-branch the compound leaf stands for.
      if (g <= 0.001) continue;
      const ob = wb.bounds;
      if (ob.max.x < cullLeft || ob.min.x > cullRight || ob.max.y < cullTop || ob.min.y > cullBot) continue;
      const lod = pickLod(wb, scale);
      const nAll = Math.min(lod.bands.length, nShades);
      if (nAll === 0) continue;
      // Bands this branch can show: each ring at least ¾ device px.
      const halfDev = wb.maxHalf * s;
      const nb = Math.max(1, Math.min(nAll, Math.floor(halfDev / 0.75)));
      const agent = stemColorsByBranchId.get(br.id);
      const a = (agent ? (agent.length > 1 ? 1 : pulseAlpha(br.id)) : 1) * (revealing ? revealAlpha(br.id, now) : 1) * g;
      let layers = opaque;
      if (a < 1) {
        let f = faded.get(a);
        if (!f) faded.set(a, (f = new Array(nShades)));
        layers = f;
      }
      // The stem floor candidates: stroked after placement (strokeStemFloors).
      // Skipped where even the tip is wider than the floor: the wood would hide it all.
      if (W.floorPx > 0 && 2 * wb.tipHalf * scale < W.floorPx) floorCands.push(i, a);
      if (!wb.frond && wb.forks.length > 0 && 2 * wb.maxHalf * scale >= nameMinW) nameCands.push(i, a);
      add(layers, 0, agent ? tintColor(agent) : light, lod.bands[0]!);
      for (let j = 1; j < nb; j++) {
        const k = Math.round((j * (nAll - 1)) / (nb - 1));
        add(layers, k, (wb.frond ? fShades : shades)[k]!, lod.bands[k]!);
      }
      if (wb.frondLod && !agent) {
        const fl = wb.frondLod(lod === wb.lod(0) ? 0 : lod === wb.lod(1) ? 1 : 2);
        let over = opaqueOver;
        if (a < 1) { let f = fadedOver.get(a); if (!f) fadedOver.set(a, (f = new Array(nShades))); over = f; }
        if (fl.bands.length > 0) add(over, 0, frondLight, fl.bands[0]!);
        for (let j = 1; j < nb && j < fl.bands.length; j++) {
          const k = Math.round((j * (nAll - 1)) / (nb - 1));
          if (fl.bands[k]) add(over, k, fShades[k]!, fl.bands[k]!);
        }
      }
      if (a === 1 && W.glow > 0 && lod.glow.length === 2 && halfDev * W.glowWidth >= 0.5) {
        addGlow(glowOuter, light, lod.glow[0]!);
        addGlow(glowInner, light, lod.glow[1]!);
      }
    }
    const fillLayers = (layers: Layers): void => {
      for (let k = 0; k < nShades; k++) {
        const m = layers[k];
        if (!m) continue;
        for (const [colour, p] of m) { ctx.fillStyle = colour; ctx.fill(p); }
      }
    };
    if (glowOuter.size > 0) {
      ctx.globalAlpha = W.glow / 2;
      for (const [colour, p] of glowOuter) { ctx.fillStyle = colour; ctx.fill(p); }
      for (const [colour, p] of glowInner) { ctx.fillStyle = colour; ctx.fill(p); }
    }
    ctx.globalAlpha = 1;
    fillLayers(opaque);
    fillLayers(opaqueOver);
    for (const [a, layers] of faded) { ctx.globalAlpha = a; fillLayers(layers); fillLayers(fadedOver.get(a) ?? []); }
    ctx.globalAlpha = 1;
    for (const [colour, p] of specks) { ctx.fillStyle = colour; ctx.fill(p); }
  };

  /** The wood pass's stem-name candidates: (branch index, wood alpha) pairs. */
  const nameCands: number[] = [];
  /** Branch id → its folder name (the meristem label), per labelParams build. */
  let stemNameOf: { from: LabelParams[]; names: Map<string, string> } | null = null;
  let stemNameInk: { shades: string[]; ground: string; color: string } | null = null;
  /** Folder names along thick stems (spec §5), drawn over the wood. The
   *  stretches (between forks, in canvas CSS px) are built only for the wood
   *  pass's candidates, sampled every ~4 px of screen arc. */
  const drawStemNamesPass = (pw: PlantWood, scale: number, dpr: number, txc: number, tyc: number, viewW: number, viewH: number): void => {
    const W = styling.wood;
    if (nameCands.length === 0 || !W.names || stillMask?.stemNames === false) return;
    if (stemNameOf?.from !== labelParams) {
      const names = new Map<string, string>();
      for (const lp of labelParams) if (lp.kind === "meristem" && lp.label) names.set(lp.branchId, lp.label);
      stemNameOf = { from: labelParams, names };
    }
    const names = stemNameOf.names;
    const stretches: StemStretch[] = [];
    const alphaOf = new Map<string, number>();
    for (let k = 0; k < nameCands.length; k += 2) {
      const wb = pw.branches[nameCands[k]!]!;
      if (!names.has(wb.branchId)) continue;
      alphaOf.set(wb.branchId, nameCands[k + 1]!);
      const forks = wb.forks;
      // Base → fork 1, fork → fork, each trimmed by the wood's full width at
      // its ends (the parent's wood at the base, the child's junction at a fork).
      for (let j = 0; j < forks.length; j++) {
        const a0 = j === 0 ? 0 : forks[j - 1]!, b0 = forks[j]!;
        const a = a0 + 2 * wb.halfAt(a0), b = b0 - 2 * wb.halfAt(b0);
        const lenPx = (b - a) * scale;
        if (!(lenPx > 2 * W.nameMinPx)) continue;
        // Off screen? A cheap look first, at the cached centreline samples spanning [a, b].
        const cp = stemCache[nameCands[k]!]!.pts, cLast = cp.length / 2 - 1, L = wb.lengthWorld || 1;
        const k0 = Math.max(0, Math.floor((a / L) * cLast)), k1 = Math.min(cLast, Math.ceil((b / L) * cLast));
        const pad = 2 * wb.maxHalf * scale + 1;
        let cx0 = Infinity, cx1 = -Infinity, cy0 = Infinity, cy1 = -Infinity;
        for (let q = k0; q <= k1; q++) {
          const x = cp[2 * q]! * scale + txc, y = cp[2 * q + 1]! * scale + tyc;
          if (x < cx0) cx0 = x; if (x > cx1) cx1 = x; if (y < cy0) cy0 = y; if (y > cy1) cy1 = y;
        }
        if (cx1 < -pad || cx0 > viewW + pad || cy1 < -pad || cy0 > viewH + pad) continue;
        const { pts, widthPx } = sampleStretch(a, b, scale, (sI, o) => {
          const c = wb.centre(sI);
          o.x = c.x * scale + txc; o.y = c.y * scale + tyc; o.w = 2 * wb.halfAt(sI) * scale;
        }, { w: viewW, h: viewH });
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, wMax = 0;
        for (let i = 0; i < widthPx.length; i++) {
          const x = pts[2 * i]!, y = pts[2 * i + 1]!, w = widthPx[i]!;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (w > wMax) wMax = w;
        }
        // Off screen, or too thin anywhere for letters: no stretch.
        if (x1 < -wMax || x0 > viewW + wMax || y1 < -wMax || y0 > viewH + wMax) continue;
        if (wMax < W.nameMinPx / STEM_NAME_OPTS.widthShare) continue;
        stretches.push({ branchId: wb.branchId, pts, widthPx });
      }
      // The last stretch (last fork → tip), where the files and name sit, is never built.
    }
    if (stretches.length === 0) return;
    const spec = labelFontSpec({ kind: "meristem" }, styling);
    const face = measure.face(spec);
    const unit = new Map<string, number>(); // a name's glyph-by-glyph length at 1 px
    const textWidthAt = (fontPx: number, id: string): number => {
      let u = unit.get(id);
      if (u === undefined) {
        u = 0;
        for (const g of names.get(id) ?? "") u += face(g, 1);
        unit.set(id, u);
      }
      return u * fontPx;
    };
    const placements = planStemNames(stretches, textWidthAt, { minPx: W.nameMinPx, ...STEM_NAME_OPTS, view: { w: viewW, h: viewH } });
    if (placements.length === 0) return;
    const shades = woodShadesOf(W);
    const ground = styling.background.color;
    if (stemNameInk?.shades !== shades || stemNameInk.ground !== ground) {
      stemNameInk = { shades, ground, color: stemNameColor(shades, ground) };
    }
    drawStemNames(ctx, placements, stretches, (id) => names.get(id), stemNameInk.color,
      { width: face, font: (px) => labelFontOf(spec, px) },
      { dpr, alpha: (id) => alphaOf.get(id) ?? 1, view: { w: viewW, h: viewH } });
  };

  /** The wood pass's stem-floor candidates: (stemCache index, wood alpha) pairs. */
  const floorCands: number[] = [];
  const floorNameAlpha = new Map<string, number>();
  /** The stem floor (spec §4): after placement, so a name it culled or faded
   *  gets no hairline. Stroked destination-over: beneath the wood and all else. */
  const strokeStemFloors = (scale: number, dpr: number, txc: number, tyc: number): void => {
    const floorPx = styling.wood.floorPx;
    if (floorCands.length === 0 || !(floorPx > 0)) return;
    const names = floorNameAlpha;
    names.clear();
    for (const { it } of lastLeafItems) {
      if (it.lp.kind !== "meristem") continue;
      const shown = it.culled !== true && it.textAllowed;
      const a = shown ? ladderText(it.px, styling.leaf, "meristem") * (it.textAlpha ?? 1) * Math.min(1, it.alpha) : 0;
      if (a > (names.get(it.lp.branchId) ?? 0)) names.set(it.lp.branchId, a);
    }
    const shades = woodShadesOf(styling.wood);
    if (shades.length === 0) return;
    ctx.save();
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, txc * dpr, tyc * dpr);
    ctx.globalCompositeOperation = "destination-over";
    ctx.lineWidth = floorPx / scale;
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    ctx.strokeStyle = shades[0]!;
    // One path per alpha (to 1/16), so the strokes are few however many stems there are.
    const byAlpha = new Map<number, Path2D>();
    for (let k = 0; k < floorCands.length; k += 2) {
      const sc = stemCache[floorCands[k]!]!;
      const a = stemFloorAlpha(names.get(sc.branchId) ?? 0, floorPx) * floorCands[k + 1]!;
      if (a <= 0) continue;
      const q = Math.max(1, Math.round(a * 16));
      let p = byAlpha.get(q);
      if (!p) byAlpha.set(q, (p = new Path2D()));
      if (!sc.floorPath) {
        const fp = (sc.floorPath = new Path2D());
        const n = sc.pts.length / 2;
        fp.moveTo(sc.pts[0]!, sc.pts[1]!);
        for (let i = 4; i < n - 1; i += 4) fp.lineTo(sc.pts[2 * i]!, sc.pts[2 * i + 1]!);
        fp.lineTo(sc.pts[2 * n - 2]!, sc.pts[2 * n - 1]!);
      }
      p.addPath(sc.floorPath);
    }
    for (const [q, p] of byAlpha) { ctx.globalAlpha = q / 16; ctx.stroke(p); }
    ctx.restore();
  };
  let __redrawCount = 0;
  // batchRedraws: depth, and whether a redraw was asked for meanwhile (a
  // full one, or only fade frames).
  let batchDepth = 0;
  let batchAsked: "none" | "fade" | "full" = "none";
  // `fadeFrame`: a lief-run crossfade frame — re-use the last settle's
  // decisions and run selection; only the displayed fills advance.
  const redraw = (tx: number, ty: number, scale: number, fadeFrame = false): void => {
    // The first themed draw waits for the look's faces (the bundled DIN):
    // widths measured in a fallback face would be wrong. Remember the camera;
    // the load redraws it.
    if (!fontsOk) { lastTx = tx; lastTy = ty; lastScale = scale; fontsPending = true; return; }
    if (batchDepth > 0) {
      lastTx = tx; lastTy = ty; lastScale = scale;
      batchAsked = !fadeFrame || batchAsked === "full" ? "full" : "fade";
      return;
    }
    hasPainted = true;
    if (agentPipsDrawn.size > 0) agentPipsDrawn = new Map();
    // The wood pass refills these; a frame that skips it (no wood) must not read the last frame's.
    floorCands.length = 0;
    nameCands.length = 0;
    // This frame stamps every sprite baked so far: a pending bake repaint is moot.
    bakeRedrawPending = false;
    const __t0 = performance.now();
    redrawStartL = layerNow();
    redrawInFrame = inFrame || loopFrame;
    if (!fadeFrame && !loopFrame) lastOuterRedrawAt = layerNow();
    lastTx = tx;
    lastTy = ty;
    lastScale = scale;

    const dpr = pixelRatioNow();
    const cssWidth = canvas.width / dpr;
    const cssHeight = canvas.height / dpr;
    // Bounded overscan: the canvas bitmap is CANVAS_OVERSCAN× the viewport and
    // centred (see mountPlant's canvas CSS), so a composited pan reveals
    // already-painted periphery instead of black. (OX,OY) = how far the canvas
    // extends beyond the viewport per side, in CSS px. We draw in CANVAS coords,
    // so the viewport-relative pan (tx,ty) shifts by (OX,OY) to the canvas origin.
    const overscan = overscanNow();
    const OX = (cssWidth * (overscan - 1)) / (2 * overscan);
    const OY = (cssHeight * (overscan - 1)) / (2 * overscan);
    const txc = tx + OX;
    const tyc = ty + OY;
    lastTxc = txc;
    lastTyc = tyc;
    lastViewBox = { x0: OX, y0: OY, x1: cssWidth - OX, y1: cssHeight - OY };
    const still = currentOpts.still === true;
    if (still) stillExtent = null;
    /** A world box into the still's extent. */
    const growWorld = (minX: number, minY: number, maxX: number, maxY: number): void => {
      growExtent(minX * scale + txc, minY * scale + tyc, maxX * scale + txc, maxY * scale + tyc);
    };
    lastLeafItems = [];
    tinyCount = 0;
    tinyMake = null;
    tinyExpand = null;
    skippedGroups.length = 0;
    tinyTethers.length = 0;
    lastBranchIdx = null;
    lastStemW = null;
    let envelopesInView = 0; // arms the factory warm (warmFiles)

    // Reset to identity and clear the whole bitmap.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Apply the world→screen transform (canvas coords), DPR-scaled so 1 world
    // unit = 1 CSS px.
    const s = scale * dpr;
    ctx.setTransform(s, 0, 0, s, txc * dpr, tyc * dpr);

    // ── Canvas world-bounds (for culling) ─────────────────────────────────────
    // Screen point maps to world: wx = (sx - txc) / scale. These bounds cover the
    // FULL overscanned canvas — which already is the pan margin, so no extra
    // inflation is applied (the periphery is genuinely painted, not clipped).
    const vpLeft   = (0         - txc) / scale;
    const vpRight  = (cssWidth  - txc) / scale;
    const vpTop    = (0         - tyc) / scale;
    const vpBot    = (cssHeight - tyc) / scale;
    const cullLeft  = vpLeft;
    const cullRight = vpRight;
    const cullTop   = vpTop;
    const cullBot   = vpBot;
    // Deep zoom: a lief larger than the overscan margin can be in the viewport
    // with its ray end and node off the canvas. A reach (LIEF_REACH_ROOMS;
    // lief-fit.ts) widens a cull only when it passes the margin (world units),
    // and only as far as the lief can be large: a picture the whole reach (no
    // maximum), a text lief its share of it (textReachShare: it grows at
    // leaf.deepGrowShare). At an ordinary zoom none does.
    const marginPx = Math.min(OX, OY);
    const reachFrom = marginPx / scale;
    const textShare = textReachShare(styling.leaf, marginPx, styling.liefRuns.fitScale);
    const picsSpan = currentOpts.pictures !== undefined && styling.pictures.on;

    // ── Cascade decisions (one call per redraw, before any pass) ─────────────
    // Pass the FULL canvas extent (overscan) + the canvas-origin offset so the
    // cascade mounts peripheral branches too — otherwise the overscan would
    // still be unpainted (mountedBranch gates on the viewport).
    let __decisionsMs = 0;
    let decisions: Map<string, BlockDecision> | undefined;
    if (fadeFrame) {
      decisions = settleDecisions;
    } else if (currentGetDecisions && labelParams.length > 0) {
      const __td0 = performance.now();
      decisions = currentGetDecisions({ tx: txc, ty: tyc, scale }, { width: cssWidth, height: cssHeight });
      __decisionsMs = performance.now() - __td0;
      // Cache for hitTest — reflects what was actually shown in this frame.
      lastDecisions = decisions;
    }
    if (!fadeFrame) settleDecisions = decisions;

    // ── Lief runs: which fill this redraw (count-only plants only) ───────────
    // A settle selects each run's target fill; RunFade eases the displayed fill
    // toward it (fade frames re-use the settle's built runs). Built: runs whose
    // target or displayed fill is > 0 — a run fading out stays built until 0 —
    // plus every pinned run in view (even at fill 0: its selected file draws).
    // `fill` = displayed fill of each built run (files / endpoints draw at it);
    // a selected file draws at alpha 1 whatever its run's fill.
    let fill: ReadonlyMap<string, number> = lastFill;
    const filledRuns: { fr: FilledRun; fill: number }[] = [];
    let __filledFiles = 0;
    // The canvas window's clock (a pop-out has its own timeline, like its rAF).
    const fadeNow = runTable ? win.performance.now() : 0;
    if (runTable && fillCache) {
      if (!fadeFrame) {
        const view: RunView = { scale, cull: { min: { x: cullLeft, y: cullTop }, max: { x: cullRight, y: cullBot } } };
        if (maxRunReach > reachFrom) {
          // How far off the canvas the run's ray ends may be with a body in
          // the viewport: its largest body at the sizes it draws at now (a
          // text lief's px × TEXT_LIEF_REACH_EM, a picture's mould and
          // petiole), less the margin. A run whose liefs are small gets none,
          // so it is not filled (no fade frames) from off the canvas.
          const ds = decisions;
          view.reachOf = (e) => {
            const r = runReach(e);
            if (!(r > reachFrom) || !ds) return 0;
            const d = ds.get(runDecisionKey(e.run.id));
            if (!d || !d.show) return 0;
            const textPx = leafPx(d.targetPx, styling.leaf, "lief");
            let ext = textPx * TEXT_LIEF_REACH_EM;
            if (picsSpan && runHasPicture(e)) ext = Math.max(ext, (d.picPx ?? textPx) * (styling.pictures.em + styling.leaf.petioleEm));
            return Math.max(0, Math.min(r, ext / scale) - reachFrom);
          };
        }
        // A still frame: no hysteresis from the last redraw's fill.
        if (currentOpts.still) prevFilled.clear();
        // A still's mask hides a run's files one by one (its endpoints too), never its fill: the runs fill as in the
        // whole coral, so its labels are placed as there (the hidden ones as ghosts).
        const runGate = stillMask ? NO_HIDDEN : hiddenBlockIds;
        const sel = selectRuns(
          runTable,
          view,
          decisions ?? new Map(),
          prevFilled,
          pinnedRuns,
          styling.liefRuns,
          runGate,
          runFade.shown(fadeNow),
        );
        const target = sel.fill;
        prevFilled.clear();
        for (const id of target.keys()) prevFilled.add(id);
        // Runs leaving the view, shrinking under the hysteresis floor or hidden
        // snap to 0: no fade frames (full redraws) for files nobody can see.
        const table = runTable;
        runFade.retarget(target, fadeNow, (id) => {
          const e = table.byRunId.get(id);
          return e === undefined || runSnapsOut(e, view, styling.liefRuns, runGate);
        });
        const ids: string[] = [];
        for (const id of runFade.ids()) if (runTable.byRunId.has(id)) ids.push(id);
        const inViewPins = new Set<string>();
        for (const id of target.keys()) {
          if (!pinnedRuns.has(id)) continue;
          inViewPins.add(id);
          if (!runFade.isActive(id, fadeNow)) ids.push(id);
        }
        settlePinned = inViewPins;
        // Capacity for exactly the runs drawn (off-screen pins are culled).
        fillCache.reserve(ids.length);
        // An oversized run fills only its in-view window; a run fading out
        // (not selected) keeps whatever it was built with.
        settleBuilt = ids.map((id) => {
          const e = table.byRunId.get(id)!;
          if (target.has(id)) return fillCache!.get(e, sel.windows.get(id));
          return fillCache!.peek(id) ?? fillCache!.get(e, oversizeWindow(e, view.cull, styling.liefRuns, view.reachOf?.(e) ?? 0));
        });
      }
      // Reused across redraws (lastFill holds it; nothing reads it mid-pass).
      const shown = shownFill;
      shown.clear();
      for (const fr of settleBuilt) {
        const id = fr.entry.run.id;
        const pinnedHere = settlePinned.has(id);
        if (!pinnedHere && !runFade.isActive(id, fadeNow)) continue; // faded out mid-fade
        __filledFiles += fr.blocks.length;
        const f = runFade.displayed(id, fadeNow);
        if (f > 0) shown.set(id, f);
        else if (!pinnedHere) continue;
        filledRuns.push({ fr, fill: f });
      }
      fill = shown;
      lastFill = shown;
      lastFilledRuns = filledRuns;
    }

    // Fade reveal (Task 8): `now` is the same clock as __t0
    // (performance.now(), matching the pulse loop's rAF timestamp base).
    // `revealing` gates ALL per-item reveal-alpha work below — false (the
    // default, and always when unfurl is off) means every pass below takes
    // its original, untouched-by-this-task code path.
    const now = __t0;
    const revealing = revealStartByBranch.size > 0;
    // Per-block alpha channel (Task 7 transition frames). Active only while a
    // non-empty alpha map is set; `fading` gates the body/ray/label save/restore
    // paths so they run when EITHER the per-branch reveal OR the per-block alpha
    // is live.
    const perBlockAlpha = currentAlphaById !== null && currentAlphaById.size > 0;
    // Also set after pass 0 when a frond is mid-crossfade (its detail g < 1).
    let fading = revealing || perBlockAlpha;
    // Combined fade alpha for a block: per-branch reveal ramp × per-block alpha
    // × (labels only) the lief-text-reveal factor. Each factor is 1 (a no-op)
    // when its channel is inactive, so with no per-block map and no `kind`
    // passed (the body/ray call sites below) this reduces EXACTLY to the
    // prior per-branch behaviour. `kind` is only ever passed at the label
    // call site — bodies/rays never pass it, so they are untouched by the
    // lief-text-reveal channel.
    const fadeAlpha = (
      blockId: string,
      branchId: string | undefined,
      kind?: "lief" | "meristem",
    ): number => {
      const branchA = revealing && branchId !== undefined ? revealAlpha(branchId, now) : 1;
      const blockA = perBlockAlpha ? (currentAlphaById!.get(blockId) ?? 1) : 1;
      const liefA = scopedLabelRevealFactor(blockId, kind, liefTextReveal, liefTextRevealScope);
      // Frond detail: a pseudo-branch's liefs and labels fade with its stem.
      const detailA = branchId !== undefined ? (detailByBranch.get(branchId) ?? 1) : 1;
      return branchA * blockA * liefA * detailA;
    };

    const stemWidthFn = currentOpts.stemWidthForBranch;
    // stemColorBase is only needed as fallback when stemWidth === 0 (hairline).
    const stemColorBase = stemColorsFor(false, styling).base;
    const frondColorBase = stemColorsFor(true, styling).base;

    // ── 0. Run envelopes (under the stems) — leaf grammar §4 ────────────────
    // One membrane per (partly) unfilled run at envelopeOpacity × (1 − f²) of
    // its displayed fill f, at true size: nothing under cullSubPx is drawn.
    // Leaf mode only (count-only plants exist only on the desktop, which has it).
    if (detailByRun.size > 0) detailByRun.clear();
    if (detailByBranch.size > 0) detailByBranch.clear();
    if (runTable && styling.leaf.enabled) {
      // Frond compound leaves first (Plan 7b1, frond spec §6.2): each frond's
      // detail g crossfades its one compound leaf (1 − g) into the member run
      // envelopes and pseudo-stems (g). The compound leaf is the stained-glass
      // envelope of ALL the frond's files (spec 2026-10-24 §8), weighted by
      // envelopeAlpha of the frond's lief size on screen, with a trace (leaf.envelopeTrace)
      // that never goes (it replaces the old compoundTraceOpacity).
      envSprites.beginFrame();
      const look = styling.look;
      const lookKey = `${look.envelopeDominant ? 1 : 0}|${styling.leaf.fill}|${styling.leaf.edge}|${FILE_TYPES.map((t) => look.fileTypes[t]).join(",")}`;
      if (lookKey !== envLookKey) { envLookKey = lookKey; envSprites.clear(); bandsMemo.clear(); spriteKeyMemo.clear(); }
      const hueOf = (t: FileType): string => styling.leaf.fill || look.fileTypes[t];
      const bandsOf = (id: string, types: readonly FileType[] | undefined): EnvBands | null => {
        if (!types || types.length === 0) return null;
        let m = bandsMemo.get(id);
        if (!m) {
          const dom = look.envelopeDominant ? dominantType(types) : null;
          const bands = dom ? [{ type: dom, t0: 0, t1: 1 }] : envelopeBands(types);
          m = { bands, stops: edgeStops(bands) };
          bandsMemo.set(id, m);
        }
        return m;
      };
      /** One envelope: stained-glass fill (single type: a plain hue fill; several: a baked sprite,
       *  or the spectrum edge alone while it bakes), then the spectrum edge. `fillW` / `edgeW` are
       *  the fill and edge weights (envelopeFillAlpha / envelopeEdgeAlpha, times the run's fade). */
      const paintEnvelope = (
        id: string, path: Path2D, env: Envelope, axis: EnvelopeAxis, m: EnvBands, fillW: number, edgeW: number,
      ): void => {
        const single = m.bands.length === 1;
        const first = m.bands[0]!;
        if (still) growWorld(env.bounds.minX, env.bounds.minY, env.bounds.maxX, env.bounds.maxY);
        const fillA = styling.leaf.envelopeOpacity * fillW;
        if (fillA > 0.002) {
          if (single) {
            ctx.fillStyle = hueOf(first.type);
            ctx.globalAlpha = fillA;
            ctx.fill(path);
          } else {
            const bb = env.bounds, bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
            const reach = Math.hypot(bw, bh);
            const live = (): void => {
              ctx.save();
              ctx.clip(path);
              ctx.globalAlpha = fillA;
              paintBands(ctx, axis, m.bands, hueOf, reach);
              ctx.restore();
            };
            if (envSprites.enabled) {
              // Baked at the nearest √2 zoom bucket; stamped over the envelope's world bounds
              // under the current world → screen transform (see envelope-sprite.ts). While the
              // exact bucket bakes, a nearer bucket's sprite is stamped stretched; "live" =
              // it does not fit the cache beside this frame's sprites: painted directly.
              const bucket = zoomBucket(scale), bs = bucketScale(bucket);
              let spriteKey = spriteKeyMemo.get(id);
              if (spriteKey === undefined) { spriteKey = `${id}|${lookKey}`; spriteKeyMemo.set(id, spriteKey); }
              const sprite = envSprites.get(spriteKey, bucket, (sctx) => {
                sctx.scale(bs, bs);
                sctx.translate(-bb.minX, -bb.minY);
                sctx.clip(path);
                paintBands(sctx, axis, m.bands, hueOf, reach);
              }, bw * bs, bh * bs, dpr);
              if (sprite === "live") live();
              else if (sprite) {
                ctx.globalAlpha = fillA;
                ctx.drawImage(sprite.image, bb.minX, bb.minY, bw, bh);
              }
            } else {
              live();
            }
          }
        }
        if (edgeW > 0.002 && styling.leaf.envelopeEdgePx > 0) {
          if (single || styling.leaf.edge) {
            ctx.strokeStyle = styling.leaf.edge || hueOf(first.type);
          } else {
            const grad = ctx.createLinearGradient(axis.x0, axis.y0, axis.x1, axis.y1);
            for (const st of m.stops) grad.addColorStop(Math.min(1, Math.max(0, st.t)), hueOf(st.type));
            ctx.strokeStyle = grad;
          }
          ctx.globalAlpha = edgeW;
          ctx.lineWidth = styling.leaf.envelopeEdgePx / scale;
          ctx.stroke(path);
        }
      };
      for (const c of compoundLeaves) {
        const g = compoundDetail(c.gap * scale, styling.leaf.compoundPx, styling.leaf.compoundPx + styling.leaf.compoundBandPx);
        for (const id of c.runIds) detailByRun.set(id, g);
        for (const id of c.frondBranchIds) detailByBranch.set(id, g);
        if (g < 1) fading = true;
        // The envelope's weight against the frond's liefs, handed over with the pseudo-stems (1 − g).
        // One hull per frond: it stays until the liefs are readable, not handed over.
        const ea = envelopeAlpha(c.liefPx * scale, styling.leaf.envelopeFadeFromPx, styling.leaf.envelopeGonePx) * (styling.frond.hull ? 1 : 1 - g);
        if (!c.path) continue;
        // Same hidden test as the per-run loop below: a furled fronded folder
        // hides all its members, so its compound leaf goes with them.
        if (c.runIds.every((id, i) => hiddenBranchIds.has(c.runBranchIds[i]!) || hiddenBlockIds.has(id))) continue;
        // A still's partly shown frond: its hull over its shown files only.
        let cPath = c.path, cEnv = c.env;
        if (stillMask) {
          const part = partialHull(c);
          if (part !== null) { if (!part.path || !part.env) continue; cPath = part.path; cEnv = part.env; }
        }
        const b = cEnv.bounds;
        if (b.maxX < cullLeft || b.minX > cullRight || b.maxY < cullTop || b.minY > cullBot) continue;
        const m = bandsOf(`c:${c.rootBranchId}`, c.types);
        if (!m) continue;
        const rv = revealing ? revealAlpha(c.rootBranchId, now) : 1;
        // The frond's background (founder, 18 November 2026): its compound leaf
        // in frond green at every zoom, under the stems, liefs and pictures.
        const backdrop = (styling.frond.backdrop ?? 0) * rv;
        if (backdrop > 0.002) { ctx.globalAlpha = backdrop; ctx.fillStyle = styling.frond.leaf; ctx.fill(c.path); }
        paintEnvelope(`c:${c.rootBranchId}`, cPath, cEnv, c.axis, m, envelopeFillAlpha(ea, styling.leaf.envelopeTrace) * rv, envelopeEdgeAlpha(ea) * rv);
        envelopesInView++;
      }
      for (const e of runTable.entries) {
        const id = e.run.id;
        // The size and view culls first (at a wide view most runs stop at the
        // first): every gate here is a pure skip, so their order is free.
        const en = envelopeByRun.get(id);
        if (!en) continue;
        if (en.env.maxBreadth * scale < styling.leaf.cullSubPx) continue;
        const b = en.env.bounds;
        if (b.maxX < cullLeft || b.minX > cullRight || b.maxY < cullTop || b.minY > cullBot) continue;
        const f = fill.get(id) ?? 0;
        // A mid-reveal branch fades its envelope in with its stem (Task 8).
        // A frond's runs draw no envelope of their own under one hull.
        if (styling.frond.hull && detailByRun.has(id)) continue;
        const a = (1 - f * f) * (detailByRun.get(id) ?? 1) * (revealing ? revealAlpha(e.branchId, now) : 1);
        if (a <= 0) continue;
        if (hiddenBranchIds.has(e.branchId) || hiddenBlockIds.has(id)) continue;
        // A still's partly shown run: its membrane over its shown files only.
        const part = stillMask?.runShown.get(id);
        const pe = part ? partialRunEnv(id, e.pitchWorld, part) : null;
        const enPath = pe ? pe.path : en.path; // made here, on the first frame that paints it
        if (!enPath) continue;
        const m = bandsOf(id, typesByRun.get(id));
        if (!m) continue; // a run with no files draws no envelope
        // The run's lief size on screen sets its stained glass against its files (envelopeAlpha).
        const ea = envelopeAlpha((liefPxByRun.get(id) ?? 0) * scale, styling.leaf.envelopeFadeFromPx, styling.leaf.envelopeGonePx);
        // e.band is the chord also on a curved stem (the frond curve): it only
        // orients the type bands; the outline itself follows the files (nodes).
        paintEnvelope(id, enPath, pe?.env ?? en.env, e.band, m, envelopeFillAlpha(ea, styling.leaf.envelopeTrace) * a, envelopeEdgeAlpha(ea) * a);
        envelopesInView++;
      }
      ctx.globalAlpha = 1;
    }

    // ── 1. Wood (woodblocks) or stems ────────────────────────────────────────
    // `wood.overLabels` (a dev-panel preview, off by default): the same pass
    // painted after the labels instead (paintWood, from section 4), so a label
    // a branch crosses lies behind the coral. Off, it runs here as always.
    const woodOverLabels = styling.wood.overLabels === true;
    let __tStems0 = performance.now();
    let __tStems1 = __tStems0;
    ctx.globalAlpha = 1;
    plantWoodNow = woodOf(plant, styling.wood); // a no-op lookup unless the outline settings changed
    if (still && plantWoodNow) {
      const pw = plantWoodNow;
      for (let i = 0; i < pw.branches.length; i++) {
        const wb = pw.branches[i]!, b = wb.bounds;
        if (!hiddenBranchIds.has(wb.branchId) && Number.isFinite(b.min.x)) growWorld(b.min.x, b.min.y, b.max.x, b.max.y);
      }
    }
    /** Section 1's paint, in world space (the redraw's world transform). */
    let woodPainted = false;
    const paintWood = (): void => {
    woodPainted = true;
    // Off, the alpha is already 1 here (set above): no second set (the draw-op golden).
    if (woodOverLabels) { __tStems0 = performance.now(); ctx.globalAlpha = 1; }
    if (plantWoodNow) {
      drawWood(plantWoodNow, scale, dpr, txc, tyc, cullLeft, cullRight, cullTop, cullBot, revealing, now);
      drawStemNamesPass(plantWoodNow, scale, dpr, txc, tyc, cssWidth, cssHeight);
    } else {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const sc of stemCache) {
      // Furl cull: skip stems whose branch is hidden by unfurling state.
      if (hiddenBranchIds.has(sc.branchId)) continue;
      // Frond detail (Plan 7b1): pseudo-stems fade in as the frond grows on
      // screen; none at wide zoom, where the compound leaf stands for them.
      const g = detailByBranch.get(sc.branchId) ?? 1;
      if (g <= 0.001) continue;
      // Cull: skip if the AABB is entirely outside the inflated viewport.
      if (sc.maxX < cullLeft || sc.minX > cullRight ||
          sc.maxY < cullTop  || sc.minY > cullBot) continue;

      const screenWidth = stemWidthFn ? stemWidthFn(sc.branchId) : 0;
      const w = screenWidth > 0 ? screenWidth : 1;

      const agentStem = stemColorsByBranchId.get(sc.branchId);
      const multiStem = !!agentStem && agentStem.length > 1;
      ctx.strokeStyle = agentStem
        ? tintColor(agentStem)
        : (screenWidth > 0 ? sc.gradient : sc.frond ? frondColorBase : stemColorBase);
      // World-unit width, but floored to a minimum SCREEN width so stems still
      // read when zoomed out (the floor only bites at wide zoom).
      ctx.lineWidth = stemScreenWidth(w, scale, styling.v2Stem) / scale;
      if (agentStem) {
        ctx.save();
        // Single agent: muted alpha pulse. Several agents: the colour cross-fade
        // IS the motion, so draw at full alpha. A mid-reveal branch fades that
        // in further (Task 8) on top.
        ctx.globalAlpha = (multiStem ? 1 : pulseAlpha(sc.branchId)) * (revealing ? revealAlpha(sc.branchId, now) : 1) * g;
        ctx.stroke(sc.path);
        ctx.restore();
      } else if (revealing) {
        ctx.save();
        ctx.globalAlpha = revealAlpha(sc.branchId, now) * g;
        ctx.stroke(sc.path);
        ctx.restore();
      } else if (g < 1) {
        ctx.save();
        ctx.globalAlpha = g;
        ctx.stroke(sc.path);
        ctx.restore();
      } else {
        ctx.stroke(sc.path);
      }
    }
    } // stems
    __tStems1 = performance.now();
    };
    if (!woodOverLabels) paintWood();

    if (still && !plantWoodNow) {
      for (const br of plant.branches) if (!hiddenBranchIds.has(br.id)) growWorld(br.bounds.min.x, br.bounds.min.y, br.bounds.max.x, br.bounds.max.y);
    }
    // ── 2. Leaf/bud fills ─────────────────────────────────────────────────────
    const __tBodies0 = performance.now();
    const [r, g, b] = parseHexColor(styling.body.fill);
    const baseOpacity = styling.body.baseOpacity;
    const softness = Math.max(0, Math.min(1, styling.body.edgeSoftness));

    // Bodies are off on the desktop (baseOpacity 0): no walk at all.
    if (baseOpacity >= 0.005) for (const body of bodies) {
      // Furl cull: skip bodies whose block is hidden by unfurling state.
      if (hiddenBlockIds.has(body.blockId) || expandAffordanceBlockIds.has(body.blockId)) continue;
      // Cull: body is centred at (body.x, body.y); conservative radius = longSide/2.
      const bodyR = body.longSide / 2;
      if (body.x + bodyR < cullLeft || body.x - bodyR > cullRight ||
          body.y + bodyR < cullTop  || body.y - bodyR > cullBot) continue;
      if (fading) {
        ctx.save();
        ctx.globalAlpha = fadeAlpha(body.blockId, blockBranchId.get(body.blockId));
        paintBody(ctx, body, r, g, b, baseOpacity, softness, styling.sun, "follow-tangent");
        ctx.restore();
      } else {
        paintBody(ctx, body, r, g, b, baseOpacity, softness, styling.sun, "follow-tangent");
      }
    }
    const __tBodies1 = performance.now();

    // ── 3. Projection rays ────────────────────────────────────────────────────
    const __tRays0 = performance.now();
    const ray = styling.projection.ray;
    const [rr, rg, rb] = parseHexColor(ray.stroke);
    ctx.strokeStyle = `rgba(${rr},${rg},${rb},${ray.opacity})`;
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    ctx.globalAlpha = 1;

    // Leaf mode: each block's world ray width — its petiole continues the ray
    // at the same width (R1). A label is collected under exactly its ray's
    // gates (hidden, endpoint fill, run fill), so every drawn label with a ray
    // finds its width here.
    const leafMode = styling.leaf.enabled;
    if (leafMode && rayWFor !== rayParams) {
      rayWFor = rayParams;
      rayWByBlock = new Map();
      for (const rp of rayParams) rayWByBlock.set(rp.blockId, rp.w);
    }
    if (leafMode && (rayWByLabelFor === null || rayWByLabelFor.labels !== labelParams || rayWByLabelFor.rays !== rayParams)) {
      rayWByLabelFor = { labels: labelParams, rays: rayParams };
      rayWByLabel = labelParams.map((lp) => rayWByBlock.get(lp.blockId));
    }
    filledRayW.clear();
    const minRayW = MIN_RAY_SCREEN_PX / scale;
    rayBatch.clear(); // a throw in a previous frame's ray loop must not leak its segments here
    // `fileAlpha` < 1: a lief run's file (filled, or a real endpoint) mid-crossfade.
    // Batched by (width, alpha): one path and one stroke per bucket (ray-batch.ts).
    // Cull: a ray whose AABB is entirely outside the inflated viewport is skipped.
    const rayInView = (rp: RayParams): boolean =>
      !((rp.x0 > rp.x1 ? rp.x0 : rp.x1) < cullLeft || (rp.x0 < rp.x1 ? rp.x0 : rp.x1) > cullRight ||
        (rp.y0 > rp.y1 ? rp.y0 : rp.y1) < cullTop || (rp.y0 < rp.y1 ? rp.y0 : rp.y1) > cullBot);
    // Furl state is fixed for the redraw: with nothing hidden, no per-item lookup.
    const anyFurled = hiddenBlockIds.size > 0 || expandAffordanceBlockIds.size > 0;
    ensureByIdx();
    const anySelected = selectedBlockIds.size > 0;
    /** endpointFill from the block's precomputed endpoint run (rayEndRun / labelEndRun). */
    const fillOfRun = (runId: string | undefined, blockId: string): number =>
      runId === undefined || (anySelected && selectedBlockIds.has(blockId)) ? 1 : (fill.get(runId) ?? 0);
    /** An in-view ray into its batch. `idx`: its rayParams index (rayBranch), or −1. */
    const emitRay = (rp: RayParams, fileAlpha: number, idx: number): void => {
      // Depth-scaled world width (rp.w), floored to a min SCREEN width so rays
      // still read when zoomed out (the floor only bites at wide zoom).
      const w = Math.max(rp.w, minRayW);
      const a = fading || fileAlpha < 1
        ? (fading ? fadeAlpha(rp.blockId, idx >= 0 ? rayBranch[idx] : branchOf(rp.blockId)) : 1) * fileAlpha
        : 1;
      // A non-finite alpha painted at 1 before batching (globalAlpha ignores NaN); keep that.
      rayBatch.add(w, Number.isFinite(a) ? a : 1, rp.x0, rp.y0, rp.x1, rp.y1);
    };
    const strokeRay = (rp: RayParams, fileAlpha: number): void => {
      if (!rayInView(rp)) return;
      const t = tinyRayAlpha(Math.max(Math.hypot(rp.x1 - rp.x0, rp.y1 - rp.y0), rp.w) * scale);
      if (t > 0) emitRay(rp, fileAlpha * t, -1);
    };
    // Under this size (world units) a ray is too small to see at this zoom.
    const rayDrop = RAY_DROP_PX / scale, rayFull = RAY_FULL_PX / scale;
    // A ray is drawn with its lief (founder, 16 November 2026): the label pass
    // emits the ray of each label big enough to paint, so no pass visits every
    // ray. With no decisions there is no label pass: every ray, as before.
    const raysWithLabels = decisions !== undefined;
    if (!raysWithLabels) for (let i = 0; i < rayParams.length; i++) {
      // Too small to see: one compare, before anything else.
      const size = raySize[i]!;
      if (size < rayDrop) continue;
      const rp = rayParams[i]!;
      // The viewport cull first (four compares), then the lookups.
      if (!rayInView(rp)) continue;
      // Furl cull: skip rays whose block is hidden by unfurling state.
      if (anyFurled && (hiddenBlockIds.has(rp.blockId) || expandAffordanceBlockIds.has(rp.blockId))) continue;
      const a = fillOfRun(rayEndRun[i], rp.blockId);
      if (a <= 0) continue;
      emitRay(rp, size >= rayFull ? a : a * tinyRayAlpha(size * scale), i);
    }
    for (const { fr, fill: f } of filledRuns) {
      if (f <= 0 && selectedBlockIds.size === 0) continue;
      const shownOf = filledShown(fr);
      for (const rp of fr.rays) {
        if (shownOf && !shownOf(rp.blockId)) continue;
        const a = selectedBlockIds.has(rp.blockId) ? 1 : f;
        if (a > 0) {
          if (leafMode) filledRayW.set(rp.blockId, rp.w);
          strokeRay(rp, a);
        }
      }
    }
    rayBatch.flush(ctx);
    const __tRays1 = performance.now();

    // ── 4. LOD labels at ray endpoints ────────────────────────────────────────
    // Drawn in SCREEN space (CSS px) to get integer quantized font sizes that
    // hit the browser's font-resolution cache across labels and redraws.
    // The geometry pass above (stems/bodies/rays) stays in world space.
    const __tLabels0 = performance.now();
    let __visibleLabels = 0;
    if (decisions) {
      // ── Collect visible labels ─────────────────────────────────────────────
      // We need to sort by quantized font size before drawing, so build a
      // temporary array of visible entries first (avoids a second decisions lookup).
      spanPlan = spanLabelPlan(spanGroups, scale, styling.frond.labelGapShare, styling.leaf.textFloorPx);

      // `fileAlpha`: a lief run's file (filled, or a real endpoint) shows as far
      // as its run is filled; every other label passes 1.
      // Cull: skip labels whose anchor point is outside the inflated viewport.
      // The label extends from the anchor outward, so also check the node
      // position (ray origin) — keep if either is inside the viewport.
      // Meristems in growth render are exempt: they must never be dropped.
      // Run ahead of every lookup (each gate is a pure skip, so the order is free).
      const labelInView = (lp: LabelParams): boolean =>
        (stableMeristems && lp.kind === "meristem") ||
        (lp.anchorX >= cullLeft && lp.anchorX <= cullRight && lp.anchorY >= cullTop && lp.anchorY <= cullBot) ||
        (lp.nodeX >= cullLeft && lp.nodeX <= cullRight && lp.nodeY >= cullTop && lp.nodeY <= cullBot);
      // Deep zoom: a label that fails the cull above is still collected when
      // its reach `r` (a picture's whole, a text lief's share: textShare)
      // passes the overscan margin and its ray end lies within it of the
      // canvas, if its body then meets the viewport (bodyInView: the leaf the
      // draw pass paints).
      const anyReach = Math.max(textShare * maxLabelReach, picsSpan ? maxPicReach : 0) > reachFrom;
      const bodyInReach = (lp: LabelParams, reach: number, pic: boolean): boolean => {
        const r = pic ? reach : reach * textShare;
        return r > reachFrom &&
          lp.anchorX >= cullLeft - r && lp.anchorX <= cullRight + r && lp.anchorY >= cullTop - r && lp.anchorY <= cullBot + r;
      };
      const bodyInView = (lp: LabelParams, px: number, fontPx: number, weight: number): boolean => {
        const leaf = leaflessLabel(lp.kind) ? undefined : leafPlacement(lp, px, styling.leaf, measure, styling.look, picOf(lp, px, false));
        if (!leaf) return false;
        const lift = meristemLiftPx(lp.kind, fontPx, weight, styling.projection.meristemLiftEm);
        const x = lp.anchorX * scale + txc + Math.cos(lp.sunAz) * lift + leaf.textDx;
        const y = lp.anchorY * scale + tyc + Math.sin(lp.sunAz) * lift + leaf.textDy;
        const b = leafBounds(leaf.leaf);
        // The viewport, not the canvas: a body only in the overscan stays
        // culled with its ray end, as at any ordinary zoom.
        return x + b.maxX >= OX && x + b.minX <= cssWidth - OX && y + b.maxY >= OY && y + b.minY <= cssHeight - OY;
      };
      visibleLabels.length = 0;
      // A still's ghosts collected this frame (placed, never drawn).
      let ghosts = 0;
      // The cascade's own result: decisions by row, and its size groups.
      const lazy = liefGroupsOf(decisions);
      if (lazy) ensureGroups(lazy);
      /** The label's shown decision, or undefined when it does not show. Pure
       *  (like the furl and run-fill gates), so the callers may run the gates
       *  in any order: the viewport cull first, the Map lookups after. */
      const shownDecision = (lp: LabelParams, idx = -1): BlockDecision | undefined => {
        // By its row where the result has rows (no key lookup), else by its key.
        let decision = lazy && idx >= 0 ? lazy.ofRow(labelRow[idx]) : decisions.get(lp.decisionKey ?? lp.blockId);
        const forceMeristem = stableMeristems && lp.kind === "meristem";
        if (forceMeristem) {
          // Growth render: EVERY meristem title (incl. the root) must show as
          // stable full-text — regardless of the per-frame label budget or the
          // size verdict (which flips as subtree size + zoom change and
          // would blink/drop text between frames). The cascade may return NO
          // decision for a meristem when it's dropped by the per-frame budget;
          // synthesise one in that case so the label is never skipped.
          if (decision) {
            decision = { ...decision, show: true };
          } else {
            const effShort = lp.baseWorldFontSize / Math.max(styling.projection.titleSize, 1e-6);
            const forcedPx = Math.max(lp.baseWorldFontSize * scale, 12);
            decision = {
              targetPx: forcedPx,
              show: true,
              kBase: forcedPx,
              effectiveShortSide: effShort,
              // No cascade value: the plant's own subtree norm, no attention.
              weight: lp.weight,
              attention: 0,
            };
          }
        }
        return decision && decision.show ? decision : undefined;
      };
      /** Where a collected label sits on screen: its lifted ray end and its
       *  leaf placement at its size. Fills the record's position fields. */
      const placeVisible = (v: VisibleLabel): void => {
        const lp = v.lp;
        // Screen-space meristem lift along the ray (styling.meristemLiftEm).
        const sx0 = lp.anchorX * scale + txc;
        const sy0 = lp.anchorY * scale + tyc;
        const lift = meristemLiftPx(lp.kind, v.fontPx, v.weight, styling.projection.meristemLiftEm);
        const rex = sx0 + Math.cos(lp.sunAz) * lift;
        const rey = sy0 + Math.sin(lp.sunAz) * lift;
        // Leaf mode (R1): the leaf's base sits one petiole out from the ray
        // end; the text anchor moves with it. A leafless folder (R3) keeps
        // its inherited anchor.
        const place = !leaflessLabel(lp.kind) ? leafPlacement(lp, v.px, styling.leaf, measure, styling.look, picOf(lp, v.px, false)) : null;
        v.sx0 = sx0; v.sy0 = sy0; v.rex = rex; v.rey = rey; v.place = place;
        v.sx = rex + (place ? place.textDx : 0);
        v.sy = rey + (place ? place.textDy : 0);
      };
      // A tiny label is only noted when the frame needs nothing else of it: a
      // leafless kind paints by its text, and stable (growth-render) meristems are forced.
      const tinyOk = !stableMeristems && currentOpts.eagerLabelItems !== true;
      // `idx`: the label's labelParams index (−1 for a filled run's file).
      // `decision`: its shownDecision. (The viewport cull ran in the caller: labelInView.)
      // `byBody`: it failed that cull and is kept only if its body meets the viewport.
      // Size groups: with tiny labels only noted, a group of run liefs all too
      // small to paint is skipped whole (see ensureGroups).
      const groups = tinyOk && groupSkipOn ? lazy : null;
      const litIds = groups ? groups.lit : null;
      const anyLitIds = litIds !== null && litIds.size > 0;
      /** Rules on a group: 1 (skipped) when a text lief and a picture lief of it
       *  would both be only noted (collectLabel's rule for an unselected, unlit lief). */
      const liefGroupCount = groups ? groups.groupCount : 0;
      const liftEm = styling.projection.meristemLiftEm;
      const ruleGroup = (g: number): number => {
        if (g >= liefGroupCount) {
          // A branch's folder names: skipped when the largest would be only
          // noted and would draw no tether (collectLabel's rules; each is
          // monotone in the size, and the weight is the branch's).
          const bound = groups!.folderBound(g - liefGroupCount);
          let verdict = 2;
          if (bound) {
            const px = leafPx(bound.targetPx, styling.leaf, "meristem", bound.weight, 0);
            const fontPx = leafLabelFontPx(bound.targetPx, styling.leaf, "meristem", bound.weight, 0);
            if (ladderText(px, styling.leaf, "meristem") <= 0 &&
                Math.abs(meristemLiftPx("meristem", fontPx, bound.weight, liftEm)) < TETHER_DROP_PX) {
              verdict = 1;
              groupSkipStats.skipped++;
              skippedGroups.push(g);
              groupReach[g] = Math.max(1, px, fontPx);
            }
          }
          groupVerdict[g] = verdict;
          return verdict;
        }
        const size = groups!.groupSize(g);
        let verdict = 2;
        if (size && leafPx(size.textPx, styling.leaf, "lief", 0, 0) < LIEF_MIN_PX && size.picPx < LIEF_MIN_PX) {
          verdict = 1;
          groupSkipStats.skipped++;
          skippedGroups.push(g);
          groupReach[g] = Math.max(1, Math.round(size.textPx) + 1, size.picPx);
        }
        groupVerdict[g] = verdict;
        return verdict;
      };
      /** A label that its group's ruling covers (not selected, not lit). */
      const ruledByGroup = (lp: LabelParams): boolean =>
        !(anySelected && selectedBlockIds.has(lp.blockId)) && !(anyLitIds && litIds!.has(lp.blockId));
      let expanding = false;
      const collectLabel = (lp: LabelParams, fileAlpha: number, idx: number, decision: BlockDecision, byBody = false, ghost = false): void => {
        __visibleLabels++;

        // Project the world-space anchor into CSS px (canvas screen space).
        // World→canvas-screen: sx = anchorX * scale + txc (txc = tx + overscan
        // offset). The dpr transform set below handles device scaling.
        // Quantized integer screen font size — bounded, repeats across labels
        // and redraws as zoom changes by sub-pixel amounts → font cache hits.
        // Capped at the kind's text cap (graded for a folder by its weight, the
        // top when hovered), so a forced or deep-zoom title cannot balloon.
        const weight = decision.weight;
        const attention = decision.attention;
        // Selected (pinned): never thinned or culled as tiny, painted last.
        // The held lens's block is sized as any other label (the lens marks
        // it); any other selected block as selection always was (sizedSelected).
        const selected = anySelected && selectedBlockIds.has(lp.blockId);
        const sized = selected && sizedSelected(lp.blockId);
        // A span label fits its gap (capPx) and is dropped where thinned
        // (with no placement pass there is nothing to cull it later).
        const span = lp.frond === true ? spanPlan.get(lp.branchId) : undefined;
        if (span?.thinned && !styling.labelLayers.enabled && !selected) return;
        let fontPx = drawFontPxOf(lp, decision, sized, weight, attention);
        let px = drawPxOf(lp, decision, sized, weight, attention);
        if (span && !sized) {
          fontPx = Math.max(1, Math.min(fontPx, Math.round(span.capPx)));
          px = Math.min(px, span.capPx);
        }

        // Too small to paint (mayPaint's rule) and no part of the placement
        // (its own skip): only noted. A folder name keeps its lift tether.
        // (A text-only folder paints by its name alone: none below the text floor.)
        const tiny = !selected && (lp.kind === "meristem"
          ? ladderText(px, styling.leaf, "meristem") <= 0
          : px < LIEF_MIN_PX);
        if (byBody && (tiny || expanding || !bodyInView(lp, px, fontPx, weight))) { __visibleLabels--; return; }
        // A ghost too small to paint takes no part in the placement either.
        if (ghost && (tiny || expanding)) { __visibleLabels--; return; }
        // Its ray goes with it: drawn when the label is big enough to paint.
        if (!ghost && !tiny && !expanding && idx >= 0 && !titleOff(lp)) {
          const r = rayOfLabel[idx]!;
          if (r >= 0) {
            const size = raySize[r]! * scale;
            const t = size >= RAY_FULL_PX ? 1 : tinyRayAlpha(size);
            if (t > 0) emitRay(rayParams[r]!, fileAlpha * t, r);
          }
        }
        if (tiny && tinyOk) {
          if (lp.kind === "meristem") {
            const lift = meristemLiftPx(lp.kind, fontPx, weight, styling.projection.meristemLiftEm);
            if (lift !== 0) {
              const sx0 = lp.anchorX * scale + txc, sy0 = lp.anchorY * scale + tyc;
              const rex = sx0 + Math.cos(lp.sunAz) * lift, rey = sy0 + Math.sin(lp.sunAz) * lift;
              if (Math.abs(lift) >= TETHER_DROP_PX && (rex !== sx0 || rey !== sy0) && !titleOff(lp)) tinyTethers.push(sx0, sy0, rex, rey);
            }
          }
          let t = tinyPool[tinyCount];
          if (t === undefined) {
            t = { lp, decision, fileAlpha, idx, fontPx, px, entry: undefined };
            tinyPool.push(t);
          } else {
            t.lp = lp; t.decision = decision; t.fileAlpha = fileAlpha; t.idx = idx; t.fontPx = fontPx; t.px = px; t.entry = undefined;
          }
          tinyCount++;
          return;
        }

        // (Noting a skipped group after the frame: its labels are all tiny, so none comes here.)
        if (expanding) return;
        // A pooled record, every field rewritten.
        let v = visiblePool[visibleLabels.length];
        if (v === undefined) {
          v = { lp, decision, weight, sx: 0, sy: 0, sx0: 0, sy0: 0, rex: 0, rey: 0, place: null, fontPx, px, fileAlpha, selected, idx, drawn: undefined, ghost };
          visiblePool.push(v);
        } else {
          v.lp = lp; v.decision = decision; v.weight = weight;
          v.fontPx = fontPx; v.px = px; v.fileAlpha = fileAlpha;
          v.selected = selected; v.idx = idx; v.drawn = undefined; v.ghost = ghost;
        }
        if (ghost) ghosts++;
        placeVisible(v);
        visibleLabels.push(v);
      };
      /** The frame's gates for label `i`, then its collect. */
      const gateAndCollect = (lp: LabelParams, i: number, endRun: string | undefined): void => {
        let byBody = false;
        if (!labelInView(lp)) {
          if (!anyReach || !bodyInReach(lp, labelReach[i]!, picsSpan && labelPic[i] === 1)) return;
          byBody = true;
        }
        const decision = shownDecision(lp, i);
        if (decision === undefined) return;
        // Furl cull: skip labels whose block is hidden by unfurling state
        // (a still's: placed as a ghost, never drawn).
        const ghost = anyFurled && (hiddenBlockIds.has(lp.blockId) || expandAffordanceBlockIds.has(lp.blockId));
        if (ghost && (!stillMask || expandAffordanceBlockIds.has(lp.blockId))) return;
        const a = fillOfRun(endRun, lp.blockId);
        if (a <= 0) return;
        collectLabel(lp, a, i, decision, byBody, ghost);
      };
      const frameLabels = labelParams, frameEndRun = labelEndRun;
      for (let i = 0; i < frameLabels.length; i++) {
        const lp = frameLabels[i]!;
        if (groups) {
          const g = labelGroup[i]!;
          if (g >= 0) {
            let verdict = groupVerdict[g]!;
            // Ruled on by its first label in view (a group out of view is never sized).
            if (verdict === 0) {
              if (!labelInView(lp) && !(anyReach && bodyInReach(lp, labelReach[i]!, picsSpan && labelPic[i] === 1))) continue;
              verdict = ruleGroup(g);
            }
            if (verdict === 1 && ruledByGroup(lp)) continue;
          }
        }
        gateAndCollect(lp, i, frameEndRun[i]);
      }
      if (groups && skippedGroups.length > 0) {
        const starts = groupStart, members = groupLabels;
        tinyExpand = (g: number): void => {
          expanding = true;
          for (let k = starts[g]!; k < starts[g + 1]!; k++) {
            const i = members[k]!;
            const lp = frameLabels[i]!;
            if (ruledByGroup(lp)) gateAndCollect(lp, i, frameEndRun[i]);
          }
          expanding = false;
        };
      }
      for (const { fr, fill: f } of filledRuns) {
        if (f <= 0 && !anySelected) continue;
        const reach = runReach(fr.entry);
        const reaches = reach * (picsSpan ? 1 : textShare) > reachFrom;
        const shownOf = filledShown(fr);
        for (const lp of fr.labels) {
          const ghost = shownOf !== null && !shownOf(lp.blockId);
          let byBody = false;
          if (!labelInView(lp)) {
            if (!reaches || !bodyInReach(lp, reach, picsSpan && hasPicture(lp))) continue;
            byBody = true;
          }
          const a = anySelected && selectedBlockIds.has(lp.blockId) ? 1 : f;
          if (!(a > 0)) continue;
          const decision = shownDecision(lp);
          if (decision !== undefined) collectLabel(lp, a, -1, decision, byBody, ghost);
        }
      }

      // The rays the collect emitted (still in world space, in the rays' stroke).
      rayBatch.flush(ctx);

      // Sort by fontPx ascending so we can batch ctx.font writes.
      sortByFontPx(visibleLabels, sortScratch);

      // ── Placement (spec 2026-10-24 §7.3) ───────────────────────────────────
      // Every drawn label takes part, tested with its whole lief bounds (the
      // leaf the draw pass paints, from the placement already made above); a
      // leafless folder (R3) with its text. Canvas redraws happen only at a
      // settled camera (motion is a CSS composite; the commit redraws), so the
      // pass runs on settled redraws only. Its targets are eased (LayerFade)
      // and the previous targets are its hysteresis.
      let layerDrawn: Map<string, LayerDecision> | null = null;
      // With `still`: each drawn label's box (leaf and text), for the extent.
      const stillBoxes: { id: string; box: { minX: number; minY: number; maxX: number; maxY: number } }[] = [];
      if (styling.labelLayers.enabled) {
        const items: LayerItem[] = [];
        for (const v of visibleLabels) {
          const leafless = leaflessLabel(v.lp.kind);
          // leafLadder's text, without a Ladder object.
          const ladderTextW = ladderText(v.px, styling.leaf, v.lp.kind);
          const selected = v.selected;
          let lb: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
          if (!leafless) {
            // Only what the painter draws (drawLeafLabels' own skips).
            const leaf = v.place?.leaf;
            if (!leaf || 2 * leaf.b < styling.leaf.cullSubPx) continue;
            // A folder below the text floor takes no part (spec §1, §2): no
            // layer item, so no decision; drawn, hit and lit as undecided.
            if (v.px < LIEF_MIN_PX && !selected) continue;
            lb = leafBounds(leaf);
          } else if (ladderTextW <= 0) continue;
          // Leaf mode lays the text out middle-anchored at the moved anchor, at
          // its continuous px; a leafless folder (R3) keeps its inherited
          // anchor and quantised size. The one text-width source (spec §9).
          // A picture lief is its picture: the name is not drawn (spec §2.3), so
          // the picture's bounds are both its box and its "text".
          const tb = lb && v.place!.leaf.shape === "picture" ? lb
            : labelTextBox(leafless ? v.lp : leafTextView(v.lp), leafless ? v.fontPx : v.px, measure(v.lp));
          const textBox = { minX: v.sx + tb.minX, maxX: v.sx + tb.maxX, minY: v.sy + tb.minY, maxY: v.sy + tb.maxY };
          const box = lb
            ? { minX: v.sx + Math.min(lb.minX, tb.minX), maxX: v.sx + Math.max(lb.maxX, tb.maxX), minY: v.sy + Math.min(lb.minY, tb.minY), maxY: v.sy + Math.max(lb.maxY, tb.maxY) }
            : textBox;
          const nsx = v.lp.nodeX * scale + txc;
          const nsy = v.lp.nodeY * scale + tyc;
          const lift = Math.hypot(v.rex - nsx, v.rey - nsy);
          const layerItem: LayerItem = {
            id: v.lp.blockId, kind: v.lp.kind, depth: v.lp.depth, weight: v.weight, box, textBox,
            rayUx: lift > 0 ? (v.rex - nsx) / lift : 0, rayUy: lift > 0 ? (v.rey - nsy) / lift : 0, lift,
          };
          if (selected) layerItem.selected = true;
          // A still's extent holds what it draws: a name its mask leaves out takes no room, only its leaf's shape.
          if (still && !v.ghost) {
            const drawn = (stillMask?.textOf?.(v.lp) ?? true) ? box
              : lb ? { minX: v.sx + lb.minX, maxX: v.sx + lb.maxX, minY: v.sy + lb.minY, maxY: v.sy + lb.maxY } : null;
            if (drawn) stillBoxes.push({ id: v.lp.blockId, box: drawn });
          }
          if (lb && v.place!.leaf.shape === "picture") layerItem.picture = true;
          if (v.lp.frond === true) {
            layerItem.frond = true;
            if (spanPlan.get(v.lp.branchId)?.thinned && !selected) layerItem.thinned = true;
          }
          items.push(layerItem);
        }
        // Animation frames (the run crossfade, the label ease, the pulse, a
        // reveal) are at the settle's camera: they re-use its targets while
        // the placed set is unchanged; a label joining or leaving re-places.
        // A still frame places its labels afresh (no hysteresis, no ease).
        if (currentOpts.still) { layerTargets = new Map(); layerFade.clear(); }
        const reuse = (fadeFrame || loopFrame) && items.length === layerTargets.size &&
          items.every((it) => layerTargets.has(it.id));
        if (!reuse) layerTargets = layoutLabelLayers(items, styling.labelLayers, layerTargets);
        const easeMs = styling.labelLayers.fadeMs ?? LAYER_FADE_MS;
        // The previous redraw's JS, the last measured whole frame, or this redraw's JS so far.
        const cost = Math.max(lastRedrawMs, lastFrameMs, performance.now() - __t0);
        layerFade.fadeMs = currentOpts.still || cost > easeGateMs() ? 0 : easeMs;
        layerDrawn = layerFade.update(layerTargets, layerNow());
        for (const { id, box } of stillBoxes) {
          const d = layerDrawn.get(id);
          const dx = d?.dx ?? 0, dy = d?.dy ?? 0;
          growExtent(box.minX + dx, box.minY + dy, box.maxX + dx, box.maxY + dy);
        }
        for (const v of visibleLabels) {
          const d = layerDrawn.get(v.lp.blockId);
          v.drawn = d;
          if (!d || (d.dx === 0 && d.dy === 0)) continue;
          // A label is never removed: it lies behind the winner's leaf.
          v.sx += d.dx;
          v.sy += d.dy;
          v.rex += d.dx;
          v.rey += d.dy;
        }
      } else {
        layerTargets = new Map();
        layerFade.clear();
      }
      lastLayerDrawn = layerDrawn ?? new Map();
      // A still's ghosts took part in the placement only: none is drawn.
      if (ghosts > 0) {
        let w = 0;
        for (let r = 0; r < visibleLabels.length; r++) { const v = visibleLabels[r]!; if (!v.ghost) visibleLabels[w++] = v; }
        visibleLabels.length = w;
      }

      // ── Switch to screen / device space for text ───────────────────────────
      // dpr-only transform: 1 unit = 1 CSS px, device scaling handled by dpr.
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // ── Agent-branch beacons ───────────────────────────────────────────────
      // A min-size pulsing glow at each agent-bound meristem so the branch stays
      // findable when zoomed out (its stem + label shrink below visibility; the
      // glow's radius is floored to a screen minimum). The glow FADES IN as the
      // branch shrinks and OUT as you zoom in and the branch becomes legible, so
      // it never clutters up close. Uses the same pulse + the branch's colour(s).
      // With the wood over the labels they paint after it (woodOver below).
      const paintBeacons = (): void => {
      if (styling.agentGlow.orb && meristemColorsByBlockId.size > 0) {
        const GLOW_MIN_PX = 22;     // halo never shrinks below this
        const GLOW_FADE_FROM = 6;   // full glow when the meristem font ≤ 6px (far)
        const GLOW_FADE_TO = 16;    // glow gone when the meristem font ≥ 16px (near)
        for (const lp of labelParams) {
          if (lp.kind !== "meristem") continue;
          // Furl cull: skip the glow halo for a meristem hidden by unfurling
          // state — otherwise a furled tinted branch would still beacon even
          // though its stem/body/label are culled above.
          if (hiddenBlockIds.has(lp.blockId) || expandAffordanceBlockIds.has(lp.blockId)) continue;
          const colors = meristemColorsByBlockId.get(lp.blockId);
          if (!colors) continue;
          const bx = lp.nodeX * scale + txc;
          const by = lp.nodeY * scale + tyc;
          if (bx < -GLOW_MIN_PX || bx > cssWidth + GLOW_MIN_PX ||
              by < -GLOW_MIN_PX || by > cssHeight + GLOW_MIN_PX) continue;
          const screenFont = lp.intrinsicFontSize * scale;
          const fade = Math.max(0, Math.min(1, (GLOW_FADE_TO - screenFont) / (GLOW_FADE_TO - GLOW_FADE_FROM)));
          if (fade <= 0) continue;
          const r = Math.max(GLOW_MIN_PX, screenFont * 1.6);
          const [gr, gg, gb] = tintRgb(colors);
          const a = pulseAlpha(lp.branchId) * fade * 0.85;
          const grad = ctx.createRadialGradient(bx, by, 0, bx, by, r);
          grad.addColorStop(0, `rgba(${gr},${gg},${gb},${a})`);
          grad.addColorStop(0.45, `rgba(${gr},${gg},${gb},${a * 0.5})`);
          grad.addColorStop(1, `rgba(${gr},${gg},${gb},0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(bx, by, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      };
      if (!woodOverLabels) paintBeacons();

      // Lift tethers: a screen-space ray extension from the world ray's end
      // to the lifted title, so a lifted meristem never floats untethered.
      if (styling.projection.meristemLiftEm > 0) {
        const ray = styling.projection.ray;
        const [tr, tg, tb] = parseHexColor(ray.stroke);
        ctx.save();
        ctx.strokeStyle = `rgba(${tr},${tg},${tb},${ray.opacity})`;
        ctx.lineWidth = Math.max(MIN_RAY_SCREEN_PX, ray.width * scale);
        ctx.beginPath();
        for (const v of visibleLabels) {
          if (v.rex === v.sx0 && v.rey === v.sy0) continue;
          if (titleOff(v.lp)) continue;
          // Too short to see (TETHER_DROP_PX).
          if (Math.abs(v.rex - v.sx0) < TETHER_DROP_PX && Math.abs(v.rey - v.sy0) < TETHER_DROP_PX &&
              Math.hypot(v.rex - v.sx0, v.rey - v.sy0) < TETHER_DROP_PX) continue;
          ctx.moveTo(v.sx0, v.sy0);
          ctx.lineTo(v.rex, v.rey);
        }
        for (let k = 0; k < tinyTethers.length; k += 4) {
          ctx.moveTo(tinyTethers[k]!, tinyTethers[k + 1]!);
          ctx.lineTo(tinyTethers[k + 2]!, tinyTethers[k + 3]!);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Leaf mode (desktop): every label paints in its leaf; text → dots →
      // filled leaf as it shrinks. No single dot, no bead.
      const items: LeafLabel[] = [];
      const unpainted: LeafLabel[] = [];
      const onPath = pathMeristemsOf(plant, selectedBlockIds);
      const anyOnPath = onPath.size > 0;
      const anyAgent = meristemColorsByBlockId.size > 0;
      const anyFilledRayW = filledRayW.size > 0;
      const leafItemOf = (v: VisibleLabel): LeafLabel => {
        const lp = v.lp;
        const agentColors = anyAgent && lp.kind === "meristem" ? meristemColorsByBlockId.get(lp.blockId) : undefined;
        const agentLabel = agentColors ? tintColor(agentColors) : undefined;
        const inRevealScope = liefTextRevealScope !== null && liefTextRevealScope.has(lp.blockId);
        const labelFading = fading || ((lp.kind === "lief" || lp.kind === "meristem") && liefTextReveal < 1 && inRevealScope);
        const alpha = styling.projection.lightOpacity
          * (labelFading ? fadeAlpha(lp.blockId, lp.branchId, lp.kind) : 1)
          * v.fileAlpha
          * (agentLabel && agentColors!.length === 1 ? pulseAlpha(lp.branchId) : 1);
        // The placement's text alpha: the text fades as higher liefs cover it.
        const drawn = v.drawn;
        const isx = v.sx, isy = v.sy;
        const textAlpha = drawn?.textAlpha ?? 1;
        const rdx = lp.anchorX - lp.nodeX, rdy = lp.anchorY - lp.nodeY;
        const rlen = Math.hypot(rdx, rdy);
        // The petiole continues the ray: the ray pass's width (depth-scaled
        // world width, screen floor) and alpha (fade × run fill, no lightOpacity).
        const rw = leafMode
          ? ((anyFilledRayW ? filledRayW.get(lp.blockId) : undefined) ?? (v.idx >= 0 ? rayWByLabel[v.idx] : rayWByBlock.get(lp.blockId)))
          : undefined;
        const item: LeafLabel = {
          lp, weight: v.weight, sx: isx, sy: isy, fontPx: v.fontPx, px: v.px, alpha,
          rayEndX: v.rex, rayEndY: v.rey,
          rayWidthPx: Math.max(MIN_RAY_SCREEN_PX, (rw ?? styling.projection.ray.width) * scale),
          rayAlpha: (fading ? fadeAlpha(lp.blockId, v.idx >= 0 ? labelBranch[v.idx] : branchOf(lp.blockId)) : 1) * v.fileAlpha,
          rayUx: rlen > 0 ? rdx / rlen : (lp.anchorH === "right" ? -1 : 1), rayUy: rlen > 0 ? rdy / rlen : 0,
          // The text is pale ice (spec §5): the selection, type and folder
          // colours live in the lief (liefHue); an agent tint and a frond's
          // text colour still reach a folder's name.
          color: agentLabel ?? (lp.kind === "meristem" ? (lp.frond ? styling.frond.text : folderNameColor(v.decision.order ?? 0)) : fileNameColor(styling.leaf, lp.color)),
          textAllowed: textAlpha > 0 && (stillMask?.textOf?.(lp) ?? true),
          textAlpha,
          // Styled selected below, by styledSelected (the held lens's block
          // only while shown by itself). Pinned either way.
          selected: false,
        };
        // Before styledSelected: a culled name is undrawn, as the overlay sees it.
        if (drawn?.culled) item.culled = true;
        if (v.selected && styledSelected(lp.blockId, item, v.place?.leaf ?? null)) item.selected = true;
        if (v.selected) item.pinned = true;
        if (v.selected && lp.blockId === lensHolder) item.lensHeld = true;
        if (v.place?.leaf.shape === "picture") item.picture = true;
        if (anyOnPath && onPath.has(lp.blockId)) item.onPath = true;
        return item;
      };
      for (const v of visibleLabels) {
        const item = leafItemOf(v);
        // Every label stays a light / lens / hit item; only what the painter can
        // paint is sorted. The rest follow, unsorted: the painter skips them.
        // (The tiny ones were only noted: tinyMake makes theirs when asked.)
        lastLeafItems.push({ it: item, fileAlpha: v.fileAlpha });
        (mayPaint(item, styling.leaf) ? items : unpainted).push(item);
      }
      tinyMake = (t: TinyLabel): LeafItemEntry => {
        const v: VisibleLabel = {
          lp: t.lp, decision: t.decision, weight: t.decision.weight, sx: 0, sy: 0, sx0: 0, sy0: 0, rex: 0, rey: 0, place: null,
          fontPx: t.fontPx, px: t.px, fileAlpha: t.fileAlpha, selected: false, idx: t.idx, drawn: undefined,
        };
        placeVisible(v);
        return { it: leafItemOf(v), fileAlpha: t.fileAlpha };
      };
      // Paint order: lowest priority first, so higher layers' leaves lie over it.
      // A selected label (big or not) paints last, on top (its text is never faded).
      // comparePriorityKey(b, a) on {id, kind, depth, weight}, inlined so a
      // comparison allocates nothing.
      items.sort((a, b) => {
        const sa = a.pinned === true, sb = b.pinned === true;
        if (sa !== sb) return sa ? 1 : -1;
        const pa = a.lp, pb = b.lp;
        if (pb.kind !== pa.kind) return pb.kind === "meristem" ? -1 : 1;
        // Pictures under text liefs (label-layers' picture rank).
        if (!!a.picture !== !!b.picture) return a.picture ? -1 : 1;
        if (pb.depth !== pa.depth) return pb.depth - pa.depth;
        if (b.weight !== a.weight) return a.weight - b.weight;
        return pb.blockId < pa.blockId ? -1 : pb.blockId > pa.blockId ? 1 : 0;
      });
      for (const it of unpainted) items.push(it);
      if (!woodOverLabels) strokeStemFloors(scale, dpr, txc, tyc);
      // The wood over the labels: painted once every unpinned label is down,
      // under the pinned (selected) ones, the beacons and the agent pips. From
      // this screen space into the world transform and back (save / restore).
      const woodOver = (): void => {
        ctx.save();
        ctx.setTransform(s, 0, 0, s, txc * dpr, tyc * dpr);
        paintWood();
        ctx.restore();
        // Destination-over (beneath all), so its place in the order is free.
        strokeStemFloors(scale, dpr, txc, tyc);
        // At full alpha, whatever the last unpinned label left (its own state kept apart).
        ctx.save();
        ctx.globalAlpha = 1;
        paintBeacons();
        ctx.restore();
      };
      drawLeafLabels(ctx, items, styling, {
        measure, icons: iconSprites, dpr, pic: picOfDrawn, pictures: currentOpts.pictures, overflow: picOverflow,
        ...(styling.agentGlow.pips && anyAgent ? { pips: agentPipsPaint } : {}),
        ...(styling.agentGlow.seedBadges && seedBadgeBlockIds.size > 0 ? { badge: seedBadgePaint } : {}),
        ...(woodOverLabels ? { beforePinned: woodOver } : {}),
      });

      // Restore world transform (geometry below draws in world space).
      ctx.restore();
      // Stale (tx, not the overscan's txc) and unreachable: nothing draws in world space after it. Kept as it is
      // because the draw-op goldens record this call.
      ctx.setTransform(s, 0, 0, s, tx * dpr, ty * dpr);
      ctx.globalAlpha = 1;
    }
    // No label pass (no decisions): the wood over what was painted.
    if (woodOverLabels && !woodPainted) {
      // Its transform, alpha and line caps are not left to the next frame.
      ctx.save();
      ctx.setTransform(s, 0, 0, s, txc * dpr, tyc * dpr);
      paintWood();
      ctx.restore();
    }
    const __tLabels1 = performance.now();

    // ── 5. Selection ──────────────────────────────────────────────────────────
    // No ring: a selected lief takes its border in the label pass
    // (styledSelected: the held lens's own block only while shown by itself,
    // in white; any other in the selection glow's colour), and the light
    // overlay's held lens marks the rest. Nothing to do here.
    // A selected file inside a lief run is the same: its filled label carries
    // its block id, and pinning keeps its run built (`filledBlock` finds it).
    // NOTE: the old placeholder dot loop (collectDotPositions / block.position)
    // has been removed — it was a Slice-1 stand-in. The real dot representation
    // is the "single-dot" tier rendered above at the ray endpoint.
    __redrawCount++;
    // Timing is cheap (subtractions of timestamps already taken above) so it's
    // computed unconditionally — only the console.debug line stays gated
    // behind window.__LIEF_PERF. onRedrawTimed is flag-independent: a host
    // (e.g. the spike page) can read the actual skeleton/label redraw cost
    // without flipping __LIEF_PERF or scraping console output.
    const __total = performance.now() - __t0;
    const __labelsMs = __tLabels1 - __tLabels0;
    lastRedrawMs = __total;
    lastPaintEnd = performance.now();
    currentOpts.onRedrawTimed?.({
      totalMs: __total, labelsMs: __labelsMs + __decisionsMs, visibleLabels: __visibleLabels,
      filledRuns: filledRuns.length, filledFiles: __filledFiles,
    });
    currentOpts.onAfterRedraw?.();
    // At rest, ask for the pictures this redraw painted (the source dedupes).
    if (!(currentOpts.inMotion?.() ?? false)) askPictures();
    // An envelope the light's file lens can reach is on screen: warm the
    // factory in quiet time (once per plant; a pending warm is not re-armed).
    if (envelopesInView > 0 && warmJob && cancelWarm === null && currentOpts.warmFiles) {
      cancelWarm = currentOpts.warmFiles(warmJob);
    }
    // Keep the crossfade going until every run's displayed fill settles.
    if (runTable && runFadeRaf === null && layerFadeRaf === null && runFade.animating(fadeNow)) {
      runFadeRaf = win.requestAnimationFrame(runFadeLoop);
    }
    if (layerFadeRaf === null && runFadeRaf === null && pulseRaf === null && revealRaf === null &&
        layerFade.animating(layerNow())) {
      layerFadeRaf = win.requestAnimationFrame(layerFadeLoop);
    } else if (!currentOpts.still && !fadeFrame && !loopFrame && frameProbeRaf === null && lastFrameMs > easeGateMs() &&
        styling.labelLayers.enabled && layerFadeRaf === null) {
      probeFrame();
    }
    // Perf instrumentation — gated behind window.__LIEF_PERF so it's available
    // for tuning but silent by default. Set window.__LIEF_PERF = true to log.
    if ((window as unknown as { __LIEF_PERF?: boolean }).__LIEF_PERF) {
    const __stemsMs = __tStems1 - __tStems0;
    const __bodiesMs = __tBodies1 - __tBodies0;
    const __raysMs = __tRays1 - __tRays0;
    console.debug(
      `[skeleton] redraw#${__redrawCount} total=${__total.toFixed(1)}ms` +
      ` · decisions=${__decisionsMs.toFixed(1)}ms stems=${__stemsMs.toFixed(1)}ms` +
      ` bodies=${__bodiesMs.toFixed(1)}ms rays=${__raysMs.toFixed(1)}ms` +
      ` labels=${__labelsMs.toFixed(1)}ms` +
      ` · ${__visibleLabels}/${labelParams.length} visible/total labels`,
    );
    }
  };

  const onWinResize = (): void => resize();
  const deferFirstPaint = opts.deferInitialRedraw === true;
  if (deferFirstPaint) {
    // Size the backing store only; the host's first fit commit paints. If the
    // size isn't usable yet, the first usable resize() paints (hasPainted false).
    const size = backingStoreSize(canvas.clientWidth, canvas.clientHeight, pixelRatioNow());
    if (size) { canvas.width = size.width; canvas.height = size.height; }
  } else {
    resize();
  }
  win.addEventListener("resize", onWinResize);
  // DPR can change without a resize event (pop-out dragged to a different-DPR
  // monitor at the same CSS size). resize() re-reads win.devicePixelRatio.
  const stopDprWatch = watchDevicePixelRatio(win, resize);
  // The Obsidian side panel / HUD opening (and other CSS layout changes) resize
  // the canvas WITHOUT firing window.resize. Observe the element directly so the
  // backing store + redraw track the new CSS size — otherwise the bitmap is
  // stretched/compressed and hit targets drift off the painted text.
  //
  // Construct from the CANVAS'S OWN window (`win`, resolved above), never the
  // global: in an Obsidian pop-out the canvas lives in another document, and
  // observations are gathered per-document — a main-window observer never fires
  // for it. Until this used `win`, the paragraph above described exactly what
  // popped-out corals did on a pane split.
  const RO = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  let ro: ResizeObserver | null = null;
  if (typeof RO !== "undefined") {
    ro = new RO(() => resize());
    ro.observe(canvas);
  }

  const handle: SkeletonCanvasHandle = {
    redraw(tx: number, ty: number, scale: number) {
      redraw(tx, ty, scale);
    },
    measureStill(tx: number, ty: number, scale: number) {
      // Everything a redraw decides, places and measures, with its raster calls made to do nothing (shadowed on
      // this context, then given back): the extent is made from the placed boxes, never from pixels.
      const own = ctx as unknown as Record<string, unknown>;
      for (const k of DRY_CALLS) own[k] = dryCall;
      try {
        redraw(tx, ty, scale);
      } finally {
        for (const k of DRY_CALLS) delete own[k];
      }
    },
    redrawLast() {
      redraw(lastTx, lastTy, lastScale);
    },
    picturesChanged(dimsChanged: boolean) {
      if (dimsChanged) unitBoxes = new WeakMap();
      redraw(lastTx, lastTy, lastScale);
    },
    askPictures() {
      askPictures();
    },
    contentBounds() {
      // Asked after every redraw at rest (the overview capture), and it boxes
      // every label's wrapped text: kept while the plant, its labels and its
      // wood are the same objects (each is replaced, never changed in place).
      const m = boundsMemo;
      if (!m || m.plant !== plant || m.labels !== labelParams || m.wood !== plantWoodNow) {
        boundsMemo = { plant, labels: labelParams, wood: plantWoodNow, bounds: contentBoundsFrom(plant, labelParams, plantWoodNow) };
      }
      const b = boundsMemo!.bounds;
      return { min: { x: b.min.x, y: b.min.y }, max: { x: b.max.x, y: b.max.y } };
    },
    fitExtents(at?: FitSizesAt) {
      // Kept while the plant and its labels are the same objects, the measure
      // the same (a cleared measurer hands out new ones: a face has loaded),
      // the knobs that size a title and the fit scale and viewport unchanged.
      const face = measure({ kind: "meristem" });
      const key = titleExtentsKey(styling);
      const atKey = at ? `${at.scale}|${at.width}|${at.height}` : "";
      const m = extentsMemo;
      if (!m || m.plant !== plant || m.labels !== labelParams || m.face !== face || m.key !== key || m.boosted !== currentBoostedBranchIds || m.at !== atKey) {
        const sizes = at ? at.sizes(at.scale, { width: at.width, height: at.height }) : undefined;
        extentsMemo = {
          plant, labels: labelParams, face, key, boosted: currentBoostedBranchIds, at: atKey,
          extents: titleFitExtents(plant, labelParams, styling, measure, currentBoostedBranchIds, sizes),
        };
      }
      return extentsMemo!.extents;
    },
    batchRedraws(fn: () => void, paint = true) {
      batchDepth++;
      try { fn(); } catch (err) {
        // A half-applied change is never painted: unwind and rethrow (the
        // outermost batch drops what was asked; the next redraw paints).
        batchDepth--;
        if (batchDepth === 0) batchAsked = "none";
        throw err;
      }
      batchDepth--;
      if (batchDepth === 0 && !paint) batchAsked = "none";
      if (batchDepth === 0 && batchAsked !== "none") {
        const fade = batchAsked === "fade";
        batchAsked = "none";
        if (!destroyed) redraw(lastTx, lastTy, lastScale, fade);
      }
    },
    setPlant(
      nextPlant: Plant,
      nextOpts?: SkeletonCanvasOptions,
      nextProjConfigById?: Map<string, ProjectionConfig>,
      nextMeristemLabelById?: Map<string, string> | null,
      nextBoostedBranchIds?: Set<string>,
    ) {
      // Block ids are minted per build (blk_N names another block after a
      // rebuild or a growth step): the placement's hysteresis and ease restart.
      if (nextPlant !== plant) { layerTargets = new Map(); layerFade.clear(); lastLayerDrawn = new Map(); }
      plant = nextPlant;
      recomputeExpandAffordances(nextPlant);
      if (nextOpts !== undefined) currentOpts = nextOpts;
      if (nextProjConfigById !== undefined) currentProjConfigById = nextProjConfigById;
      if (nextMeristemLabelById !== undefined) currentMeristemLabelById = nextMeristemLabelById;
      if (nextBoostedBranchIds !== undefined) currentBoostedBranchIds = nextBoostedBranchIds;
      bodies = collectBodies(nextPlant);
      rayParams = collectRayParams(nextPlant, styling, currentProjConfigById);
      labelParams = collectLabelParams(
        nextPlant, styling, currentProjConfigById, currentMeristemLabelById, currentBoostedBranchIds,
      );
      // Pooled label records reference the old plant's params: let them go.
      visiblePool.length = 0;
      visibleLabels.length = 0;
      sortScratch.length = 0;
      blockBranchId = buildBlockBranchId(nextPlant);
      rebuildRuns(nextPlant);
      // Rebuild the static stem geometry cache for the new plant.
      stemCache = buildStemCache(nextPlant, ctx, styling);
      plantWoodNow = woodOf(nextPlant, styling.wood);
      indexStems(nextPlant);
      frondBranchIds = new Set(nextPlant.branches.filter((b) => b.frond).map((b) => b.id));
      spanGroups = spanGroupsFor(nextPlant);
      redraw(lastTx, lastTy, lastScale);
    },
    updateStemWidthFn(fn: (branchId: string) => number) {
      currentOpts = { ...currentOpts, stemWidthForBranch: fn };
    },
    setSelected(blockId: string | null) {
      selectedBlockIds = blockId === null ? new Set() : new Set([blockId]);
      redraw(lastTx, lastTy, lastScale);
    },
    setSelectedMany(blockIds: ReadonlySet<string>) {
      selectedBlockIds = new Set(blockIds);
      redraw(lastTx, lastTy, lastScale);
    },
    setLensHolder(blockId: string | null) {
      lensHolder = blockId;
    },
    setAgentTints(meristemColors: Map<string, string[]>, stemColors: Map<string, string[]>) {
      meristemColorsByBlockId = meristemColors;
      stemColorsByBranchId = stemColors;
      for (const id of timedPulses.keys()) if (!stemColors.has(id)) timedPulses.delete(id);
      syncPulse();
      redraw(lastTx, lastTy, lastScale);
    },
    pulseBranch(branchId: string, ms: number) {
      if (!stemColorsByBranchId.has(branchId)) return;
      if (lastRedrawMs > TIMED_PULSE_MAX_REDRAW_MS) return;
      timedPulses.set(branchId, { ms, startTs: null });
      syncPulse();
    },
    setSeedBadges(blockIds: ReadonlySet<string>) {
      if (blockIds.size === 0 && seedBadgeBlockIds.size === 0) return;
      seedBadgeBlockIds = blockIds;
      redraw(lastTx, lastTy, lastScale);
    },
    setSpectralShift(on: boolean) {
      spectralShift = on;
      redraw(lastTx, lastTy, lastScale);
    },
    setNodeMetadata(_summaryByName: Map<string, string>) {
      // not drawn in leaf mode; kept for Agent Integration
    },
    setStableMeristems(on: boolean): void {
      stableMeristems = on;
    },
    setFurlState(nextHiddenBranchIds: ReadonlySet<string>, nextHiddenBlockIds: ReadonlySet<string>): void {
      hiddenBranchIds = nextHiddenBranchIds;
      hiddenBlockIds = nextHiddenBlockIds;
      if (deferFirstPaint && !hasPainted) return; // the host's first commit paints
      redraw(lastTx, lastTy, lastScale);
    },
    *warmSteps(scale: number) {
      ensureByIdx();
      yield;
      const pw = plantWoodNow;
      if (!pw) return;
      // As drawWood walks and picks them (the whole coral in view): a subtree too small to see is never built.
      const stack = pw.roots.slice();
      let n = 0;
      while (stack.length > 0) {
        if (++n % 400 === 0) yield;
        const i = stack.pop()!;
        const br = plant.branches[i]!;
        if (woodSubtreeCulled(br, scale, styling.wood.cullPx)) continue;
        for (const k of pw.kids[i]!) stack.push(k);
        const wb = pw.branches[i]!;
        const lod = pickLod(wb, scale);
        if (wb.frondLod) wb.frondLod(lod === wb.lod(0) ? 0 : lod === wb.lod(1) ? 1 : 2);
      }
    },
    drawnExtent() {
      return stillExtent ? { ...stillExtent } : null;
    },
    setStillMask(mask: StillMask | null): void {
      hiddenBranchIds = mask?.hiddenBranchIds ?? new Set();
      hiddenBlockIds = mask?.hiddenBlockIds ?? new Set();
      stillMask = mask;
    },
    setBlockAlpha(alphaById: Map<string, number> | null): void {
      // Store only — the transition-frame caller drives setPlant → redraw right
      // after, so a redraw here would paint against the stale plant.
      currentAlphaById = alphaById;
    },
    setLiefTextReveal(frac: number, scopeBlockIds: ReadonlySet<string> | null = null): void {
      // Store only — mirrors setBlockAlpha: the caller drives the redraw.
      liefTextReveal = clampUnitInterval(frac);
      liefTextRevealScope = scopeBlockIds;
    },
    beginReveal(branchIds: string[], durationMs: number): void {
      if (branchIds.length === 0) return;
      // A fresh call supersedes/extends any in-flight reveal: restart the
      // start time for every listed branch (including ones already tracked)
      // and adopt the new duration for the whole map.
      // WIN's clock, not the ambient one: the reveal loop runs on
      // win.requestAnimationFrame, and a pop-out window's performance
      // timeline has its own origin — mixing clocks breaks the ramp there.
      const now = win.performance.now();
      revealDurationMs = durationMs;
      for (const branchId of branchIds) revealStartByBranch.set(branchId, now);
      if (revealRaf === null) {
        revealRaf = win.requestAnimationFrame(revealLoop);
      }
    },
    lightPointOf(blockId: string, at?: { x: number; y: number }, near?: { x: number; y: number }): { sx: number; sy: number } | null {
      const entry = lightEntryOf(blockId, near);
      if (!entry) return null;
      const hb = hitBoxOf(entry);
      if (hb === 0) return null;
      const unit = (v: number | undefined): number => (v === undefined || !Number.isFinite(v) ? 0 : Math.max(-1, Math.min(1, v)));
      const cx = (hb.x0 + hb.x1) / 2, cy = (hb.y0 + hb.y1) / 2;
      const hx = (hb.x1 - hb.x0) / 2, hy = (hb.y1 - hb.y0) / 2;
      // The hit box bounds the leaf and the text box; the asked point may fall
      // in its padding or outside the leaf's shape: halve toward the centre.
      let ax = unit(at?.x), ay = unit(at?.y);
      for (let i = 0; i < 6; i++) {
        const sx = cx + ax * hx, sy = cy + ay * hy;
        if (drawnLabelAt(sx, sy, [entry]) === blockId) return { sx, sy };
        ax /= 2; ay /= 2;
      }
      return drawnLabelAt(cx, cy, [entry]) === blockId ? { sx: cx, sy: cy } : null;
    },
    heldStemOf,
    heldTargetOf(blockId: string, near?: { x: number; y: number }): LightLabelTarget | LightFileTarget | null {
      const entry = lightEntryOf(blockId, near);
      if (entry) {
        const { leaf } = resolveNear(entry, entry.it.sx, entry.it.sy);
        return { ...labelTargetOf(entry.it, leaf, 0), under: true };
      }
      if (!(lastScale > 0)) return null;
      const lp = envelopeFileWindow(blockId)?.labels.find((l) => l.blockId === blockId);
      return lp ? fileTargetOf(lp, 0, true) : null;
    },
    selectedOthers(): string[] {
      const out: string[] = [];
      for (const id of selectedBlockIds) if (id !== lensHolder) out.push(id);
      return out;
    },
    viewBox() {
      return { ...lastViewBox };
    },
    labelsInView(): string[] {
      const v = lastViewBox;
      const out: string[] = [];
      for (const entry of lastLeafItems) {
        const it = entry.it;
        // Only what the painter paints: a made tiny label (tinyNear) is not.
        if (entry.fileAlpha < 0.99 || !(it.alpha > 0) || !mayPaint(it, styling.leaf)) continue;
        const hb = hitBoxOf(entry);
        if (hb === 0) continue;
        if (hb.x0 >= v.x0 && hb.x1 <= v.x1 && hb.y0 >= v.y0 && hb.y1 <= v.y1) out.push(it.lp.blockId);
      }
      return out;
    },
    litNear(sx: number, sy: number, radiusPx: number, heldId?: string): LightTarget[] {
      const out: LightTarget[] = [];
      if (!(radiusPx > 0)) return out;
      // The labels found near the cursor: the only ones the click rule below asks.
      const nearEntries: LeafItemEntry[] = [];
      tinyNear(sx, sy, radiusPx);
      for (const entry of lastLeafItems) {
        const { it } = entry;
        let rej = entry.rej;
        if (rej === undefined) {
          rej = 0;
          litStats.rejectBoxes++;
          if (!(entry.fileAlpha < 0.99 || !(it.alpha > 0) || !(it.px > 0))) {
            const leafless = leaflessLabel(it.lp.kind);
            const { u, fromLeaf } = unitBoxOf(it.lp, leafless);
            const k = preRejectScale(fromLeaf, it.px, it.fontPx);
            rej = { x0: it.sx + k * u.minX, x1: it.sx + k * u.maxX, y0: it.sy + k * u.minY, y1: it.sy + k * u.maxY };
          }
          entry.rej = rej;
        }
        if (rej === 0) continue;
        // Exact pre-reject (the same box, scaled): nothing is built for a far label.
        if (Math.max(rej.x0 - sx, 0, sx - rej.x1) >= radiusPx || Math.max(rej.y0 - sy, 0, sy - rej.y1) >= radiusPx) continue;
        const { leaf, d } = resolveNear(entry, sx, sy);
        if (d >= radiusPx) continue;
        nearEntries.push(entry);
        out.push(labelTargetOf(it, leaf, d));
      }
      // Stems (targets only with stemPools on) and the branch light: the
      // nearest stem's folder is the one promoted label target (its real box
      // distance, maybe beyond the radius).
      // A drawn label under the cursor outranks it, as it does a click (the
      // light previews exactly what a click selects).
      // The label a click here selects (the click's own rule) — the only label
      // that may take the lens (founder 25 Oct: no lens beyond a lief's end).
      // The one lensed now (heldId) keeps it LENS_EXIT_PX farther out.
      const under = drawnLabelAt(sx, sy, nearEntries);
      let lensId = under;
      if (lensId === null && heldId !== undefined) {
        const held = nearEntries.find((e) => e.it.lp.blockId === heldId);
        if (held) lensId = drawnLabelAt(sx, sy, [held], HIT_PAD_PX + LENS_EXIT_PX);
      }
      if (lensId !== null) {
        const at = out.findIndex((t) => t.kind === "label" && t.id === lensId);
        if (at >= 0) out[at] = { ...(out[at] as LightLabelTarget), under: true };
      }
      const promoted = promotedBranchAt(sx, sy, radiusPx, styling.cursorLight.stemPools ? out : undefined, litHeld);
      let entry = promoted === null ? undefined : branchIdx().folder.get(promoted);
      if (entry) {
        // A drawn label under the cursor, or the lens held on one (its exit band), outranks the wood.
        const keep = under ?? lensId;
        if (keep !== null && keep !== entry.it.lp.blockId) {
          litStats.yields++; litStats.lastYield = { drawn: keep, folder: entry.it.lp.blockId };
          entry = undefined;
        }
      }
      litHeld = entry ? promoted : null;
      // One branch lit whole: the promoted one, else the one whose folder name is lensed.
      const wholeOf = entry ? promoted : (lensId === null ? undefined : nearEntries.find((e) => e.it.lp.blockId === lensId && e.it.lp.kind === "meristem")?.it.lp.branchId);
      const whole = wholeOf ? wholeStemOf(wholeOf) : null;
      if (whole) out.push(whole);
      if (entry) {
        const it = entry.it;
        const { leaf, d } = resolveNear(entry, sx, sy);
        const undrawn = !folderNameShown(it);
        const at = out.findIndex((t) => t.kind === "label" && t.id === it.lp.blockId);
        if (at >= 0) out.splice(at, 1);
        out.push({ kind: "label", id: it.lp.blockId, d, item: it, leaf, promoted: true, ...(undrawn ? { undrawn: true as const } : {}), ...(lensId === it.lp.blockId ? { under: true as const } : {}) });
      }
      return out.sort((a, b) => a.d - b.d);
    },
    fileNear(sx: number, sy: number, radiusPx: number, heldId?: string): LightFileTarget[] {
      if (!runTable || !fileMake || !(radiusPx > 0) || !(lastScale > 0)) return [];
      const s = lastScale, tx = lastTxc, ty = lastTyc;
      const wx = (sx - tx) / s, wy = (sy - ty) / s;
      /** The file's slot (the lens's reach, as tight as a click's): its
       *  would-be lief — the shape a click would hit were the run filled
       *  (hitLabel, at the run's decision) — plus `pad`; with no such shape,
       *  within `pad` of its anchor (ray end). */
      const inSlot = (lp: LabelParams, pad: number): boolean => {
        const acc: LabelHitAcc = { s, leaf: null, nodeId: null, nodeDist: Infinity };
        if (hitLabel(lp, wx, wy, acc, pad)) return acc.leaf?.id === lp.blockId;
        return Math.hypot(sx - (lp.anchorX * s + tx), sy - (lp.anchorY * s + ty)) <= pad;
      };
      let best: LightFileTarget | null = null;
      // The nearest file whose slot holds the cursor (it may differ from the nearest).
      let slotBest: LightFileTarget | null = null;
      const consider = (fr: FilledRun): void => {
        for (const b of fr.blocks) {
          const lp = fr.labels.find((l) => l.blockId === b.id);
          if (!lp) continue;
          const d = Math.hypot(sx - (b.position.x * s + tx), sy - (b.position.y * s + ty));
          if (!(d < radiusPx)) continue;
          const nearer = !best || d < best.d, slotNearer = !slotBest || d < slotBest.d;
          if (!nearer && !slotNearer) continue;
          const under = inSlot(lp, HIT_PAD_PX + (b.id === heldId ? LENS_EXIT_PX : 0));
          const ft = fileTargetOf(lp, d, under);
          if (nearer) best = ft;
          if (under && slotNearer) slotBest = ft;
        }
      };
      // Pass 1: the runs whose curve reaches the radius, with the file ordinal
      // nearest the cursor's projection onto the curve. With wood, a run's
      // files sit off the curve by its runWoodHalf (liefOffset, along the
      // normal: the ordinal still holds) on alternating sides, so a file is
      // at least dc − off from the cursor (dc: the curve's distance), and the
      // span (its endpoint files' box) is padded by off too.
      const cands: { dc: number; e: RunEntry; k: number }[] = [];
      // Only the runs whose span is near the cursor (spatial-grid.ts; null: all).
      const entries = runTable.entries;
      const qr = (radiusPx / s) * (1 + 1e-6) + 1e-6;
      const rg = gridOn ? runGridOf(runTable) : null;
      const near = rg ? rg.query(wx - qr, wy - qr, wx + qr, wy + qr, runQueryOut) : null;
      const nCand = near ? near.length : entries.length;
      for (let c = 0; c < nCand; c++) {
        const e = entries[near ? near[c]! : c]!;
        const offPx = (e.run.runWoodHalf ?? 0) * s, rp = radiusPx + offPx;
        if (sx < e.span.min.x * s + tx - rp || sx > e.span.max.x * s + tx + rp ||
            sy < e.span.min.y * s + ty - rp || sy > e.span.max.y * s + ty + rp) continue;
        const n = e.run.runCount ?? 0;
        if (!envelopeUsable(e)) continue;
        const sc = stemByBranch.get(e.branchId), arc = arcByBranch.get(e.branchId);
        const rs = e.run.runStart;
        if (!sc || !arc || !(arc > 0) || rs === undefined) continue;
        // Arc projection: the nearest point on the run's stretch of the sampled
        // branch curve. Files lie on it, so none is within radius if it is not.
        const sp = e.run.runSpacerSize!, lf = e.run.runLiefSize!;
        const tA = Math.min(1, Math.max(0, rs / arc)), tB = Math.min(1, Math.max(0, (rs + n * (sp + lf)) / arc));
        const i0 = Math.max(0, Math.floor(tA * CURVE_SAMPLES)), i1 = Math.min(CURVE_SAMPLES, Math.ceil(tB * CURVE_SAMPLES));
        const p = sc.pts;
        let dc = Infinity, ti = 0;
        for (let i = i0; i < i1; i++) {
          const px = p[2 * i]! * s + tx, py = p[2 * i + 1]! * s + ty;
          const vx = p[2 * i + 2]! * s + tx - px, vy = p[2 * i + 3]! * s + ty - py;
          const l2 = vx * vx + vy * vy;
          const u = l2 > 0 ? Math.min(1, Math.max(0, ((sx - px) * vx + (sy - py) * vy) / l2)) : 0;
          const d = Math.hypot(sx - (px + u * vx), sy - (py + u * vy));
          if (d < dc) { dc = d; ti = (i + u) / CURVE_SAMPLES; }
        }
        if (dc - offPx >= radiusPx) continue;
        cands.push({ dc: dc - offPx, e, k: arcOrdinal(ti * arc, rs, sp, lf, n) });
      }
      // Pass 2, nearest curve first: every file of a run is at least dc away
      // (dc: less the run's wood offset), so once dc ≥ the best distance no
      // later run can beat it.
      cands.sort((a, b) => a.dc - b.dc);
      for (const c of cands) {
        if (best && c.dc >= (best as LightFileTarget).d) break;
        // A 3-file window absorbs sampling error.
        consider(envelopeWindow(c.e, Math.max(0, c.k - 1), Math.min(c.e.run.runCount ?? 0, c.k + 2)));
      }
      const out: LightFileTarget[] = [];
      const nearest = best as LightFileTarget | null;
      if (nearest) out.push(nearest);
      const slotted = slotBest as LightFileTarget | null;
      if (slotted && slotted.id !== nearest?.id) out.push(slotted);
      // The held file: exact distance through a 1-file window, whatever the curve says.
      if (heldId !== undefined && heldId !== nearest?.id && heldId !== slotted?.id) {
        const fr = envelopeFileWindow(heldId);
        if (fr) {
          best = null;
          consider(fr);
          const h = best as LightFileTarget | null;
          if (h && h.id === heldId) out.push(h);
        }
      }
      return out.sort((a, b) => a.d - b.d);
    },
    releaseLight() {
      litHeld = null;
    },
    view() {
      return { tx: lastTxc, ty: lastTyc, scale: lastScale };
    },
    measure,
    picOf,
    placement() {
      return lastLayerDrawn;
    },
    hitTest(worldX: number, worldY: number, scale: number): string | null {
      // Every label shown in the last frame, by hitLabel's rule (the light's
      // drawnLabelAt asks the same rule of the drawn items under the cursor).
      const acc: LabelHitAcc = { s: scale, leaf: null, nodeId: null, nodeDist: Infinity };
      const consider = (lp: LabelParams): void => { hitLabel(lp, worldX, worldY, acc); };
      for (const lp of labelParams) consider(lp);
      // Files of runs drawn filled in the last redraw (displayed fill > 0), with
      // the same rules; a furled run's files are never targets.
      for (const { fr, fill: f } of lastFilledRuns) {
        if (hiddenBranchIds.has(fr.entry.branchId) || hiddenBlockIds.has(fr.entry.run.id)) continue;
        for (const lp of fr.labels) if (f > 0 || selectedBlockIds.has(lp.blockId)) consider(lp);
      }

      // A drawn label directly under the click wins (what you see).
      if (acc.leaf) return acc.leaf.id;
      // Founder (25 Oct): a branch is clickable — the click on its bare wood
      // selects the folder the light would lens
      // (the same scan and rule, whether or not the light is on).
      // The light's held branch keeps its wider exit reach here too, so the
      // click selects exactly what the light shows.
      // (No light, no hold: a disabled light's last promotion never widens a click.)
      const held = styling.cursorLight.enabled ? litHeld : null;
      const promoted = promotedBranchAt(worldX * lastScale + lastTxc, worldY * lastScale + lastTyc, 0, undefined, held);
      const folder = promoted === null ? undefined : branchIdx().folder.get(promoted);
      if (folder) return folder.it.lp.blockId;
      return acc.nodeId;
    },
    hitTestNear(worldX: number, worldY: number, scale: number, reachPx: number, allow?: (blockId: string) => boolean): string | null {
      const plain = handle.hitTest(worldX, worldY, scale);
      if (plain !== null || !(reachPx > 0)) return plain;
      // The nearest item by hitLabel's slack, among the labels hitTest considers.
      let best: { id: string; d: number; key: PriorityKey; dist: number } | null = null;
      const consider = (lp: LabelParams): void => {
        const at = (pad: number): LabelHitAcc => {
          const acc: LabelHitAcc = { s: scale, leaf: null, nodeId: null, nodeDist: Infinity };
          hitLabel(lp, worldX, worldY, acc, pad);
          return acc;
        };
        const far = at(reachPx).leaf;
        if (far?.id !== lp.blockId) return;
        if (allow && !allow(lp.blockId)) return;
        // The least slack that still hits, by halving: to within 1 px for a
        // leaf; a text box's test is a plain box, so halving to float
        // precision gives its exact distance.
        const tol = leaflessLabel(lp.kind) ? reachPx * 2 ** -40 : 1;
        let lo = 0, hi = reachPx;
        while (hi - lo > tol) {
          const mid = (lo + hi) / 2;
          if (at(mid).leaf?.id === lp.blockId) hi = mid; else lo = mid;
        }
        const order = best ? (hi !== best.d ? hi - best.d : comparePriorityKey(far.key, best.key)) : -1;
        if (order < 0 || (order === 0 && far.dist < best!.dist)) best = { id: lp.blockId, d: hi, key: far.key, dist: far.dist };
      };
      for (const lp of labelParams) consider(lp);
      for (const { fr, fill: f } of lastFilledRuns) {
        if (hiddenBranchIds.has(fr.entry.branchId) || hiddenBlockIds.has(fr.entry.run.id)) continue;
        for (const lp of fr.labels) if (f > 0 || selectedBlockIds.has(lp.blockId)) consider(lp);
      }
      return (best as { id: string } | null)?.id ?? null;
    },
    agentPipAt(worldX: number, worldY: number): { blockId: string; index: number; inCircle: boolean } | null {
      if (agentPipsDrawn.size === 0) return null;
      // World → canvas CSS px at the last redraw's camera (as hitTest's promotedBranchAt).
      const x = worldX * lastScale + lastTxc, y = worldY * lastScale + lastTyc;
      let best: { blockId: string; index: number; inCircle: boolean } | null = null;
      let bestD = Infinity;
      for (const [blockId, { pips, name }] of agentPipsDrawn) {
        const p = pipAt(pips, x, y);
        if (!p) continue;
        const d = Math.hypot(x - p.cx, y - p.cy);
        const inCircle = d <= p.r;
        // The padding never reaches back over the folder's own name.
        if (!inCircle && x >= name.minX && x <= name.maxX && y >= name.minY && y <= name.maxY) continue;
        if (inCircle && labelPaintedOver(blockId, worldX, worldY)) continue;
        if (d < bestD) { bestD = d; best = { blockId, index: p.index, inCircle }; }
      }
      return best;
    },
    filledBlock(blockId: string): LiefBlock | null {
      const runId = runTable?.byFilledId.get(blockId);
      if (runId === undefined) return null;
      return fillCache?.peek(runId)?.blocks.find((b) => b.id === blockId) ?? null;
    },
    pinRuns(runIds: ReadonlySet<string>): void {
      pinnedRuns = new Set(runIds);
    },
    runOfBlock(blockId: string): string | undefined {
      return runTable ? runIdOfBlock(runTable, blockId) : undefined;
    },
    runTable(): RunTable | null {
      return runTable;
    },
    noteCameraMove() {
      lastCameraMove = performance.now();
    },
    destroy() {
      destroyed = true;
      if (bakeRedrawTimer !== null) { win.clearTimeout(bakeRedrawTimer); bakeRedrawTimer = null; }
      cancelWarm?.(); cancelWarm = null;
      envSprites.clear(); // queued bakes die with the epoch; the canvases are freed

      if (pulseRaf !== null) {
        win.cancelAnimationFrame(pulseRaf);
        pulseRaf = null;
      }
      if (runFadeRaf !== null) {
        win.cancelAnimationFrame(runFadeRaf);
        runFadeRaf = null;
      }
      if (layerFadeRaf !== null) {
        win.cancelAnimationFrame(layerFadeRaf);
        layerFadeRaf = null;
      }
      if (frameProbeRaf !== null) {
        win.cancelAnimationFrame(frameProbeRaf);
        frameProbeRaf = null;
      }
      if (revealRaf !== null) {
        win.cancelAnimationFrame(revealRaf);
        revealRaf = null;
      }
      win.removeEventListener("resize", onWinResize);
      stopDprWatch();
      ro?.disconnect();
    },
  };
  return handle;
}

// ── helpers ──────────────────────────────────────────────────────────────────

/** Each run's envelope (leaf grammar §4), built once per plant in world space.
 *  Interior files are named through `fileForFilled(runFiles, folder, k)`
 *  (ordinal k is file index k + 1; the lookup adds the 1). */
export function envelopesFor(
  plant: Plant, table: RunTable, labelParams: LabelParams[], styling: StylingConfig, runFiles: RunFileIndex | undefined,
  measure: LabelMeasure,
  /** A still's: each run's input is kept (with its files' owners) for its partly shown envelopes. */
  keepInput = false,
): Map<string, { env: Envelope; path: Path2D | null; inp?: EnvelopeInput | undefined }> {
  return runSteps(envelopesForSteps(plant, table, labelParams, styling, runFiles, measure, keepInput));
}

/** Runs enveloped between two yields of envelopesForSteps. */
const ENVELOPE_STEP_RUNS = 150;

/** envelopesFor in steps (a growth film's opening). */
export function* envelopesForSteps(
  plant: Plant, table: RunTable, labelParams: LabelParams[], styling: StylingConfig, runFiles: RunFileIndex | undefined,
  measure: LabelMeasure,
  keepInput = false,
): Steps<Map<string, { env: Envelope; path: Path2D | null; inp?: EnvelopeInput | undefined }>> {
  const labelById = new Map(labelParams.map((lp) => [lp.blockId, lp]));
  const sideById = new Map<string, "left" | "right">();
  const tangentById = new Map<string, number>();
  const fileIndexById = keepInput ? new Map<string, number>() : null;
  for (const b of plant.blocks) {
    if (b.kind !== "lief") continue;
    sideById.set(b.id, (b as { side: "left" | "right" }).side);
    tangentById.set(b.id, b.tangent);
    if (fileIndexById && b.fileIndex !== undefined) fileIndexById.set(b.id, b.fileIndex);
  }
  const deps: RunEnvelopeDeps = {
    labelById, sideById, tangentById, leaf: styling.leaf, look: styling.look, measure,
    ...(fileIndexById ? { fileIndexById, owners: true } : {}),
    worldPxScale: styling.basalMag * Math.max(1, styling.liefMaxLift || 1),
    fileName: (folderId, k) => (runFiles ? fileForFilled(runFiles, folderId, k)?.name : undefined),
  };
  const out = new Map<string, { env: Envelope; path: Path2D | null; inp?: EnvelopeInput | undefined }>();
  yield;
  let n = 0;
  for (const e of table.entries) {
    if (++n % ENVELOPE_STEP_RUNS === 0) yield;
    const inp = runEnvelopeInput(e, deps);
    const env = inp ? buildEnvelope(inp) : null;
    if (!env) continue;
    out.set(e.run.id, new RunEnvelope(env, keepInput && inp ? inp : undefined));
  }
  return out;
}

/** A run's envelope with its path made on first use: a wide view of a big
 *  coral paints none of its thousands of run envelopes. */
class RunEnvelope {
  private made: Path2D | null | undefined;
  /** What it was built from (a still's partly shown run is built again from it, less some files). */
  constructor(readonly env: Envelope, readonly inp?: EnvelopeInput) {}
  get path(): Path2D | null {
    return this.made === undefined ? (this.made = envelopePath(this.env)) : this.made;
  }
}

/** An envelope's world-space Path2D (null where Path2D is unavailable). */
export function envelopePath(env: Envelope): Path2D | null {
  if (typeof Path2D === "undefined") return null;
  const path = new Path2D();
  const o = env.outline;
  path.moveTo(o[0]!, o[1]!);
  // Quadratic through midpoints: a smooth membrane, not a polygon.
  for (let i = 2; i + 2 < o.length; i += 2) {
    path.quadraticCurveTo(o[i]!, o[i + 1]!, (o[i]! + o[i + 2]!) / 2, (o[i + 1]! + o[i + 3]!) / 2);
  }
  path.lineTo(o[o.length - 2]!, o[o.length - 1]!);
  path.closePath();
  return path;
}

/** The folder (meristem) blocks on the path from the root to each selected
 *  block — its ancestors' folders, the selection itself excluded (it takes the
 *  selection colour). Memoised on (plant, selection set). */
let pathMemo: { plant: Plant; sel: ReadonlySet<string>; out: ReadonlySet<string> } | null = null;
export function pathMeristemsOf(plant: Plant, selected: ReadonlySet<string>): ReadonlySet<string> {
  if (selected.size === 0) return selected;
  if (pathMemo && pathMemo.plant === plant && pathMemo.sel === selected) return pathMemo.out;
  const branchOf = new Map<string, string>();
  const meristemOf = new Map<string, string>();
  for (const b of plant.blocks) {
    branchOf.set(b.id, b.branchId);
    if (b.kind === "meristem") meristemOf.set(b.branchId, b.id);
  }
  const parent = new Map(plant.branches.map((b) => [b.id, b.parentBranchId]));
  const out = new Set<string>();
  for (const id of selected) {
    const own = branchOf.get(id);
    // A selected folder's own branch is the selection; a file's branch folder is on its path.
    let br: string | null | undefined = meristemOf.get(own ?? "") === id ? parent.get(own!) : own;
    for (let guard = 0; br != null && guard < 10_000; guard++) {
      const m = meristemOf.get(br);
      if (m !== undefined && !selected.has(m)) out.add(m);
      br = parent.get(br);
    }
  }
  pathMemo = { plant, sel: selected, out };
  return out;
}

/** blockId -> owning branchId for every block. Bodies/rays are collected as
 *  BodyParams/RayParams (blockId only, no branchId) — this is how their draw
 *  loops resolve the reveal-alpha bucket (keyed by branchId) for a given
 *  item. Rebuilt alongside bodies/rayParams/labelParams in setPlant. */
function buildBlockBranchId(plant: Plant): Map<string, string> {
  const map = new Map<string, string>();
  for (const block of plant.blocks) map.set(block.id, block.branchId);
  return map;
}

export type RayParams = { x0: number; y0: number; x1: number; y1: number; w: number; blockId: string };

/** What `collectRayParams` computes once per plant and `rayParamsForBlock`
 *  reads per block. */
export interface RayParamsCtx {
  styling: StylingConfig;
  projectionConfigByBlockId?: Map<string, ProjectionConfig>;
  /** The depth-0 (stem) block size — ray width is scaled relative to it. */
  baseSize: number;
  /** Root meristem id, computed once (was a plant.blocks.find per meristem —
   *  the root meristem is the LAST block, so each call scanned everything). */
  rootMeristemBlockId: string | undefined;
}

export function makeRayParamsCtx(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
): RayParamsCtx {
  const rootBranch = plant.branches[0];
  return {
    styling,
    ...(projectionConfigByBlockId ? { projectionConfigByBlockId } : {}),
    // Depth-scale the ray width like the stem width: `ray.width` is the depth-0
    // world width, scaled by the block's relative size (shortSide / baseSize =
    // childScale^(depth·phiOrder)). Without this, deep rays kept the flat
    // world-unit width and rendered chunky when zoomed in (the same floor bug the
    // stems had). baseSize = the depth-0 (stem) block size.
    baseSize: plant.branches.find((b) => b.depth === 0)?.shortSide ?? 40,
    rootMeristemBlockId: rootBranch
      ? plant.blocks.find((b) => b.kind === "meristem" && b.branchId === rootBranch.id)?.id
      : undefined,
  };
}

/** One block's ray segment, or null for blocks that have none (not a lief or
 *  meristem). Mirrors stencilProjectedInner's <line class="light-ray"> geometry:
 *  the ray starts at block.position and extends in the sunAzimuth direction
 *  by shortSide * distance world units. */
export function rayParamsForBlock(block: Block, ctx: RayParamsCtx): RayParams | null {
  if (block.kind !== "lief" && block.kind !== "meristem") return null;
  const proj = ctx.styling.projection;

  // Use per-block config when available (respects fan offsets + distance ramp).
  const blockCfg = ctx.projectionConfigByBlockId?.get(block.id);

  let sunAz: number;
  let distance: number;

  if (block.kind === "lief") {
    const liefRelativeAngle = blockCfg?.liefRelativeAngle ?? proj.liefRelativeAngle;
    const geom: LiefGeom = { tangent: block.tangent, side: block.side };
    sunAz = liefSunAzimuth(geom, liefRelativeAngle);
    distance = blockCfg?.liefDistance ?? proj.liefDistance;
  } else {
    // meristem
    const meristemRelativeAngle = blockCfg?.meristemRelativeAngle ?? proj.meristemRelativeAngle;
    sunAz = meristemSunAzimuth({ tangent: block.tangent }, meristemRelativeAngle);
    // Root meristem uses rootMeristemDistance (mirrors buildProjectionConfigMap).
    const isRoot = ctx.rootMeristemBlockId !== undefined && ctx.rootMeristemBlockId === block.id;
    distance = isRoot
      ? (blockCfg?.meristemDistance ?? proj.rootMeristemDistance)
      : (blockCfg?.meristemDistance ?? proj.meristemDistance);
  }

  const origin = { x: block.position.x, y: block.position.y };
  const endpoint = rayEndpoint(origin, sunAz, block.shortSide, distance);
  const w = proj.ray.width * (block.shortSide / ctx.baseSize);
  return { x0: origin.x, y0: origin.y, x1: endpoint.x, y1: endpoint.y, w, blockId: block.id };
}

/** Pre-compute ray segment endpoints for all lief/meristem blocks. */
function collectRayParams(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
): RayParams[] {
  const ctx = makeRayParamsCtx(plant, styling, projectionConfigByBlockId);
  const rays: RayParams[] = [];
  for (const block of plant.blocks) {
    const rp = rayParamsForBlock(block, ctx);
    if (rp) rays.push(rp);
  }
  return rays;
}

/** Plant bounds expanded to include every projected label-ray endpoint.
 *
 *  `plant.bounds` is the node footprint only (block positions ± shortSide); the
 *  meristem/lief labels are projected OUTWARD along their rays by
 *  `shortSide * distance` world units — most dramatically the root title, which
 *  uses `rootMeristemDistance`. On a large plant those rays are a rounding error,
 *  but on a brand-new coral they dwarf the branch, so fitting bare `plant.bounds`
 *  leaves the root/meristem titles offscreen. Fitting THIS bounds keeps every
 *  label in frame at any plant size. Pure — reuses the renderer's exact ray
 *  geometry (collectRayParams), so it can't drift from what's drawn. */
/** World-space AABB of a label's WRAPPED title text — anchored by its
 *  anchorH/anchorV exactly as the draw pass positions it (same maxCharsPerLine
 *  wrap + line height), using the intrinsic (zoom-independent) world font size.
 *  So a fit that unions these keeps every title FULLY on-screen — not just its
 *  ray anchor, whose text can still spill past the frame (notably the big,
 *  far-flung root title crowding the side panel). */
function labelTextBoxWorld(lp: LabelParams): Bounds {
  // A folder title's lines come from the draw pass's memo (labelLines: the
  // same wrap, its whitespace-only lines dropped, which wrapText never makes
  // but for an empty name, boxed as one empty line either way): the fit's
  // title extents (titleFitExtents) then reuse this wrap instead of redoing it.
  // A file's are wrapped afresh: there are many more, and few are ever drawn.
  const lines = lp.kind === "meristem" ? labelLines(lp) : wrapText(lp.label, labelMaxChars(lp));
  return labelBoxWorld(lp, lines.reduce((m, l) => Math.max(m, l.length), 0), lines.length);
}

/** Per-line character budget of a label's wrap (labelTextBoxWorld). */
function labelMaxChars(lp: LabelParams): number {
  return Math.max(
    6,
    Math.floor((lp.boxLength * LABEL_MAX_WIDTH_FACTOR) / (lp.intrinsicFontSize * LABEL_CHAR_WIDTH_EM)),
  );
}

/** World AABB of `lp`'s text box for a wrapped text of `lineCount` lines, the
 *  longest `maxLen` characters, anchored as the draw pass anchors it. */
function labelBoxWorld(lp: LabelParams, maxLen: number, lineCount: number): Bounds {
  const w = maxLen * lp.intrinsicFontSize * LABEL_CHAR_WIDTH_EM;
  const h = Math.max(1, lineCount) * lp.intrinsicFontSize * LABEL_LINE_HEIGHT;
  const ax = lp.anchorX;
  const ay = lp.anchorY;
  // anchorH: "right" → text sits to the LEFT of the anchor; "left" → to the
  // right; "center" → straddles. anchorV: "bottom" → text ABOVE; "top" → below.
  const minX = lp.anchorH === "right" ? ax - w : lp.anchorH === "center" ? ax - w / 2 : ax;
  const maxX = lp.anchorH === "right" ? ax : lp.anchorH === "center" ? ax + w / 2 : ax + w;
  const minY = lp.anchorV === "bottom" ? ay - h : lp.anchorV === "middle" ? ay - h / 2 : ay;
  const maxY = lp.anchorV === "bottom" ? ay : lp.anchorV === "middle" ? ay + h / 2 : ay + h;
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** TEXT-AWARE whole-plant fit bounds: plant geometry unioned with every title's
 *  wrapped world text box (labelTextBoxWorld), so "fit to window" never clips a
 *  title — including the root's long, right-anchored title. Reuses the exact
 *  label geometry + wrap the renderer draws (collectLabelParams), so it can't
 *  drift from what's painted. */
export function projectedContentBounds(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
): Bounds {
  return contentBoundsFrom(plant, collectLabelParams(plant, styling, projectionConfigByBlockId), woodOf(plant, styling.wood));
}

/** projectedContentBounds from already-collected label params (and the
 *  plant's wood, which can reach past the block bounds: the trunk's base). */
function contentBoundsFrom(plant: Plant, labelParams: readonly LabelParams[], wood: PlantWood | null): Bounds {
  const out: Bounds = {
    min: { x: plant.bounds.min.x, y: plant.bounds.min.y },
    max: { x: plant.bounds.max.x, y: plant.bounds.max.y },
  };
  const wb = wood?.bounds;
  if (wb) {
    if (wb.min.x < out.min.x) out.min.x = wb.min.x;
    if (wb.min.y < out.min.y) out.min.y = wb.min.y;
    if (wb.max.x > out.max.x) out.max.x = wb.max.x;
    if (wb.max.y > out.max.y) out.max.y = wb.max.y;
  }
  for (const lp of labelParams) {
    const b = labelTextBoxWorld(lp);
    if (b.min.x < out.min.x) out.min.x = b.min.x;
    if (b.min.y < out.min.y) out.min.y = b.min.y;
    if (b.max.x > out.max.x) out.max.x = b.max.x;
    if (b.max.y > out.max.y) out.max.y = b.max.y;
  }
  return out;
}

/** The knobs that size a title's fit box (titleFitExtents): a change remakes them. */
function titleExtentsKey(styling: StylingConfig): string {
  const l = styling.leaf;
  return `${l.meristemTextCapMinPx}|${l.meristemTextCapPx}|${l.selectedMinPx}|${l.meristemWeightByView}|${styling.projection.meristemLiftEm}`;
}

/** The width source when no label measure is given: NO_METRICS_CHAR_EM (0.6)
 *  em per character, the label measure's own no-metrics width, 1.09× the
 *  0.55 em wrap estimate (LABEL_CHAR_WIDTH_EM). */
const estimateLine: MeasureLine = (text, px) => text.length * NO_METRICS_CHAR_EM * px;
const estimateMeasure: LabelMeasure = () => estimateLine;

/** Upper bound of each folder's title weight (the weight its font cap and lift
 *  are graded by), per branch, at ANY zoom. The cascade's weight is the
 *  folder's subtree norm (meristemWeightByView off) or its view weight
 *  log(count)/ref(parent), where ref(parent) runs from the parent's own log
 *  count (zoomed into the parent) up to the root's (zoomed out); so at most
 *  log(count)/log(parent's count) = norm / parent's norm, capped at 1. The root
 *  and a start-here (boosted) branch, whose norm the cascade may lift to a
 *  sibling's: 1. */
const weightBoundMemo = new WeakMap<Plant, { byView: boolean; bound: Map<string, number> }>();
const branchIndexMemo = new WeakMap<Plant, Map<string, number>>();
/** plant.branches index by branch id. */
function branchIndexOf(plant: Plant): Map<string, number> {
  let m = branchIndexMemo.get(plant);
  if (!m) {
    m = new Map();
    for (let i = 0; i < plant.branches.length; i++) m.set(plant.branches[i]!.id, i);
    branchIndexMemo.set(plant, m);
  }
  return m;
}
function folderWeightBounds(plant: Plant, byView: boolean): Map<string, number> {
  const hit = weightBoundMemo.get(plant);
  if (hit && hit.byView === byView) return hit.bound;
  const norm = labelCtxOfPlant.get(plant)?.subtreeNorm ?? subtreeNormByBranch(plant);
  const bound = new Map<string, number>();
  for (const b of plant.branches) {
    const own = norm.get(b.id) ?? 0;
    const p = b.parentBranchId;
    let w: number;
    if (p == null) w = 1;
    else if (!byView) w = own;
    else {
      const pn = norm.get(p) ?? 0;
      w = pn > 0 ? Math.min(1, own / pn) : 1;
    }
    bound.set(b.id, Math.min(1, Math.max(0, w)));
  }
  weightBoundMemo.set(plant, { byView, bound });
  return bound;
}

/** The fit's view of every folder title (meristem label, the root's and the
 *  fronds' included): its world anchor (the ray end) and its box as px from
 *  that anchor's screen point, at a size it is never drawn larger than under
 *  the fit, so a fit that keeps these boxes in keeps the drawn titles in.
 *  Built from the draw pass's own pieces:
 *  - font px, with `sizes` (the cascade's folderSizesAt at the bounds-only
 *    fit scale s0): the draw's leafLabelFontPx there, min(round(target),
 *    round(cap(weight))), attention 0. Sound because a folder title's target
 *    and weight never fall as the zoom rises (basal ∝ zoom; fill rises, so the
 *    screen order falls and prominence and view weight rise; the cap and the
 *    rounding are monotone in them) and no title-aware fit is larger than s0.
 *    Titles hidden at s0 (budget, layering, glyph mode) still reserve their
 *    box: being hidden is not shown to persist at smaller scales.
 *  - without `sizes` (the growth opening: the FINAL coral, which no cascade
 *    has yet), or for a boosted branch: the folder cap at the weight bound
 *    (folderWeightBounds), the most it can be drawn at any zoom.
 *  - either way no smaller than a selected title's floor (selectedMinPx),
 *    applied to every title since selection changes.
 *  - Known limits: a LIT folder (hovered, a search hit, a scripted
 *    activation) draws larger, up to the top of the cap, so a Fit pressed
 *    while folders are lit can clip a lit title; the growth film's forced
 *    titles (renderSnapshot: at least 12 px) are not reserved. A frond's span
 *    cap only lowers the size.
 *  - box: labelTextBox(lp, px, measure(lp)), the draw's text box (its wrap,
 *    anchoring and line height); a folder title is leafless, so no petiole.
 *  - lift: meristemLiftPx along the ray, em × px × weight; the box covers it
 *    at both no lift and the most (the drawn lift lies on that segment, and
 *    every smaller box sits inside the largest: the unit box holds its anchor).
 *  `measure` defaults to the character estimate (estimateMeasure). O(n). */
export function titleFitExtents(
  plant: Plant,
  labelParams: readonly LabelParams[],
  styling: StylingConfig,
  measure: LabelMeasure = estimateMeasure,
  boostedBranchIds?: ReadonlySet<string>,
  sizes?: FolderSizes,
): FitExtent[] {
  titleExtentsStats.builds++;
  const leafS = styling.leaf;
  const em = styling.projection.meristemLiftEm;
  const bound = folderWeightBounds(plant, leafS.meristemWeightByView);
  const floorPx = Math.round(leafS.selectedMinPx);
  // The sizes at the fit scale, by branch index (only when they are this plant's).
  const idx = sizes && sizes.targetPx.length === plant.branches.length ? branchIndexOf(plant) : null;
  const out: FitExtent[] = [];
  const last: { label: string; extent: FitExtent }[] = [];
  for (const lp of labelParams) {
    if (lp.kind !== "meristem") continue;
    let w: number, px: number;
    const i = idx?.get(lp.branchId);
    if (sizes && i !== undefined && !boostedBranchIds?.has(lp.branchId)) {
      // The draw's leafLabelFontPx at the fit scale (attention 0), and the
      // selection floor (applied to every title: selection can change).
      w = sizes.weight[i]!;
      const cap = Math.round(textCapFor("meristem", leafS, w, 0));
      px = Math.max(Math.min(Math.max(1, Math.round(sizes.targetPx[i]!)), cap), floorPx);
    } else {
      w = boostedBranchIds?.has(lp.branchId) ? 1 : (bound.get(lp.branchId) ?? 1);
      px = Math.max(Math.round(textCapFor("meristem", leafS, w, 0)), floorPx);
    }
    const box = labelTextBox(lp, px, measure(lp));
    const lift = meristemLiftPx("meristem", px, w, em);
    const lx = Math.cos(lp.sunAz) * lift, ly = Math.sin(lp.sunAz) * lift;
    const extent: FitExtent = {
      ax: lp.anchorX,
      ay: lp.anchorY,
      left: -Math.min(box.minX, lx + box.minX),
      right: Math.max(box.maxX, lx + box.maxX),
      top: -Math.min(box.minY, ly + box.minY),
      bottom: Math.max(box.maxY, ly + box.maxY),
    };
    out.push(extent);
    last.push({ label: lp.label, extent });
  }
  titleExtentsStats.last.set(plant, last);
  return out;
}

/** Test seam: how many times titleFitExtents has run (it measures every
 *  folder title, so a plant update must not ask for it). */
export const titleExtentsStats: { builds: number; last: WeakMap<Plant, { label: string; extent: FitExtent }[]> } = { builds: 0, last: new WeakMap() };

/** titleFitExtents of a plant by its own labels (the projection the mount
 *  uses), for a plant the canvas has not been given: the growth opening's
 *  final coral. */
export function projectedTitleExtents(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  measure?: LabelMeasure,
): FitExtent[] {
  return titleFitExtents(plant, collectLabelParams(plant, styling, projectionConfigByBlockId), styling, measure);
}

/** A lief run's widest wrapped file name — longest line, most lines — per
 *  character budget. Keyed by the folder's file list, so it is measured once
 *  per run (and survives plant rebuilds that keep the same run files). */
const runNameExtent = new WeakMap<HierarchyNode[], Map<number, { maxLen: number; lines: number }>>();
function runNameExtentFor(files: HierarchyNode[], maxChars: number): { maxLen: number; lines: number } {
  let byBudget = runNameExtent.get(files);
  if (!byBudget) runNameExtent.set(files, (byBudget = new Map()));
  let ext = byBudget.get(maxChars);
  if (!ext) {
    ext = { maxLen: 0, lines: 0 };
    for (const f of files) {
      const lines = wrapText(f.name, maxChars);
      ext.lines = Math.max(ext.lines, lines.length);
      for (const l of lines) ext.maxLen = Math.max(ext.maxLen, l.length);
    }
    byBudget.set(maxChars, ext);
  }
  return ext;
}

/** TEXT-AWARE bounds for a SUBSET of blocks (by id): the AABB of those blocks'
 *  node positions AND their wrapped world title text boxes. Framing a branch on
 *  raw geometry (`branch.bounds`) excludes the meristem/root label rays AND the
 *  title text, so the camera over-zooms and clips titles. Fitting THIS keeps the
 *  framed subtree's titles fully in view. Returns null when `blockIds` matches
 *  nothing (caller falls back to raw bounds). With `runFiles` (a count-only
 *  plant), each lief run's endpoint labels are also padded to its longest file
 *  name, on both sides of the branch, so the files a run shows once filled
 *  stay in frame — without filling. */
export function projectedSubtreeBounds(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId: Map<string, ProjectionConfig> | undefined,
  blockIds: ReadonlySet<string>,
  runFiles?: RunFileIndex,
): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const ext = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  // Endpoint lief id → its run's files (count-only plants with run files only).
  const runFilesById = new Map<string, HierarchyNode[]>();
  // A curved stem (the frond curve) bows its run's files off the line between
  // its endpoints: each such run's interior file places, by its branch.
  const curvedRunPlaces = new Map<string, { x: number; y: number }[]>();
  let curved: Set<string> | undefined;
  for (const b of plant.branches) if (b.curve.type !== "straight") (curved ??= new Set()).add(b.id);
  const idx = curved ? runIndex(plant as never) : undefined;
  const endpointBranch = new Map<string, string>();
  for (const b of plant.blocks) {
    if (!blockIds.has(b.id)) continue;
    ext(b.position.x, b.position.y);
    if (runFiles && b.kind === "lief" && b.countOf !== undefined) {
      const files = runFiles.get(b.countOf);
      if (files) runFilesById.set(b.id, files);
      if (curved?.has(b.branchId)) endpointBranch.set(b.id, b.branchId);
    }
    if (idx && curved!.has(b.branchId) && b.kind === "spacer" && b.role === "liefRun" && b.runStart !== undefined) {
      const places: { x: number; y: number }[] = [];
      for (const fb of fillRun(plant as never, b as never, idx)) if (fb.kind === "lief") { places.push(fb.position); ext(fb.position.x, fb.position.y); }
      curvedRunPlaces.set(b.branchId, places);
    }
  }
  for (const lp of collectLabelParams(plant, styling, projectionConfigByBlockId)) {
    if (!blockIds.has(lp.blockId)) continue;
    const b = labelTextBoxWorld(lp);
    ext(b.min.x, b.min.y);
    ext(b.max.x, b.max.y);
    const files = runFilesById.get(lp.blockId);
    if (files) {
      const n = runNameExtentFor(files, labelMaxChars(lp));
      const pb = labelBoxWorld(lp, n.maxLen, n.lines);
      ext(pb.min.x, pb.min.y);
      ext(pb.max.x, pb.max.y);
      // An alternating run's files label both sides of the branch, even when
      // both endpoints sit on one side (odd runs): pad the other side too, with
      // the box mirrored through the node (anchor point reflected, both anchor
      // edges flipped, so the box extends away from the node on that side).
      const mb = labelBoxWorld({
        ...lp,
        anchorX: 2 * lp.nodeX - lp.anchorX,
        anchorY: 2 * lp.nodeY - lp.anchorY,
        anchorH: lp.anchorH === "right" ? "left" : lp.anchorH === "left" ? "right" : "center",
        anchorV: lp.anchorV === "top" ? "bottom" : lp.anchorV === "bottom" ? "top" : "middle",
      }, n.maxLen, n.lines);
      ext(mb.min.x, mb.min.y);
      ext(mb.max.x, mb.max.y);
      // On a curved stem, the same padded boxes at every interior file's place.
      const places = curvedRunPlaces.get(endpointBranch.get(lp.blockId) ?? "");
      if (places) {
        for (const q of places) {
          const dx = q.x - lp.nodeX, dy = q.y - lp.nodeY;
          for (const box of [pb, mb]) {
            ext(box.min.x + dx, box.min.y + dy);
            ext(box.max.x + dx, box.max.y + dy);
          }
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** What `collectLabelParams` computes once per plant and `labelParamsForBlock`
 *  reads per block. */
export interface LabelParamsCtx {
  styling: StylingConfig;
  subtreeNorm: Map<string, number>;
  depthByBranch: Map<string, number>;
  /** Root meristem identification (mirrors buildProjectionConfigMap in mount-plant). */
  rootMeristemBlockId: string | undefined;
  projectionConfigByBlockId?: Map<string, ProjectionConfig> | undefined;
  meristemLabelByBlockId?: Map<string, string> | null | undefined;
  boostedBranchIds?: Set<string> | undefined;
  /** Frond pseudo-branches — their meristem labels draw italic in frond.text (Plan 7b1). */
  frondBranchIds?: Set<string> | undefined;
}

export function makeLabelParamsCtx(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  meristemLabelByBlockId?: Map<string, string> | null,
  boostedBranchIds?: Set<string>,
): LabelParamsCtx {
  // The plant's own part is kept with the plant (never changed in place): a
  // mount asks for this context for its labels and again for its filled files.
  let own = labelCtxOfPlant.get(plant);
  if (!own) {
    const rootBranch = plant.branches[0];
    own = {
      subtreeNorm: subtreeNormByBranch(plant),
      depthByBranch: branchDepths(plant.branches),
      rootMeristemBlockId: rootBranch
        ? plant.blocks.find((b) => b.kind === "meristem" && b.branchId === rootBranch.id)?.id
        : undefined,
      frondBranchIds: new Set(plant.branches.filter((b) => b.frond).map((b) => b.id)),
    };
    labelCtxOfPlant.set(plant, own);
  }
  return { styling, ...own, projectionConfigByBlockId, meristemLabelByBlockId, boostedBranchIds };
}
const labelCtxOfPlant = new WeakMap<Plant, Pick<LabelParamsCtx, "subtreeNorm" | "depthByBranch" | "rootMeristemBlockId" | "frondBranchIds">>();

/** Type/extension/size/date of a file lief, from its real name, its
 *  path (hierarchyId) — never a placeholder's (its id holds a NUL) — and its
 *  picture key, when it has one. */
function fileFields(block: LiefBlock): Pick<LabelParams, "fileType" | "ext" | "sizeBytes" | "modifiedAt" | "takenAt" | "path" | "picture"> {
  const path = block.hierarchyId;
  return {
    fileType: fileTypeOf(realNameOf(block)),
    ext: extOf(realNameOf(block)),
    ...(path && !path.includes("\u0000") ? { path } : {}),
    ...(block.size !== undefined ? { sizeBytes: block.size } : {}),
    ...(block.modifiedAt !== undefined ? { modifiedAt: block.modifiedAt } : {}),
    ...(block.takenAt !== undefined ? { takenAt: block.takenAt } : {}),
    ...(block.picture !== undefined ? { picture: block.picture } : {}),
  };
}

/** One block's label params, or null when it has no label (not a lief or
 *  meristem, or no name). */
export function labelParamsForBlock(block: Block, ctx: LabelParamsCtx): LabelParams | null {
  const proj = ctx.styling.projection;
  if (block.kind !== "lief" && block.kind !== "meristem") return null;
  const blockName = (block as { name?: string }).name;
  if (!blockName) return null;

  const blockCfg = ctx.projectionConfigByBlockId?.get(block.id);

  let sunAz: number;
  let distance: number;

  if (block.kind === "lief") {
    const liefRelativeAngle = blockCfg?.liefRelativeAngle ?? proj.liefRelativeAngle;
    const geom: LiefGeom = { tangent: block.tangent, side: block.side };
    sunAz = liefSunAzimuth(geom, liefRelativeAngle);
    distance = blockCfg?.liefDistance ?? proj.liefDistance;
  } else {
    const meristemRelativeAngle = blockCfg?.meristemRelativeAngle ?? proj.meristemRelativeAngle;
    sunAz = meristemSunAzimuth({ tangent: block.tangent }, meristemRelativeAngle);
    const isRoot = block.id === ctx.rootMeristemBlockId;
    distance = isRoot
      ? (blockCfg?.meristemDistance ?? proj.rootMeristemDistance)
      : (blockCfg?.meristemDistance ?? proj.meristemDistance);
  }

  const origin = { x: block.position.x, y: block.position.y };
  const endpoint = rayEndpoint(origin, sunAz, block.shortSide, distance);

  // Root meristem: no position override — it uses the same tangent-derived
  // `endpoint` as every other meristem (its `distance` is already root-aware
  // via `proj.rootMeristemDistance` above). This matches the SVG renderer
  // (render.ts), which never special-cases the root's position, only its
  // distance. Only the horizontal anchor gets a root-specific rule below,
  // to preserve the centred look for the common vertical-root case.
  const isRootMeristem = block.kind === "meristem" && block.id === ctx.rootMeristemBlockId;

  // Label string: meristems may have an override; boosted branches get prefix.
  let label = blockName;
  if (block.kind === "meristem") {
    label = ctx.meristemLabelByBlockId?.get(block.id) ?? blockName;
    if (ctx.boostedBranchIds?.has(block.branchId)) {
      label = displayNameForBoosted(label);
    }
  }

  // Root horizontal anchor: near-vertical root tangents (the common case —
  // |cos sunAz| small) keep the centred look; a horizontal-ish root tangent
  // falls through to the generic edge-nearest-branch rule below. Threshold
  // mirrors the deadzone shape of `projectionVerticalAnchor` (projection.ts),
  // just mirrored onto cos instead of sin.
  const ROOT_ANCHOR_H_DEADZONE = 0.3;
  const dirCos = Math.cos(sunAz);
  const anchorH: "right" | "left" | "center" = isRootMeristem && Math.abs(Math.cos(sunAz)) < ROOT_ANCHOR_H_DEADZONE
    ? "center"
    : dirCos < 0 ? "right" : "left";
  // Anchor every projected label at the edge nearest its branch, so the ray
  // connects to the text's INNER edge rather than its centre (e.g. the vertical
  // root title attaches at its bottom edge). Meristems used to force "middle";
  // now they follow the ray direction like liefs.
  const anchorV: "top" | "middle" | "bottom" = projectionVerticalAnchor(sunAz);

  // Label sizing basis: the engine-baked `labelSize` (a world-level sizing
  // mechanism — see src/library/passes/size.ts), falling back to `shortSide`
  // for plants built by older engines. Text rendering only — geometry (the
  // rayEndpoint above, placement, hit node) stays on `shortSide`.
  const labelBasis = labelSizeBasis(block);
  // Base world font size at k=1: labelBasis × titleSize.
  const titleSize = blockCfg?.titleSize ?? proj.titleSize;
  const baseWorldFontSize = labelBasis * titleSize;
  // Intrinsic font size (zoom-independent) — used for wrap calc so wrapping
  // matches the SVG (which wraps using the intrinsic size, not worldFontSize).
  const intrinsicFontSize = labelBasis * titleSize;

  // Box length for word-wrap budget: labelBasis × PHI (same basis as the
  // font, so the per-line character budget is invariant under the knobs).
  const boxLength = labelBasis * PHI;

  // Per-block colour: from per-block config (which inherits per-branch overrides
  // from resolveProjectionConfig). Fall back to global styling defaults. A frond
  // pseudo-branch's meristem takes frond.text ahead of the per-block config: the
  // app's config map always carries a resolved meristemLight, so it can't be
  // read as "an override" (Plan 7b1).
  const frond = block.kind === "meristem" && ctx.frondBranchIds?.has(block.branchId) === true;
  const color = block.kind === "meristem"
    ? (frond ? ctx.styling.frond.text : (blockCfg?.meristemLight ?? proj.meristemLight))
    : (blockCfg?.light ?? proj.light); // a file's name is pale ice; its type hue lives in the lief (spec §5)

  return {
    blockId: block.id,
    anchorX: endpoint.x,
    anchorY: endpoint.y,
    nodeX: origin.x,
    nodeY: origin.y,
    sunAz,
    weight: block.kind === "meristem" ? (ctx.subtreeNorm.get(block.branchId) ?? 0) : 0,
    depth: ctx.depthByBranch.get(block.branchId) ?? 0,
    baseWorldFontSize,
    boxLength,
    intrinsicFontSize,
    label,
    anchorH,
    anchorV,
    kind: block.kind,
    branchId: block.branchId,
    color,
    ...(frond ? { frond: true as const } : {}),
    ...(block.kind === "lief" ? fileFields(block) : {}),
  };
}

/** Label and ray params for one block under an explicit projection config —
 *  the lief-runs side-car's view of `labelParamsForBlock`/`rayParamsForBlock`
 *  for synthetic (filled) liefs, which have no entry in the plant's map. One
 *  reused single-entry map, so a call allocates only its result. */
export function filledParamsFns(labelCtx: LabelParamsCtx, rayCtx: RayParamsCtx): {
  labelFor: (b: Block, cfg: ProjectionConfig | undefined) => LabelParams | null;
  rayFor: (b: Block, cfg: ProjectionConfig | undefined) => RayParams | null;
} {
  const one = new Map<string, ProjectionConfig>();
  const lctx: LabelParamsCtx = { ...labelCtx, projectionConfigByBlockId: one };
  const rctx: RayParamsCtx = { ...rayCtx, projectionConfigByBlockId: one };
  const set = (b: Block, cfg: ProjectionConfig | undefined): void => {
    one.clear();
    if (cfg) one.set(b.id, cfg);
  };
  return {
    labelFor: (b, cfg) => { set(b, cfg); return labelParamsForBlock(b, lctx); },
    rayFor: (b, cfg) => { set(b, cfg); return rayParamsForBlock(b, rctx); },
  };
}

/** Pre-compute stable label parameters for all lief/meristem blocks.
 *  Uses per-block ProjectionConfig (fan offsets, distance ramp) when available.
 *  Called once per setPlant. */
function collectLabelParams(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  meristemLabelByBlockId?: Map<string, string> | null,
  boostedBranchIds?: Set<string>,
): LabelParams[] {
  return runSteps(collectLabelParamsSteps(plant, styling, projectionConfigByBlockId, meristemLabelByBlockId, boostedBranchIds));
}

/** collectLabelParams in steps (a growth film's opening). */
function* collectLabelParamsSteps(
  plant: Plant,
  styling: StylingConfig,
  projectionConfigByBlockId?: Map<string, ProjectionConfig>,
  meristemLabelByBlockId?: Map<string, string> | null,
  boostedBranchIds?: Set<string>,
): Steps<LabelParams[]> {
  const ctx = makeLabelParamsCtx(
    plant, styling, projectionConfigByBlockId, meristemLabelByBlockId,
    boostedBranchIds,
  );
  yield;
  const params: LabelParams[] = [];
  let n = 0;
  for (const block of plant.blocks) {
    if (++n % STEP_ITEMS === 0) yield;
    const lp = labelParamsForBlock(block, ctx);
    if (lp) params.push(lp);
  }
  return params;
}

/** Test-only export: `collectLabelParams` is module-private (called from
 *  `installSkeletonCanvas`'s closure), but Task 3's TDD needs to exercise it
 *  directly with a `Plant` fixture. */
export const __collectLabelParamsForTest = collectLabelParams;

/** Test-only export: pins collectRayParams output byte-for-byte across perf work. */
export const __collectRayParamsForTest = collectRayParams;

/** Mirrors render.ts's `branchOrigin()` — resolves the world-space starting
 *  point of a branch curve. The branch origin is where sampleCurve's relative
 *  `point` vectors are added to obtain world coordinates. Exported for reuse
 *  by other callers needing the same origin lookup as the stems drawn here. */
export function branchOriginFor(
  branch: Branch,
  plant: Plant,
  blockById: ReadonlyMap<string, { position: { x: number; y: number }; tangent?: number; woodHalf?: number }>,
): { x: number; y: number } {
  // With wood: on the parent's wood surface (the engine's own expression).
  return branchOrigin(branch, blockById, plant.anchor.position);
}
