import type { Plant, Block, Bounds, HierarchyInput, HierarchyNode, LiefBlock, SpacerBlock } from "../../src/types.ts";
import { installAtmosphere } from "./atmosphere.ts";
import type { EngineConfig } from "../../src/library/types.ts";
import type { RunFileIndex } from "../../src/library/run-file-lookup.ts";
import { isFrondNodeId, realFolderId } from "../../src/ingest/frond-id.ts";
import { build } from "../../src/library/build.ts";
import {
  hierarchyForFurlState,
  seedFurledNodeIds,
  furlableNodeIds,
} from "./hierarchy-furl.ts";
import { isExpandAffordance, isFurlAffordance, UNFURL_EXPAND_STENCIL, UNFURL_FURL_STENCIL } from "./unfurl-affordance.ts";
import { runLiveSweep, SWEEP_MS, type LiveSweepHandle, type FrameOverrides } from "./unfurl-live-sweep.ts";
import { installPanZoom, type PanZoomHandle, type ReadFloor } from "./pan-zoom.ts";
import { installCascadePass, type CascadePassHandle } from "./cascade-pass.ts";
import { createMotionStateMachine, type MotionStateMachine } from "./motion-state.ts";
import { mergeStylingConfig, type StylingConfig, type ProjectionConfig } from "./styling.ts";
import { labelSizeBasis } from "./sizing/composition.ts";
import { READING_TEXT_PX } from "./lief-fit.ts";
import type { LabelMeasure } from "./leaf.ts";
import { minScaleForText, scaleForTextPx } from "./sizing/legibility.ts";
import { expandBounds } from "./frame.ts";
import { openingBox, openingFrame, type View } from "./growth-frame.ts";
import { computeFitTransform, computeFitTransformWithExtents, TITLE_FIT_MARGIN_PX, type FitExtent } from "./fit.ts";
import { smallestFile, userZoomCeiling, HARD_MAX_ZOOM, type SmallestFile } from "./zoom-ceiling.ts";
import { buildRunTable, filledLiefId, runFileLocator, runFilePlace, type RunEntry, type RunTable } from "./lief-runs.ts";
import {
  buildBranchPathMaps,
  branchPathForWithMaps,
  fanOffsetForLief,
  resolveProjectionConfig,
} from "./projection.ts";
import {
  installSkeletonCanvas,
  installSkeletonCanvasSteps,
  projectedContentBounds,
  projectedTitleExtents,
  projectedSubtreeBounds,
  type SkeletonCanvasHandle,
  type SkeletonCanvasOptions,
  type StillMask,
  CANVAS_OVERSCAN,
  idleWarmScheduler,
  fitLabelInsetPx,
  labelParamsForBlock,
  makeLabelParamsCtx,
  type LightFileTarget,
} from "./skeleton-canvas.ts";
import type { PictureSource } from "./pictures.ts";
import { folderPathIndex } from "./light-lens.ts";
import { installLightOverlay, acceptsLightPointer, type HeldRole, type HeldSpec, type LightOverlay } from "./light-overlay.ts";
import { resolveAgentTints } from "./agent-tint.ts";
import { resolveSeedBadges } from "./seed-badge.ts";
import { installOverviewUnderlay, frozenRect } from "./overview-underlay.ts";
import { installSettleGhost } from "./settle-ghost.ts";
import { createFoundMark } from "./found-mark.ts";
import { blockByHierarchyIdOf, blockByIdOf } from "./plant-index.ts";
import { runSteps, STEP_ITEMS, type Steps } from "./steps.ts";
import {
  seedFurledByDepth,
  hiddenBranchIds,
  hiddenBlockIds,
  furlableBranchIds,
  unfurlOneLevel,
  furlBranch,
  clickIntentFor,
  directChildBranchIds,
} from "./furl-tree.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Camera-move duration, in ms, for framing a node's branch (`frameNodeInternal`
 *  / `frameNodeByNodeId`). The tween is eased (easeInOutCubic → slow-rapid-slow),
 *  so a longer duration reads as a gradual settle. */
const CAMERA_MS = 750;
// The reading size (9 px) lives with the lief fit, which holds the reference
// fit at it; re-exported here, where the framing uses it.
export { READING_TEXT_PX };

/** Framing camera ceiling: a frame never zooms past the point where the
 *  largest title basis of what it frames would reach this many screen px
 *  (folders / files): the whole plant's for a whole-plant fit, the branch's
 *  subtree's for a branch frame. A camera limit, not a size cull.
 *  FRAME_CEILING_MARGIN lands frames a hair under it. */
export const FRAME_CEILING_MERISTEM_PX = 200;
export const FRAME_CEILING_LIEF_PX = 100;
const FRAME_CEILING_MARGIN = 0.98;
/** How far past the framing ceiling a user may zoom by hand (wheel, pinch,
 *  buttons): the largest file title basis reaches about 2 × 100 px. */
export const USER_ZOOM_OVER_FRAME = 2;
/** A single click waits this long so a double-click can cancel it. */
const CLICK_CANCEL_MS = 250;

/** Lief label-size inverse used by the framing legibility floor. MUST mirror
 *  the cascade pass's default (this mount path never supplies
 *  `liefShortSideInverse`, so the cascade sizes with PHI — see
 *  cascade-pass.ts). */
const LIEF_SHORT_SIDE_INV = (1 + Math.sqrt(5)) / 2;

/** A clickable node (lief or meristem), identified by its stable hierarchy path. */
export interface NodeRef {
  hierarchyId: string;
  kind: "lief" | "meristem";
  name: string;
  branchId: string;
}

/** A tap's reach (the phone form): how far from a drawn item a click still takes it (setTapReach). */
export interface TapReach {
  /** Screen px. */
  px: number;
  /** Screen px: how far a touch may wobble and still be a tap (pan-zoom's
   *  setTouchSlop). Absent: no slop — a touch pans from the usual 4 px. The
   *  hit test does not read it. */
  slopPx?: number;
  /** False: this item is never taken by reach (a click on itself still hits it). A block with no NodeRef is never taken by reach. */
  allow?(node: NodeRef): boolean;
}

/** What holdLens needs for an item with no block: its sway, its name and kind,
 *  and the nearest drawn folder above it. */
export interface HoldLensOptions { at?: { x: number; y: number }; name?: string; isFolder?: boolean; frond?: string }

/** Host callbacks for node interaction (the plugin opens the HUD / the MD). */
export interface MountHandlers {
  onNodeClick?(node: NodeRef): void;
  /** Cmd/ctrl-click on a node — the additive multi-select channel. OPT-IN:
   *  hosts that don't provide it (the site, Studio) keep plain-click behaviour
   *  for modified clicks, bit-for-bit. The renderer only reports the click —
   *  the host owns the selection rules and calls back highlightNodes. */
  onNodeAdditiveClick?(node: NodeRef): void;
  onNodeDoubleClick?(node: NodeRef): void;
  /** With `camera.selectAtOnce` on: a plain click selected this node, reported
   *  on the click itself (not after the double-click window). Fires once per
   *  newly selected node; on one already selected only the second click of a
   *  double click is silent (the first still reports, since af188be). onNodeClick still follows after the window, for what must wait. */
  onNodeSelect?(node: NodeRef): void;
  /** A plain click on empty space cleared the selection (a host that mirrors
   *  the selection, e.g. the desktop's preview panel, shows nothing selected). */
  onSelectionCleared?(): void;
  /** The node under a hover pointer (mouse or pen, no button) changed: the node
   *  a click there would select, or null (empty space, the pointer left, a
   *  press, a rebuild, teardown). Hit-tested at most once per frame and
   *  reported on change only. OPT-IN: without it no pointer work is added. */
  onNodeHover?(node: NodeRef | null): void;
  /** Right-click on a node — the host raises a context menu (the plugin shows
   *  Obsidian's file-menu for the node's file/folder). */
  onNodeContextMenu?(node: NodeRef, event: MouseEvent): void;
  /** A click on an agent pip (agentGlow.pips): `path` is the folder's
   *  hierarchy id (the key its tint was given under in setAgentTints), `index`
   *  the pip's place in its colour list (the terminal's tab order). Reported
   *  INSTEAD of onNodeClick; the selection does not change. */
  onAgentPipClick?(path: string, index: number): void;
  /** Called on every pan/zoom input event with the new transform. Used by the
   *  Film tab to keep its live-capture reference up to date. */
  onTransformChange?(tx: number, ty: number, scale: number): void;
  /** Called after the coral's unfurl/furl state settles — an interactive
   *  toggle finishing its sweep, or a programmatic reveal/restore. Hosts use
   *  this to persist `getUnfurlState()` (e.g. to sessionStorage). */
  onUnfurlChange?(): void;
}

/** Map a clicked block to a NodeRef, or null for structural/unnamed blocks. */
export function nodeRefFor(block: Block): NodeRef | null {
  if (block.kind !== "lief" && block.kind !== "meristem") return null;
  const hierarchyId = (block as { hierarchyId?: string }).hierarchyId;
  const name = (block as { name?: string }).name;
  if (!hierarchyId || !name) return null;
  return { hierarchyId, kind: block.kind, name, branchId: block.branchId };
}

/** Find the NodeRef for a block by its hierarchyId (stable vault path), or null.
 *  Used to re-select a node across a rebuild — e.g. the lief just grown via the
 *  HUD, whose engine block id is new but whose path is unchanged. */
export function nodeRefByHierarchyId(
  plant: Plant,
  hierarchyId: string,
  runFiles?: RunFileIndex,
  /** The plant's run table (a mount passes its skeleton's); built here when
   *  omitted. Only read when `runFiles` is given. */
  table?: RunTable | null,
): NodeRef | null {
  for (const b of plant.blocks) {
    if ((b as { hierarchyId?: string }).hierarchyId === hierarchyId) {
      const ref = nodeRefFor(b);
      if (ref) return ref;
    }
  }
  if (!runFiles) return null;
  return locateRunFile(table === undefined ? buildRunTable(plant) : table, runFiles, hierarchyId)?.ref ?? null;
}

// Per-index file locators (WeakMap: built on first use, once per mount's
// RunFileIndex, never per call). The run table is the skeleton's (one per plant).
const runFileLocators = new WeakMap<RunFileIndex, ReturnType<typeof runFileLocator>>();

/** An interior file of one of the plant's lief runs (not a real block — the
 *  endpoints are): its run, block id (filled or not) and NodeRef. */
function locateRunFile(
  table: RunTable | null,
  runFiles: RunFileIndex,
  hierarchyId: string,
): { entry: RunEntry; fileIndex: number; blockId: string; ref: NodeRef } | null {
  let loc = runFileLocators.get(runFiles);
  if (!loc) runFileLocators.set(runFiles, (loc = runFileLocator(runFiles)));
  const at = loc.get(hierarchyId);
  if (!at) return null;
  const runId = table?.byFolderId.get(at.folderId);
  const entry = runId === undefined ? undefined : table!.byRunId.get(runId);
  if (!entry || at.fileIndex < 1 || at.fileIndex > (entry.run.runCount ?? 0)) return null;
  const name = runFiles.get(at.folderId)![at.fileIndex]!.name;
  if (!name) return null;
  return {
    entry,
    fileIndex: at.fileIndex,
    blockId: filledLiefId(entry.run, at.fileIndex - 1),
    ref: { hierarchyId, kind: "lief", name, branchId: entry.branchId },
  };
}

/** Text/sizing knobs the dev panel tunes live. The scalar fields are cascade
 *  (decision) knobs — mutating them + redrawing is enough; the last three are
 *  structural (they change label geometry, so the projection map + label params
 *  are rebuilt). */
export interface DevKnobs {
  titleSize: number;
  basalMag: number;
  optimalSize: number;
  liefOptimalSize: number;
  subtreeBoost: number;
  subtreeBoostShape: number;
  attentionPropagationDecay: number;
  /** liefMaxLift — the lief crowding ceiling (multiple of basal). 0 = off. */
  liefMaxLift: number;
  meristemDistance: number;
  rootMeristemDistance: number;
  /** projection.meristemLiftEm — screen-space title lift; redraw only. */
  meristemLiftEm: number;
  /** Text presence (palette-carried in palettes.ts; live here for tuning).
   *  labelWeight is the CSS font-weight as a NUMBER (100–900) — StylingConfig
   *  keeps it as a string; the knob converts. */
  labelWeight: number;
  dotGlyphRadiusEm: number;
  labelStrokePx: number;
  /** projection.lightOpacity — label alpha. */
  lightOpacity: number;
  /** camera.fitPadding — symmetric viewport padding when fitting bounds. */
  fitPadding: number;
  /** camera.branchFramePad — bounds multiplier when framing a clicked meristem. */
  branchFramePad: number;
  /** camera.branchFitPad — bounds multiplier for the double-click branch fit. */
  branchFitPad: number;
  /** camera.zoomOutMax — how far past Full View the camera may pull back, as a
   *  multiple of the full-view frame. */
  zoomOutMax: number;
  /** camera.pinchZoomGain — how much harder a trackpad pinch zooms than a
   *  two-finger scroll of the same delta. */
  pinchZoomGain: number;
}

/** Live engine-geometry knobs (site `?dev` panel). Unlike DevKnobs (styling —
 *  just repaint), these change the layout the engine produces, so setting them
 *  re-runs `build()`. Only meaningful for a client-built (hierarchy-source)
 *  coral; a no-op for frozen bundles. */
export interface EngineKnobs {
  /** `clearance.branchBuffer` — angular breathing room between sibling branches. */
  branchBuffer: number;
  /** `sizing.childScale` — each child branch's scale relative to its parent. */
  childScale: number;
  /** `angles.firstBranchAngle` — the seed: the root fan's first departure, degrees. */
  firstBranchAngle: number;
  /** `angles.angleDecay` — per-side sibling decay (1 = every sibling at the seed). */
  angleDecay: number;
  /** `angles.minBranchAngle` — the floor under the decay, degrees (0 = off). */
  minBranchAngle: number;
  /** `clearance.childAxisGrowthBlockFactor` — the dead zone at the start of
   *  every child chain (× S), before its first block. */
  childAxisGrowthBlockFactor: number;
  /** `clearance.meristemInFactor` / `meristemOutFactor` — the weight-
   *  proportional clearance before / after every meristem (× S × weight). */
  meristemInFactor: number;
  meristemOutFactor: number;
}

export interface PlantMountHandle {
  /** Re-render with a freshly built plant (e.g. after a file change). A
   *  count-only rebuild passes its new `runFiles` index (replacing the mount
   *  option); omitted, the current index is kept. `paint` false: nothing is
   *  painted (a still's next drawStill paints it; a growth film's step). */
  update(plant: Plant, opts?: { runFiles?: RunFileIndex; paint?: boolean }): void;
  /** Animate the camera to frame a branch: its bounds times `pad`
   *  (camera.branchFitPad, the double-click fit, when omitted). */
  frameNode(branchId: string, pad?: number): void;
  /** Whether a real user gesture (pan, wheel zoom, pinch) has placed the
   *  camera — host framing and scripted moves don't count. Hosts use this to
   *  skip camera moves the reader didn't ask for; the pan-zoom layer already
   *  preserves an owned camera through pane reflows. */
  isCameraUserOwned(): boolean;
  /** Mark whether the coral fits into the "coral panel" (window minus the site's
   *  glass side-panel). Reframes the current view when the state changes so the
   *  coral makes room on open / reclaims the full window on close. */
  setPanelInset(active: boolean): void;
  /** Reset the camera to the default wide view — the whole plant fitted, exactly
   *  as on first mount (HUD/chrome-inset aware). Powers a "Full View" button. */
  fullView(): void;
  /** Animate the camera to frame the WHOLE (label-inclusive) coral — same bounds
   *  expression as the initial mount fit, but animated rather than instant.
   *  Powers the site's "Fit whole coral" button (e.g. after Unfurl/Furl all).
   *  The ease lasts `durationMs` (default 500); the desktop's zoom to fit
   *  after a folder opens passes `camera.fitEaseMs`. Ends an opening frame. */
  fitAll(durationMs?: number): void;
  /** The one fixed frame a folder opens on while its coral grows in. Frames
   *  `finalPlant`'s label-inclusive bounds (the ones a whole-coral fit uses)
   *  scaled by `clearance`: centred horizontally, its base 24 px above the
   *  bottom (`openingFrame`), capped like a fit of it. Call it in the same tick
   *  as the first mount. Until `fitAll`/`fullView` (or a dblclick fit) the
   *  camera's plant bounds are that box, so `update()`s and the zoom floor
   *  leave the frame alone, and a resize re-applies it for the new size —
   *  unless the camera has moved off it (a user gesture, a key move, a node
   *  frame), after which it is the user's. */
  frameOpening(opts: { finalPlant: Plant; clearance: number }): void;
  /** End an opening frame without moving the camera: from now on the
   *  camera's plant bounds (zoom floor, pan clamp) are the real coral's, so
   *  later `update()`s clamp against it, and a resize no longer re-applies the
   *  frame. For when the user took the view mid-growth, so no fit follows.
   *  No-op with no opening frame. */
  endOpening(): void;
  /** Smooth zoom by `factor` (>1 in), anchored at a client point (default the
   *  view centre). Forwarded to the pan-zoom layer. */
  zoomBy(factor: number, anchorClient?: { x: number; y: number }, durationMs?: number): void;
  /** Smooth pan by screen px (positive dx moves the coral right, dy down). */
  panBy(dxPx: number, dyPx: number, durationMs?: number): void;
  /** Continuous camera motion while a key is held; null stops it. */
  setMotion(m: { vx: number; vy: number; zoomPerSec: number; anchorClient?: { x: number; y: number } } | null): void;
  /** Select a node by its stable path: highlight it AND frame its parent branch
   *  (animates the camera). Deliberately does NOT notify the host (no onNodeClick
   *  — a programmatic reveal shouldn't open the note or toggle the HUD); hosts
   *  that need their own selection state / HUD updated do it themselves with the
   *  returned ref. Returns the selected node's NodeRef, or null if no block has
   *  that path in the current plant. For user-initiated reveals (Reveal-in-coral,
   *  Next-item) where moving the camera is the intent. */
  selectNode(hierarchyId: string): NodeRef | null;
  /** Highlight a node by its stable path WITHOUT moving the camera — same
   *  selection emphasis as `selectNode` but with no framing/pan-zoom. For
   *  background re-selection (e.g. re-applying the highlight after a rebuild
   *  driven by a vault change): selection must never yank the camera. Returns the
   *  resolved NodeRef, or null if no block has that path in the current plant. */
  highlightNode(hierarchyId: string): NodeRef | null;
  /** Multi mirror of highlightNode: apply the selection emphasis to EVERY
   *  resolved path (camera untouched — selection never moves the view).
   *  Unresolvable paths (deleted mid-flight) drop out silently; an empty list
   *  clears the highlight. Returns the refs that resolved, in input order. */
  highlightNodes(hierarchyIds: readonly string[]): NodeRef[];
  /** Snap the canvas camera to an arbitrary transform (sharp redraw). Used by
   *  the film camera in Studio canvas mode. */
  setCamera(tx: number, ty: number, scale: number): void;
  /** Render a plant snapshot at the CURRENT camera transform, without refitting
   *  or changing selection. For the growth time-lapse (one still per prefix).
   *  Rebuilds canvas geometry via setPlant then redraws in place. */
  renderSnapshot(plant: Plant): void;
  /** Paint the mounted plant at `view` now, synchronously, less what `mask`
   *  leaves out (null: nothing). Selection, hover and the light play no part.
   *  For a `still` mount (MountOptions.still): the picture is then a function
   *  of the plant, the mask and the view. */
  drawStill(view: StillView, mask: StillMask | null): void;
  /** The whole coral's fit (its folder titles in, as the whole-coral fit
   *  solves them) inside the mount's viewport less `insets`, its bounds with
   *  no fractional padding. Null when the viewport cannot take it. `text`: only the names the still will draw
   *  (StillMask's `textOf` and `stemNames`) take room; absent, every name does. */
  stillFit(insets: StillInsets, text?: StillText): StillView | null;
  /** stillFit in steps (a growth film's opening): one dry layout of the whole coral (measureStill, nothing painted) per step. */
  stillFitSteps(insets: StillInsets, text?: StillText): Steps<StillView | null>;
  /** The canvas the coral is painted on (a still's frames are copied from it). */
  canvas(): HTMLCanvasElement;
  /** For a `still` mount: the box (canvas px) of everything the last drawStill painted; null when nothing. */
  drawnExtent(): { minX: number; minY: number; maxX: number; maxY: number } | null;
  /** Render ONE frame of an unfurl transition at the CURRENT camera. Like
   *  `renderSnapshot` (rebuild geometry via setPlant, redraw in place, no refit
   *  / no selection change), but additionally `opts.liefAngleById` overrides
   *  each listed lief's `liefRelativeAngle` (radians) on the projection map,
   *  which sweeps that lief's ray azimuth (the fold-out) — the override rides
   *  through `collectRayParams`. The map is optional; passing none is a plain
   *  snapshot render. (Lief text reveal is a separate channel — see
   *  `setLiefTextReveal`; the live-sweep driver drives both per frame.) */
  renderTransitionFrame(
    plant: Plant,
    opts: { liefAngleById?: Map<string, number> },
  ): void;
  /** Lief-text-reveal passthrough (unfurl entry animation): scales the TEXT
   *  alpha of lief labels only, clamped to [0,1] — see
   *  `SkeletonCanvasHandle.setLiefTextReveal`. `1` (the default) is a no-op.
   *  Stores only; the caller (the live-sweep driver) drives the redraw.
   *  `renderSnapshot` always resets this to `1` / null scope first.
   *  `scopeBlockIds` (optional) restricts the reveal to the unfurling branch's
   *  subtree label ids; `null`/absent = inert everywhere (the safe default). */
  setLiefTextReveal(frac: number, scopeBlockIds?: ReadonlySet<string> | null): void;
  /** The current plant's world-coordinate bounds. */
  getBounds(): import("../../src/types.ts").Bounds;
  /** The plant currently held/rendered by the mount. In build-per-state unfurl
   *  mode this is the freshly-built plant for the current furl-state (hidden
   *  branches are ABSENT, not merely hidden); otherwise the mounted plant.
   *  Read accessor (parallels getBounds) — used by tests + host introspection. */
  getPlant(): Plant;
  /** The mount's event-surface size in CSS pixels. */
  viewport(): { width: number; height: number };
  /** Apply per-branch agent tints (branch folder path → its agent colors). */
  setAgentTints(colorsByPath: Map<string, string[]>): void;
  /** Pulse the tint of the branch whose hierarchy id is `path` ("/" for the base)
   *  for `ms`, then leave it at full strength. Works with `agentGlow.pulse` on
   *  or off; a path with no tint is a no-op, and so is a coral whose last full
   *  redraw was slow (over 50 ms). */
  pulseBranch(path: string, ms: number): void;
  /** No-op: not drawn in leaf mode; kept for Agent Integration. */
  setSeedBadges(paths: ReadonlySet<string>): void;
  /** Toggle the spectral shift — single-agent tints drift through neighbouring
   *  hues with the pulse (a Liefwork Pro perk; the plugin owns the gate). */
  setSpectralShift(on: boolean): void;
  /** Light the selected liefs — the engine's cursor emphasis (magnification,
   *  crowding-cap exemption) applied to selection. A selected folder's name
   *  keeps its own size. */
  setSelectionLight(on: boolean): void;
  /** Light a node from outside, as if the cursor were on its drawn label (the
   *  cursor light must be enabled). `at` places that cursor within the label
   *  (x across, y down, each −1..1; the centre when omitted), so a host can
   *  sway the lens as a moving cursor does: call again with a new `at`. A
   *  folder whose name is not drawn is lit at its meristem instead. null
   *  clears the light. Returns false when nothing was lit: no light, an
   *  unknown node, or one with nothing drawn to light (the light is left as
   *  it was). A real pointer over the coral takes over on its next move. */
  lightNode(hierarchyId: string | null, at?: { x: number; y: number }): boolean;
  /** Hold the cursor light's lens on a named item (spec 2026-11-24-held-lens):
   *  "found" for the search result under the pointer, "selected" for the
   *  selection (highlightNodes sets it; call this after it for an item with no
   *  block). The item's point of light (found-mark.ts) marks its place; its
   *  lens is the light's. `at` sways the lens (x along, y across, −1 … 1): a
   *  call with the same id and a new `at` only moves the sway. An item with no
   *  block of its own, given its `name` (and `isFolder`) and the nearest drawn
   *  folder above it (`frond`), is held at the middle of that folder's branch
   *  with a lens of its own name. null clears the role. Returns whether the
   *  item has a place (false clears the role); without the light it still
   *  answers, and holds nothing. */
  holdLens(role: HeldRole, hierarchyId: string | null, opts?: HoldLensOptions): boolean;
  /** Frame a file centred, at the zoom where its name reads at `textPx`
   *  (default 9 px), with the smooth far move. A file inside a run not built
   *  yet is framed at its run. false (no move) for anything that is not a file. */
  frameFileAt(hierarchyId: string, textPx?: number): boolean;
  /** Whether the place of the node's point of light (holdLens) is inside the
   *  canvas: its label's ray end, its envelope file's anchor, a folder's
   *  meristem; an unknown node held with a fallback, its folder's middle.
   *  null when it has no such place. Does not move or clear anything. */
  nodeOnScreen(hierarchyId: string): boolean | null;
  /** Where that place is drawn (the point nodeOnScreen tests), in CSS px from
   *  the top left of the mount's container (the viewport: the overscan margin
   *  of the canvas is taken off), as of the last redraw. Not clipped to the
   *  container. null when it has no such place. Reads only. */
  nodePlace(hierarchyId: string): { sx: number; sy: number } | null;
  /** Off (null) by default. With a predicate, a plain click on a node it
   *  answers true for is only reported: nothing is selected, no lens is held,
   *  the camera is not taken, nothing is drawn and onNodeSelect is not told;
   *  onNodeClick is told after the double-click wait (with no furl routing and
   *  no framing), onNodeDoubleClick on the double click. Every other click,
   *  and every click with no predicate, is as it always was. Asked once per
   *  click, of the node hit. Not kept across a new mount. */
  setReportOnlyClick(pred: ((node: NodeRef) => boolean) | null): void;
  /** null (the default): every click is hit-tested as today. Set: a click, a double click and the "is a node
   *  here" test of the empty-space double click use the reach. Hover and the context menu never do. Its
   *  slopPx is handed to pan-zoom as the touch slop (null with the reach). */
  setTapReach(reach: TapReach | null): void;
  /** true (the default): the cursor light follows a hover pointer, as always.
   *  false: no pointer moves it, and the light is let go (once, on the call);
   *  the lenses held on the selected and the found item are not touched. No
   *  effect without the light. */
  setLightFollows(on: boolean): void;
  /** Hierarchy ids of the folders (meristem blocks) whose drawn name lies wholly
   *  inside the canvas, in any order. A name too small to be painted, or
   *  clipped by an edge, is not included. */
  foldersOnScreen(): string[];
  /** Read-only: the block ids currently lit (test/debug seam — the litBlockIds
   *  getter itself is internal, handed only to the cascade at install time). */
  debugLitBlockIds(): ReadonlySet<string>;
  /** No-op: not drawn in leaf mode; kept for Agent Integration. */
  setNodeMetadata(summaryByName: Map<string, string>): void;
  /** Update the user sizing knobs — the adaptive targets themselves
   *  (optimalSize / liefOptimalSize / attentionPropagationDecay) — and redraw
   *  in place: no plant rebuild, no camera move. The cascade re-reads the
   *  live styling config on every decisions pass, so all three track slider
   *  drags. Initial values arrive via `stylingOverrides`. */
  setSizingKnobs(knobs: {
    optimalSize: number;
    liefOptimalSize: number;
    attentionPropagationDecay: number;
    subtreeBoost: number;
    // The lief crowding ceiling, coupled to liefOptimalSize by the host so the
    // "Lief text" slider isn't swallowed by the cap. Optional: absent leaves the
    // ceiling untouched (site/Studio, which never send it).
    liefMaxLift?: number;
    /** Leaf mode (the numbers above don't size names there): a folder name's
     *  cap (px), heaviest and lightest folder; how much of it each level down
     *  keeps; how much a folder's weight alone keeps. */
    folderCapPx?: number;
    folderCapMinPx?: number;
    folderDepthFalloff?: number;
    folderSizeWeight?: number;
    /** Leaf mode: a file name's cap (px), and its size × its fit. */
    liefCapPx?: number;
    liefFitScale?: number;
  }): void;
  /** Dev-panel live tuning: apply any SUBSET of the text/sizing knobs and refresh
   *  in place. Cascade-decision knobs (optimalSize, subtreeBoost, basalMag, …)
   *  just redraw; structural knobs (titleSize, meristem/root distance) rebuild
   *  the projection map + label params first. No plant rebuild, no camera move. */
  setDevKnobs(knobs: Partial<DevKnobs>): void;
  /** Set live engine-geometry knobs (branchBuffer / childScale). Mutates the
   *  live engineConfig and rebuilds the plant for the current furl state
   *  (rAF-coalesced so slider drags stay smooth). No-op without a live engine. */
  setEngineKnobs(knobs: Partial<EngineKnobs>): void;
  getEngineKnobs(): EngineKnobs;
  /** Read the CURRENT resolved values of the dev knobs — for the panel to seed
   *  its sliders and export a tuned stylingConfig fragment. */
  getDevKnobs(): DevKnobs;
  /** Furl or unfurl a branch. Unfurl reveals its DIRECT children (themselves
   *  furled → grandchildren stay hidden); furl hides its own liefs + child
   *  branches. Re-gates canvas + redraws. No rebuild; camera handled by
   *  callers. No-op when `unfurl.enabled` is false. */
  toggleFurl(branchId: string): void;
  /** Clear all furl state — the whole coral opens. No-op when disabled. */
  unfurlAll(): void;
  /** Re-seed furl state to `unfurl.initialDepth`. No-op when disabled. */
  furlAll(): void;
  /** Whether `branchId` is currently furled (collapsed). */
  isFurled(branchId: string): boolean;
  /** Whether `branchId` has a direct child branch (i.e. can be furled at all). */
  isFurlable(branchId: string): boolean;
  /** The node-ids currently UNFURLED (the reveal state) — furlable nodes NOT in
   *  the furled set. Order-independent (a set, returned as an array), stable
   *  across rebuilds since it's keyed by NODE id, not branch id. For persisting
   *  / restoring the coral's explored state (open-as-page: Stage A). Always
   *  `[]` when unfurl is inactive (furlableNodes is empty). */
  getUnfurlState(): string[];
  /** Set the furl-state to exactly `openIds` unfurled — furled = (all furlable
   *  nodes) minus `openIds` — then rebuild the plant for that state and
   *  settle-render at the current camera. No animation, no camera move.
   *  No-op when unfurl is inactive. */
  restoreUnfurlState(openIds: string[]): void;
  /** Unfurl every furlable ancestor of `hierarchyId` (so the node itself is
   *  revealed), rebuild, settle-render, then frame the node's branch — used by
   *  a cold-load "open as page" reveal. When unfurl is inactive, or the id
   *  isn't a furlable (meristem) node itself, falls back to framing the
   *  resolved node's branch directly (no furl-state change). */
  revealNode(hierarchyId: string): void;
  /** The picture source has news (new dims when `dimsChanged`, else new
   *  bitmaps): repaint at rest. While the camera moves it is held, and
   *  repainted once motion comes to rest. */
  refreshPictures(dimsChanged: boolean): void;
  /** Tear down listeners + DOM. */
  destroy(): void;
}

/** Extra mount options. `unfurl` enables build-per-state progressive disclosure
 *  (Task 9a): the mount owns the coral hierarchy + engineConfig and rebuilds the
 *  Plant for the current furl-state on demand, instead of visibility-gating a
 *  single full plant. Only active when this is present AND `styling.unfurl.enabled`. */
export interface MountOptions {
  /** A short line drawn under the cursor light's lens for the lensed node. Absent → no caption.
   *  Called once per lensed item per light frame (keep it cheap; it is not memoised). The ref may be
   *  an affordance's (`__unfurl:*` ids — test the block with `isAffordanceBlock`) or a placeholder's
   *  (ids containing `\u0000`); return `null` for no caption. */
  lensCaption?: (ref: NodeRef) => string | null;
  unfurl?: { hierarchy: HierarchyInput; engineConfig: EngineConfig };
  /** Debug/tuning toggle (site `?nocam`): skip the camera move on unfurl so the
   *  growth animation can be watched in isolation. Growth then starts
   *  immediately (no `startDelayMs` hold). Default false. */
  noUnfurlCamera?: boolean;
  /** Threaded straight through to the canvas skeleton (see
   *  `SkeletonCanvasOptions.onRedrawTimed`): fires at the end of every
   *  settle redraw with that redraw's own timing, independent of any
   *  styling flag. Omit for no behaviour change. */
  onRedrawTimed?: SkeletonCanvasOptions["onRedrawTimed"];
  /** The cursor light's per-frame cost (ms), for the spike's stats line. */
  onLightTimed?: (ms: number) => void;
  /** File identity for a count-only plant's lief runs (`runFileIndex` over
   *  the full hierarchy): filled files take their names from it. Absent →
   *  filled files get no labels. Threaded to the canvas skeleton. */
  runFiles?: RunFileIndex;
  /** The host's pictures (spec 2026-10-29): media liefs draw as their
   *  pictures, asked for at rest. Absent → text liefs only. Threaded to the
   *  canvas skeleton. */
  pictures?: PictureSource;
  /** Read before each hover hit test (onNodeHover): false → a pointer move
   *  tests nothing and asks no frame, and a node reported is reported gone
   *  (null) once. Default: wanted. A host whose mark is hidden turns it off. */
  hoverWanted?: () => boolean;
  /** A still picture, painted only when asked (`drawStill`: a growth film's
   *  frames). The canvas is the container's size at this fixed pixel ratio
   *  with no overscan, and every redraw stands alone: no fade, ease or
   *  hysteresis carries over, no envelope is baked in idle time. Pair it with
   *  a styling whose fades are 0 (labelLayers.fadeMs, liefRuns.fadeMs) and
   *  with no cursor light. */
  still?: { pixelRatio: number };
}

/** A still's closest zoom (stillFit): where its files' names are this many px (basal). A 1080 px film shown
 *  about 390 px wide (a phone) reads them at about READING_TEXT_PX. */
export const STILL_READ_PX = 24;
/** How far inside the insets a still's fit keeps its painted box (antialiased edges, measured text). */
export const STILL_FIT_SLACK_PX = 4;

/** Which names a still draws (StillMask's own two): what its fit makes room for. */
export type StillText = Pick<StillMask, "textOf" | "stemNames">;

/** A still's camera. */
export type StillView = { tx: number; ty: number; scale: number };
/** Insets (px) a still's fit keeps the coral inside. */
export type StillInsets = { top: number; right: number; bottom: number; left: number };

/**
 * Mount a built Plant into `container` with pan/zoom + adaptive cascade sizing.
 * Creates its own <svg><g> programmatically — no fixed-id HTML shell required.
 * CSS variables are set on the container (not document.documentElement) so the
 * generic `--bg` / `--curve` names don't clobber a host app's global theme.
 */
export function mountPlant(
  container: HTMLElement,
  initialPlant: Plant,
  stylingOverrides: Partial<StylingConfig> = {},
  handlers: MountHandlers = {},
  options: MountOptions = {},
): PlantMountHandle {
  return runSteps(mountPlantSteps(container, initialPlant, stylingOverrides, handlers, options));
}

/**
 * mountPlant in steps (a growth film's opening, app/src/browser/film.ts): the same mount, its building handed
 * back to the page between steps. Every step before the last builds the plant's draw data and elements in
 * `container` only: nothing is listened to on the window, observed or timed until the last step, so a mount
 * left unfinished is gone with its container's contents. The last step returns the handle.
 */
export function* mountPlantSteps(
  container: HTMLElement,
  initialPlant: Plant,
  stylingOverrides: Partial<StylingConfig> = {},
  handlers: MountHandlers = {},
  options: MountOptions = {},
): Steps<PlantMountHandle> {
  const styling: StylingConfig = mergeStylingConfig(stylingOverrides);
  // No hover on the canvas path (see the TODO below); the projection
  // cursor-light flag stays off. Selection lighting is host-gated via
  // setSelectionLight.
  styling.projection.cursorLight = false;

  applyCssVars(container, styling);

  // ── Build-per-state unfurl (Task 9a) ──────────────────────────────────────
  // When the caller passes the coral hierarchy + engineConfig AND unfurl is
  // enabled, the mount OWNS furl-state as a set of NODE ids (a branch's tip
  // meristem `hierarchyId`) and rebuilds the Plant per furl-state on demand —
  // hidden branches are ABSENT from the built plant, not visibility-gated. When
  // absent or disabled, everything below falls through to the legacy path
  // (frozen / ?plain / non-unfurl) byte-identically.
  const unfurlActive = !!options.unfurl && styling.unfurl.enabled;
  const fullHierarchy = options.unfurl?.hierarchy;
  const engineConfig = options.unfurl?.engineConfig;

  // Hierarchy-derived, constant across builds (the hierarchy never changes):
  // the furlable node ids, plus node-adjacency (direct children / parent) so
  // unfurl-one-level and parent-recenter can resolve purely by NODE id.
  const furlableNodes = unfurlActive ? furlableNodeIds(fullHierarchy!) : new Set<string>();
  const directChildNodeIds = new Map<string, string[]>();
  const parentNodeIdByNode = new Map<string, string>();
  // Per-node TRUE subtree size (non-affordance descendant nodes, incl. self) from
  // the FULL hierarchy — feeds the cascade so a furled stub is sized by its real
  // subtree (see trueDescendantCounts below / cascade-pass trueDescendantCounts).
  const trueNodeSubtreeCount = new Map<string, number>();
  if (unfurlActive) {
    const walkH = (n: HierarchyNode): void => {
      const kids = n.children ?? [];
      directChildNodeIds.set(n.id, kids.map((k) => k.id));
      for (const k of kids) parentNodeIdByNode.set(k.id, n.id);
      kids.forEach(walkH);
    };
    walkH(fullHierarchy!.root);
    const isAff = (n: HierarchyNode): boolean =>
      n.stencilId === UNFURL_EXPAND_STENCIL || n.stencilId === UNFURL_FURL_STENCIL;
    const countSubtree = (n: HierarchyNode): number => {
      if (isAff(n)) return 0;
      let c = 1;
      for (const k of n.children ?? []) c += countSubtree(k);
      trueNodeSubtreeCount.set(n.id, c);
      return c;
    };
    countSubtree(fullHierarchy!.root);
  }

  // Furl-state seed + landing plant. Active mode: NODE ids, and the furled
  // landing plant is built HERE, before any skeleton/panzoom setup touches
  // `initialPlant`, so there is no full-then-furled flash. Legacy mode: BRANCH
  // ids seeded by depth (or empty when unfurl is disabled) — behaviour unchanged.
  let furled: Set<string>;
  if (unfurlActive) {
    furled = seedFurledNodeIds(fullHierarchy!, styling.unfurl.initialDepth);
    initialPlant = build(
      hierarchyForFurlState(fullHierarchy!, furled),
      undefined,
      engineConfig!,
    ) as unknown as Plant;
  } else {
    furled = styling.unfurl.enabled
      ? seedFurledByDepth(initialPlant, styling.unfurl.initialDepth)
      : new Set<string>();
  }

  // Create DOM in the container's own document (pop-out windows are a separate
  // document); derive its window for window-bound timers.
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;

  // The SVG is now an empty event surface — all visuals are on the canvas.
  // pointer-events:all so pan/zoom and clicks land here even with no painted content.
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.classList.add("lw-plant-svg");
  const world = doc.createElementNS(SVG_NS, "g");
  svg.appendChild(world);
  // Composited motion layer: pan/zoom rides this wrapper as a GPU CSS transform
  // during motion (SVG frozen, no per-frame reflow); the SVG <g> snaps sharp on
  // settle. transform-origin 0 0 makes the screen-projection delta math exact.
  const motionLayer = doc.createElement("div");
  motionLayer.classList.add("lw-motion-layer");

  // Canvas skeleton layer: sits UNDER the SVG (inserted first), CSS-scaled by
  // the same motionLayer wrapper during motion, redrawn via ctx on settle only.
  // Sized to CANVAS_OVERSCAN× the viewport and centred (negative offset) so a
  // composited pan reveals already-painted periphery instead of black; the
  // plant-area's overflow:hidden clips the excess. The redraw paints the margin.
  const skeletonCanvas = doc.createElement("canvas");
  // A still has no overscan: its canvas is the container, pixel for pixel.
  const overscanOf = options.still ? 1 : CANVAS_OVERSCAN;
  const overscanPct = overscanOf * 100;
  const overscanOffPct = -((overscanOf - 1) / 2) * 100;
  skeletonCanvas.style.cssText =
    `position:absolute; top:${overscanOffPct}%; left:${overscanOffPct}%; ` +
    `width:${overscanPct}%; height:${overscanPct}%; pointer-events:none;`;
  motionLayer.appendChild(skeletonCanvas);
  // The held lenses' points of light (holdLens): CSS elements in the motion
  // layer, placed after each redraw and each hold from the light's own places.
  const foundMark = createFoundMark(motionLayer, skeletonCanvas);
  // After each main redraw: the held fallbacks' places and the stars (set
  // below, once the node lookups exist: the initial fit redraws before that).
  let heldAfterRedraw: () => void = () => {};
  // At rest after a camera move: the node under a still pointer is tested
  // again (set below with onNodeHover; the initial fit settles before that).
  let hoverAfterSettle: () => void = () => {};
  // The held lenses come back once the coral is at rest: the camera settled
  // (onSettled) and the settle ghost's fade done. `cameraAtRest`: no camera
  // move since the last settle; `settleAfterGhost`: a settle waits on the fade.
  let cameraAtRest = true;
  let settleAfterGhost = false;
  const settleLight = (): void => {
    if (settleGhost.showing()) { settleAfterGhost = true; return; }
    settleAfterGhost = false;
    lightOverlay?.settled();
  };
  // The old picture, fading out over a redraw that replaces a zoomed one.
  const settleGhost = installSettleGhost(skeletonCanvas, () => styling.camera.settleFadeMs, () => {
    if (!settleAfterGhost) return;
    settleAfterGhost = false;
    lightOverlay?.settled();
  });
  // The cursor light (spec 2026-10-22): its own canvas over the skeleton and
  // under the SVG, riding the same motion layer. It covers only the visible
  // viewport, NOT the overscan: a full-overscan light bitmap (6400×4000 at
  // 1600×1000 and DPR 2) is re-rastered and composited whole on every hover
  // frame — the light's freeze. The overlay draws shifted by the margin.
  const lightCanvas = styling.cursorLight.enabled && styling.leaf.enabled ? doc.createElement("canvas") : null;
  if (lightCanvas) {
    lightCanvas.style.cssText = "position:absolute; top:0; left:0; width:100%; height:100%; pointer-events:none;";
    motionLayer.appendChild(lightCanvas);
  }
  motionLayer.appendChild(svg);
  // The atmosphere (ground, haze, scanlines, vignette) paints the background
  // under the transparent canvas: siblings BEFORE the motion layer, so they
  // stay put during pan/zoom. A look change remounts, so no live update here.
  const atmosphere = installAtmosphere(container, styling.atmosphere);
  // The overview underlay (smooth-zoom step 2, step 0): a kept picture of the
  // whole coral, shown only during motion, around the frozen picture, so a
  // zoom out never opens onto empty background. Between the atmosphere and
  // the motion layer.
  const underlay = installOverviewUnderlay(container);
  container.appendChild(motionLayer);
  // Layout sizes for the underlay, read at rest (each commit) so motion
  // frames read no layout: the viewport, the canvas, and its overscan margin
  // (how far it sits out past the viewport).
  const sizes = { vw: 0, vh: 0, cw: 0, ch: 0, mx: 0, my: 0 };
  const readSizes = (): void => {
    sizes.vw = motionLayer.clientWidth; sizes.vh = motionLayer.clientHeight;
    sizes.cw = skeletonCanvas.clientWidth; sizes.ch = skeletonCanvas.clientHeight;
    sizes.mx = Math.max(0, (sizes.cw - sizes.vw) / 2);
    sizes.my = Math.max(0, (sizes.ch - sizes.vh) / 2);
  };
  // Capture once the settled frame has finished its fades; motion cancels.
  const UNDERLAY_CAPTURE_MS = 500;
  // A redraw fades in only after a zoom of more than this (as a fraction).
  const SETTLE_FADE_MIN_ZOOM = 0.01;
  let underlayTimer: number | null = null;
  const cancelUnderlayCapture = (): void => {
    if (underlayTimer !== null) { win.clearTimeout(underlayTimer); underlayTimer = null; }
  };
  // The picture changed outside a settle (a plant, styling or furl change):
  // the kept overview is stale, and a capture already pending would copy a
  // frame mid-change.
  const underlayChanged = (): void => {
    settleGhost.hide(); // the fading picture is the old plant's or look's
    underlay.markStale();
    cancelUnderlayCapture();
  };
  const scheduleUnderlayCapture = (): void => {
    cancelUnderlayCapture();
    underlayTimer = win.setTimeout(() => {
      underlayTimer = null;
      // A furl sweep is mid-way (half-grown branch, text hidden): wait it out.
      if (activeTransition !== null) { scheduleUnderlayCapture(); return; }
      underlay.capture(skeletonCanvas, skeleton.view(), skeleton.contentBounds());
    }, UNDERLAY_CAPTURE_MS);
  };

  // Build the initial per-block projection config map (needed for label geometry).
  // Rebuilt per render() call to pick up any plant changes.
  __mountCountersForTest.projectionMaps++;
  let currentProjConfigMap = yield* buildProjectionConfigMapSteps(initialPlant, styling);
  yield;

  // The FULL (unfurled) coral's content bounds, computed once. Framing the
  // whole-coral view to THIS — rather than the current furl-state's tiny bounds —
  // keeps the overview at a stable, non-over-zoomed scale: a fully-furled root
  // (just "click to expand") shows at overview size with room, and unfurling
  // reveals children IN-VIEW instead of off-screen. Falls back to the live plant's
  // bounds when the full build is unavailable (legacy/frozen path).
  let fullContentBounds: Bounds | null = null;
  if (unfurlActive && fullHierarchy && engineConfig) {
    try {
      const fp = build(fullHierarchy, undefined, engineConfig) as unknown as Plant;
      fullContentBounds = projectedContentBounds(fp, styling, buildProjectionConfigMap(fp, styling));
    } catch {
      fullContentBounds = null;
    }
  }
  // Balance the whole-coral fit: framing the FULL (tall) extent leaves a
  // mostly-furled coral a thin sliver (too zoomed out); framing the bare stub
  // over-zooms. Floor the current content to WHOLE_CORAL_FRACTION of the full
  // extent, centred on the current content — the furled root reads well with room
  // for branches to grow into, and a fully-unfurled coral (current ≈ full) frames
  // as itself.
  const WHOLE_CORAL_FRACTION = 0.5;
  // `cur`: the current content bounds when the caller already has them.
  const wholeCoralBounds = (known?: Bounds): Bounds => {
    const cur = known ?? projectedContentBounds(plant, styling, currentProjConfigMap);
    if (!fullContentBounds) return cur;
    const f = fullContentBounds;
    const ccx = (cur.min.x + cur.max.x) / 2;
    const ccy = (cur.min.y + cur.max.y) / 2;
    const halfW = Math.max((cur.max.x - cur.min.x) / 2, ((f.max.x - f.min.x) * WHOLE_CORAL_FRACTION) / 2);
    const halfH = Math.max((cur.max.y - cur.min.y) / 2, ((f.max.y - f.min.y) * WHOLE_CORAL_FRACTION) / 2);
    return { min: { x: ccx - halfW, y: ccy - halfH }, max: { x: ccx + halfW, y: ccy + halfH } };
  };

  // Single consumer only: computeDecisions returns a pooled result that the
  // next-but-one call rewrites in place (cascade-pass.ts). A second caller
  // (minimap, pop-out) must get its own cascade.
  // getDecisions callback: wired to cascade.computeDecisions so the canvas
  // labels use the identical cascade math as the SVG labels.
  const getDecisions = (
    view: { tx: number; ty: number; scale: number },
    viewport: { width: number; height: number },
  ) => cascade.computeDecisions(view, viewport);

  // Cascade must exist BEFORE the canvas skeleton: installSkeletonCanvas runs an
  // initial redraw which calls getDecisions → cascade.computeDecisions. Declaring
  // cascade after the canvas install would hit the temporal dead zone (crash on
  // mount). refreshMaps() primes the subtree-norm maps the decisions read.
  let plant = initialPlant;
  const litBlockIds = new Set<string>();
  const initialLiefsHidden = false; // M1: show liefs immediately; no first-paint gate.
  // Furl render-gate (Task 5): block ids hidden by unfurling state. Stays
  // empty until enabled/applyFurl below populates it — default-off, so
  // no behaviour change when styling.unfurl.enabled is false.
  let furlBlockHidden = new Set<string>();

  // Furl state: the mount OWNS this — seeded above (NODE ids in build-per-state
  // mode, BRANCH ids in the legacy mode). Every furl method below no-ops when
  // unfurl is disabled (legacy `furled` stays empty).
  //
  // Furlable branch ids (legacy visibility-gating path only) — memoised per
  // plant; recomputed on update() since a rebuild can change branch ids. In
  // build-per-state mode `furlableNodes` (node ids, above) is authoritative.
  let furlableIds: Set<string> = furlableBranchIds(plant);

  // branchId ↔ nodeId reconciliation (build-per-state mode). A branch's node id
  // is its tip meristem block's `hierarchyId`. Branch ids are NOT stable across
  // rebuilds, so this is rebuilt after every build; persistent identity is
  // always keyed by NODE id, never branch id.
  let nodeIdByBranchId = new Map<string, string>();
  let branchIdByNodeId = new Map<string, string>();
  // Last colorsByPath passed to the setAgentTints handle method (Fix 9a-review
  // #1). build()-per-state gives every rebuilt plant fresh, ephemeral block +
  // branch ids, so the tint maps resolved at the time of the ORIGINAL call go
  // stale the instant rebuildForFurl() runs — resolveAgentTints must be
  // re-run against the NEW plant. Cached here (path-keyed, so it survives id
  // churn) and re-applied at the end of every rebuildForFurl(). Default empty
  // so a plant that never had tints set pays no extra work.
  // The seed badge's folders by path (setSeedBadges): block ids are minted per
  // build, so every rebuild resolves the path-keyed set against its plant again.
  let cachedSeedBadgePaths: ReadonlySet<string> = new Set();
  const applySeedBadgesInternal = (paths: ReadonlySet<string>): void => {
    skeleton.setSeedBadges(resolveSeedBadges(plant, paths));
  };
  let cachedTintColorsByPath: Map<string, string[]> = new Map();
  const applyAgentTintsInternal = (colorsByPath: Map<string, string[]>): void => {
    const { meristemColorsByBlockId, stemColorsByBranchId } = resolveAgentTints(plant, colorsByPath);
    skeleton.setAgentTints(meristemColorsByBlockId, stemColorsByBranchId);
  };
  const rebuildNodeMaps = (): void => {
    nodeIdByBranchId = new Map();
    branchIdByNodeId = new Map();
    for (const b of plant.blocks) {
      if (b.kind !== "meristem") continue;
      const hid = (b as { hierarchyId?: string }).hierarchyId;
      if (hid !== undefined) {
        nodeIdByBranchId.set(b.branchId, hid);
        branchIdByNodeId.set(hid, b.branchId);
      }
    }
  };
  if (unfurlActive) rebuildNodeMaps();

  // Current pan/zoom transform — updated by onTransformChange so blockAtClientPoint
  // can invert it to world coordinates for hit-testing.
  let currentTx = 0;
  let currentTy = 0;
  let currentScale = 1;

  // Map the CURRENT plant's branches → their node's TRUE subtree size, so the
  // cascade sizes a furled meristem by its real subtree (not its 1-lief stub)
  // and hands off to subtree boost seamlessly on unfurl. Rebuilt each call from
  // the live `nodeIdByBranchId` (which is re-derived per furl rebuild). Site
  // unfurl only — undefined otherwise ⇒ cascade behaviour byte-identical.
  const trueDescendantCounts = (): Map<string, number> => {
    const m = new Map<string, number>();
    for (const [branchId, nodeId] of nodeIdByBranchId) {
      const c = trueNodeSubtreeCount.get(nodeId);
      if (c !== undefined) m.set(branchId, c);
    }
    return m;
  };

  // The skeleton's measure (THE text-width source) for the lief fit; the
  // skeleton is installed below, and decisions are first asked after it.
  let skeletonMeasure: (() => LabelMeasure) | null = null;
  const cascade: CascadePassHandle = installCascadePass({
    measure: () => skeletonMeasure?.(),
    svg,
    world,
    plant: () => plant,
    stylingConfig: () => styling,
    runFiles: () => options.runFiles,
    litBlockIds: () => litBlockIds,
    initialLiefsHidden: () => initialLiefsHidden,
    hiddenBlockIds: () => furlBlockHidden,
    trueDescendantCounts: () => (unfurlActive ? trueDescendantCounts() : null),
    // Pictures fit by their real shapes, as the picture source knows them.
    pictureDims: (key) => options.pictures?.dims(key),
  });
  __mountCountersForTest.refreshMaps++;
  yield* cascade.refreshMapsSteps();

  // Install the canvas skeleton renderer (stems + rays + LOD labels, settle-only).
  // meristemLabelByBlockId: mount-plant.ts does NOT build a parent-aware label
  // map (the plugin builds its own parent-aware labels). Pass null here; block.name is the canonical label.
  // boostedBranchIds: not tracked in this path (no extractStartHereBranches call
  // in mount-plant). Pass empty set — start-here prefix is not applied here.
  // exactOptionalPropertyTypes: only set the key when there's a callback to
  // set it to, rather than assigning `undefined` to it. Kept so update() can
  // hand the skeleton a new runFiles index.
  let lightOverlay: LightOverlay | null = null;
  // The motion state machine is made below; until then nothing moves.
  let inMotion = (): boolean => false;
  // Picture news that came during motion: repainted when motion comes to rest.
  let pendingPictures = false;
  let pendingPictureDims = false;
  const warmScheduler = lightCanvas && styling.cursorLight.lensEnvelopeFiles ? idleWarmScheduler(win) : null;
  let skeletonOpts: SkeletonCanvasOptions = {
    deferInitialRedraw: true,
    // A still: its own pixel ratio, no overscan, each redraw standing alone,
    // and the envelopes painted live (a sprite bakes in idle time).
    ...(options.still ? { pixelRatio: options.still.pixelRatio, overscan: 1, still: true, envelopeSurface: () => null } : {}),
    onAfterRedraw: () => { lightOverlay?.onMainRedraw(); heldAfterRedraw(); },
    ...(options.onRedrawTimed !== undefined ? { onRedrawTimed: options.onRedrawTimed } : {}),
    ...(options.runFiles !== undefined ? { runFiles: options.runFiles } : {}),
    projectionConfigForFilled: (p: Plant) => projectionConfigForFilledFn(p, styling),
    // The light's envelope-file lens needs each plant's filled-run factory
    // (~0.3–0.8 s on a big plant): built after a quiet second once an envelope
    // is on screen, not on the first hover. Camera moves re-arm the quiet second.
    ...(warmScheduler ? { warmFiles: warmScheduler } : {}),
    ...(options.pictures !== undefined ? { pictures: options.pictures, inMotion: () => inMotion() } : {}),
    // The title face arrived after a whole-coral fit that solved the titles
    // in the fallback face (a page opening a Retro coral cold cut a title at
    // the edge): fit the whole coral again while the camera still holds that
    // fit — the first fit, the host's Fit or fitAll (in flight too), Full
    // View — and nobody has moved it since; pan-zoom knows (its whole-fit
    // hold, cleared by a gesture, a framed item or a restored camera). The
    // opening frame is not a whole fit and is ours to keep: held, or still
    // waiting for a usable viewport (pan-zoom does not know of it yet).
    // Asked once, after install (resolves async), never for the system stack.
    // Nor while the panel inset is on: a panel opened without a framing
    // leaves the camera where the reader had it (setPanelInset).
    onFontsLoaded: () => {
      if (opening !== null || document.body.classList.contains("panel-inset")) return false;
      return panzoom.refitHeldWholeFit(wholeCoralBounds(skeleton.contentBounds()));
    },
  };
  const skeletonArgs = [skeletonCanvas, initialPlant, styling, skeletonOpts, getDecisions, currentProjConfigMap, null, new Set<string>()] as const;
  // A still (a growth film, the one mount made in steps) installs its skeleton in steps; any other mount at once,
  // through the module's own installSkeletonCanvas (the same work: tests wrap that export).
  const skeleton: SkeletonCanvasHandle = options.still
    ? yield* installSkeletonCanvasSteps(...skeletonArgs)
    : installSkeletonCanvas(...skeletonArgs);
  // No step ends from here on: the skeleton now listens on the window (its last step), and the rest of the
  // mount is the handle's (pan-zoom, the hit tests), freed by destroy().
  skeletonMeasure = () => skeleton.measure;

  // LEGACY visibility-gating channel (Task 5/6). Only used when build-per-state
  // is NOT active: it pushes the `furled` (BRANCH id) state to the cascade/
  // hit-test channel (`furlBlockHidden`) + the skeleton draw channel
  // (`skeleton.setFurlState`). In build-per-state mode hidden branches are
  // simply ABSENT from the built plant, so this culling must NOT run (it would
  // double-hide) — see rebuildForFurl below, which never calls applyFurl.
  // `mapsFresh`: the mount, where the cascade's maps were built for this very
  // plant a moment ago and no decision has been made from them yet (a second
  // refresh cost about a second on a home folder).
  const applyFurl = (mapsFresh = false): void => {
    underlayChanged();
    const state = { enabled: styling.unfurl.enabled, furled };
    const brHidden = hiddenBranchIds(plant, furled);
    furlBlockHidden = hiddenBlockIds(plant, state);
    skeleton.setFurlState(brHidden, furlBlockHidden);
    if (mapsFresh) return;
    __mountCountersForTest.refreshMaps++;
    cascade.refreshMaps();
  };
  if (!unfurlActive) applyFurl(true);

  // Private furl mutator shared by the legacy `toggleFurl` handle method and
  // the legacy click-routing intents ("furl"/"expand-only"/"expand-and-open") —
  // one place owns the furled-set transition + re-gate, so the two callers
  // (user API, click routing) can never desync. No-op when unfurl is disabled.
  const toggleFurlInternal = (branchId: string): void => {
    if (!styling.unfurl.enabled) return;
    furled = furled.has(branchId)
      ? unfurlOneLevel(plant, furled, branchId)
      : furlBranch(furled, branchId);
    applyFurl();
  };

  // `mapsFresh` / `projectionFresh`: only update() passes these (it has just built both for its plant).
  const render = (opts: { initial?: boolean; mapsFresh?: boolean; projectionFresh?: boolean } = {}): void => {
    // On the initial mount the maps were just built for this exact plant
    // (cascade install + applyFurl; currentProjConfigMap above) — don't rebuild.
    // update() says which it has just built for its plant (both are pure in
    // the plant, the run files and the styling; ~0.4 s each on a 150k-block tree).
    // The plant or styling changed: the kept overview is now stale.
    underlayChanged();
    if (!opts.initial && !opts.mapsFresh) {
      __mountCountersForTest.refreshMaps++;
      cascade.refreshMaps();
    }
    if (!opts.initial && !opts.projectionFresh) {
      // Rebuild the projection config map for the current plant (canvas uses it).
      __mountCountersForTest.projectionMaps++;
      currentProjConfigMap = buildProjectionConfigMap(plant, styling);
    }
    const stemWidths = cascade.makeStemWidthsFn(styling.v2Stem);
    // Keep canvas skeleton stem widths + projection config in sync.
    // updateStemWidthFn does not redraw — panzoom.onCommit fires redraw atomically.
    skeleton.updateStemWidthFn(stemWidths);
    // The SVG world <g> is intentionally left empty — all visuals are on canvas.
    // cascade.runPass() is not called here (no SVG DOM to re-tier).
  };

  const motion: MotionStateMachine = createMotionStateMachine({
    debounceMs: 250,
    // No SVG to re-tier. The canvas redraws via installPanZoom's onCommit on
    // settle, atomically with the wrapper-transform clear.
    // The settle redraw (onCommit) runs while motion is still active, so it
    // asks for no pictures: repaint any picture news held back meanwhile, and
    // ask for its pictures now, at rest.
    onRestEntered: () => {
      if (!options.pictures) return;
      if (pendingPictures) {
        const dims = pendingPictureDims;
        pendingPictures = pendingPictureDims = false;
        if (dims) cascade.picturesChanged(); // pictures refit by their shapes
        skeleton.picturesChanged(dims); // its redraw, at rest, asks
        lightOverlay?.refresh(); // the lens stays up: its sprite rebuilds on the new picture
      } else skeleton.askPictures();
    },
  });
  inMotion = () => motion.isActive();

  render({ initial: true });

  // Camera limit (not a cull): framing never zooms past the point where
  // the plant's largest title basis would reach FRAME_CEILING_*_PX on
  // screen. Without it, framing near-zero bounds (a brand-new one-lief
  // branch) fits at 20-30x and its stems and rays balloon. Read live.
  // `frameMaxZoomFor` takes the plant (the opening frame caps on the final one).
  // Framing a BRANCH caps on that branch's own titles instead (branchFrameMaxZoom).
  const ceilingFor = (t: TitleMax): number => {
    const titleSize = styling.projection.titleSize;
    const basalMag = styling.basalMag;
    if (!(titleSize > 0) || !(basalMag > 0)) return Infinity;
    let cap = Infinity;
    if (t.meristem > 0) cap = Math.min(cap, FRAME_CEILING_MERISTEM_PX / (t.meristem * titleSize * basalMag));
    if (t.lief > 0) cap = Math.min(cap, FRAME_CEILING_LIEF_PX / (t.lief * titleSize * basalMag));
    return cap * FRAME_CEILING_MARGIN;
  };
  const frameMaxZoomFor = (p: Plant): number => {
    const t: TitleMax = { meristem: 0, lief: 0 };
    for (const b of p.blocks) foldTitle(t, b);
    return ceilingFor(t);
  };
  // Memoised per plant and look: the user zoom ceiling reads it every wheel frame.
  let frameCapMemo: { p: Plant; ts: number; bm: number; v: number } | null = null;
  let smallMemo: { p: Plant; v: SmallestFile } | null = null;
  const frameMaxZoom = (): number => {
    const ts = styling.projection.titleSize, bm = styling.basalMag;
    const m = frameCapMemo;
    if (m && m.p === plant && m.ts === ts && m.bm === bm) return m.v;
    const v = frameMaxZoomFor(plant);
    frameCapMemo = { p: plant, ts, bm, v };
    return v;
  };
  // The ceiling for framing one BRANCH (double-click, selectNode, a search
  // pick): where the largest title of the branch's SUBTREE (the blocks
  // frameBoundsForBranch fits) would reach FRAME_CEILING_*_PX. In a deep coral
  // the share taper makes the trunk's titles many times a deep branch's, so the
  // whole plant's ceiling stopped a deep branch's liefs under a pixel. Never
  // below the whole plant's (a subtree's titles are never larger), so a frame
  // the old ceiling did not bind lands exactly as before. The frame can show
  // more than the subtree, whose titles this ceiling does not count: the pad's
  // margin, selectNode's recentring on its focus, and the sibling floor's
  // widening onto the parent's title, stem and other children.
  let subtreeTitleMemo: { p: Plant; v: Map<string, TitleMax> } | null = null;
  const subtreeTitles = (): Map<string, TitleMax> => {
    if (!subtreeTitleMemo || subtreeTitleMemo.p !== plant) subtreeTitleMemo = { p: plant, v: subtreeTitleMax(plant) };
    return subtreeTitleMemo.v;
  };
  const branchFrameMaxZoom = (branchId: string): number => {
    const whole = frameMaxZoom();
    const t = subtreeTitles().get(branchId);
    const c = t ? ceilingFor(t) : NaN;
    return Number.isFinite(c) ? Math.min(Math.max(c, whole), HARD_MAX_ZOOM) : whole;
  };
  // The manual ceiling's allowance for branch frames: raised only to the
  // ceilings of frames actually made (a coral nobody frames in keeps its old
  // manual ceiling), so a wheel tick after one never snaps the camera back. It
  // is the HIGHEST frame ceiling since the last release, so a frame made while
  // a deeper one's camera is still up there never snaps either. Only an
  // explicit whole-plant fit RELEASES it (Full View, fitAll, a double-click on
  // empty space, the opening frame); a live update or a furl rebuild keeps it
  // (same coral; a different coral is a fresh mount, which starts with none).
  // Released, it follows the camera down (never below where the camera is, so
  // no move snaps) and is dropped once the camera is under the ordinary ceiling.
  let frameAllow: { v: number; held: boolean } | null = null;
  const holdFrameAllowance = (cap: number): void => {
    const keep = frameAllow && frameAllow.held ? frameAllow.v : 0;
    frameAllow = { v: Math.max(keep, cap), held: true };
  };
  const releaseFrameAllowance = (): void => {
    if (frameAllow) frameAllow = { ...frameAllow, held: false };
  };
  const frameAllowance = (base: number): number => {
    const a = frameAllow;
    if (!a) return 0;
    if (a.held) return a.v;
    if (!(currentScale > base)) { frameAllow = null; return 0; }
    frameAllow = { v: Math.min(a.v, currentScale), held: false };
    return frameAllow.v;
  };

  // setTapReach: a tap's reach (null: none — every click is hit-tested as always).
  // Read by blockAtClientPoint and the isNodeAt handed to pan-zoom below.
  let tapReach: TapReach | null = null;

  const panzoom: PanZoomHandle = installPanZoom(
    svg,
    world,
    // Fit to the LABEL-inclusive bounds, not the bare node footprint — otherwise
    // a brand-new coral opens zoomed past its root/meristem titles (they project
    // out by rootMeristemDistance). See projectedContentBounds. The skeleton
    // has just boxed this plant's labels: its bounds are the same ones.
    wholeCoralBounds(skeleton.contentBounds()),
    undefined,
    (tx, ty, scale) => {
      currentTx = tx;
      currentTy = ty;
      currentScale = scale;
      cascade.setView(tx, ty, scale);
      motion.markActive();
      skeleton.noteCameraMove(); // a bake repaint waits for the settle redraw
      // Any camera move (pan, wheel, pinch, tween) puts the light out; it
      // returns on the next real pointer move (spec §3.1), the held lenses on
      // the next settle.
      cameraAtRest = false;
      settleAfterGhost = false;
      lightOverlay?.suspend();
      warmScheduler?.poke(); // no factory warm mid-gesture
      handlers.onTransformChange?.(tx, ty, scale);
    },
    motionLayer,
    // onCommit: redraw the canvas skeleton at the settled transform in the same
    // tick the wrapper transform is cleared + the <g> committed. Fires on every
    // commit — settle, initial fit, and programmatic refit — so the canvas is
    // always painted correctly (incl. first load).
    (tx, ty, scale, from) => {
      // The redraw replaces a zoomed (stretched) picture: the old one fades
      // out over the new. A pan alone moves the same picture: no fade.
      if (from !== null && Math.abs(from.a - 1) > SETTLE_FADE_MIN_ZOOM) settleGhost.show(from);
      // A still is painted only when asked (drawStill, stillFit): the mount's own first fit and a setCamera
      // paint nothing (on a big coral that first paint was the longest part of a growth film's opening).
      if (!options.still) skeleton.redraw(tx, ty, scale);
      readSizes();
      // A still is never moved: no overview to keep for motion.
      if (!options.still) scheduleUnderlayCapture();
    },
    {
      // Canvas mode has no [data-block-id] DOM, so pan-zoom's dblclick
      // camera-reset needs this hit-test to tell a node from empty space:
      // double-clicking a node opens the note (onDblClick below) and must NOT
      // also snap the camera to the whole-plant fit. Only identity-bearing
      // blocks count — a hit on a structural block behaves as empty space,
      // matching onDblClick (which wouldn't notify the host for it either).
      isNodeAt: (clientX, clientY) => {
        // An agent pip is part of its folder's name, never empty space.
        if (pipAtClientPoint(clientX, clientY)) return true;
        const block = blockAtClientPoint(clientX, clientY, true);
        return block !== null && nodeRefFor(block) !== null;
      },
      fitPadding: styling.camera.fitPadding,
      // A still's camera is the film's alone: a resize neither refits nor moves it.
      ...(options.still ? { followResize: false } : {}),
      // Reserve the root title's height + its worst-case screen lift (read
      // live, so the dev-panel knob refits correctly).
      // Focused framings (a branch, a node) still reserve one title height +
      // the worst-case lift on every side; the whole-coral fits (first show,
      // Full View, the Fit button, the zoom floor) solve for every folder
      // title at its drawn size instead (fitExtents) and drop this inset.
      extraInsetPx: () => fitLabelInsetPx(styling.projection.meristemLiftEm, styling.leaf.meristemTextCapPx),
      fitExtents: (at) => skeleton.fitExtents({ ...at, sizes: (scale, viewport) => cascade.folderSizesAt(scale, viewport) }),
      zoomOutMax: styling.camera.zoomOutMax,
      pinchZoomGain: styling.camera.pinchZoomGain,
      frameMaxZoom,
      // Manual zoom stops at USER_ZOOM_OVER_FRAME × the framing ceiling
      // (founder's review, 11 Nov 2026: zooming in had no felt limit).
      // ...or, when that is higher, where the coral's smallest file fills the
      // window (19 Nov 2026: a big folder's photos could not be zoomed large).
      // ...and never under the scale a branch frame made landed at (frameAllowance).
      userMaxZoom: () => {
        if (!smallMemo || smallMemo.p !== plant) smallMemo = { p: plant, v: smallestFile(plant) };
        const base = userZoomCeiling(frameMaxZoom() * USER_ZOOM_OVER_FRAME, smallMemo.v, Math.min(svg.clientWidth, svg.clientHeight),
          styling.pictures.em, LIEF_SHORT_SIDE_INV * styling.projection.titleSize * styling.basalMag);
        return Math.max(base, frameAllowance(base));
      },
      // A dblclick's whole-plant fit during the opening fits the real coral,
      // not the opening box, and restores the bare floor.
      beforeFullViewDblClick: () => { endGrowth(); releaseFrameAllowance(); },
      // While the opening frame holds, a resize re-frames it for the new size.
      onViewportResize: (viewport) => openingResizeView(viewport),
      liveMotion: () => styling.camera.liveMotion,
      // At rest: the held lenses fade back in once the settle ghost is gone.
      // (The initial fit settles before the light exists; it starts at rest.)
      onSettled: () => {
        cameraAtRest = true;
        settleLight();
        hoverAfterSettle();
      },
      onComposite: (delta, current) => {
        if (delta === null) { underlay.hide(); return; }
        cancelUnderlayCapture(); // moving again: no capture of a frame being left
        const { vw, vh, cw, ch, mx, my } = sizes;
        underlay.show(current, frozenRect(delta, mx, my, cw, ch), vw, vh);
      },
    },
  );

  // ── Interaction: single-click frames the node's branch + notifies the host;
  // double-click notifies (the host opens the MD). The single-click dispatch is
  // deferred 250 ms so a following dblclick can cancel it — browsers always
  // fire click → dblclick, and we don't want the HUD to open mid-double-click.

  // A hit's block. A file inside a filled lief run is synthetic: the skeleton holds it.
  const hitBlockOf = (id: string): Block | null => blockByIdOf(plant).get(id) ?? skeleton.filledBlock(id);

  // Coordinate hit-testing: find the nearest lief/meristem block to a client point.
  // Delegates to skeleton.hitTest which considers BOTH the node position AND the
  // label anchor (ray endpoint), so clicking a meristem's far-away label selects it.
  // `tap`: the caller is a click, a double click or the empty-space double
  // click's node test — with a tap's reach set (setTapReach), the reach's test.
  const blockAtClientPoint = (clientX: number, clientY: number, tap = false): Block | null => {
    // Invert to world coordinates via pan-zoom, NOT a raw gBCR + live-state
    // inverse: during the 250ms settle window and the 400ms frame tween the
    // motion layer carries a live CSS transform, so the svg's rect is shifted
    // by the composite delta and the naive inverse resolves clicks against
    // where nodes were BEFORE the motion. clientToWorld inverts through the
    // painted wrapper against the settled transform (untransformed origin).
    const w = panzoom.clientToWorld(clientX, clientY);
    const id = tap && tapReach ? reachedIdAt(w.x, w.y, tapReach) : skeleton.hitTest(w.x, w.y, currentScale);
    return id ? hitBlockOf(id) : null;
  };
  /** The skeleton's hit within the reach: only a node the host is told of
   *  (a NodeRef) is reached, and only one the reach allows. */
  const reachedIdAt = (wx: number, wy: number, reach: TapReach): string | null =>
    skeleton.hitTestNear(wx, wy, currentScale, reach.px, (blockId) => {
      const b = hitBlockOf(blockId);
      const ref = b ? nodeRefFor(b) : null;
      return ref !== null && (reach.allow?.(ref) ?? true);
    });

  // The agent pip under a client point, as the skeleton's last frame drew it
  // (the same client → world inverse as blockAtClientPoint): its folder's
  // block and its index. Tested before the block hit, so a pip is never
  // mistaken for empty space; but what is drawn wins: inside the dot the
  // skeleton yields to a label painted over it, and in the padding around it
  // any other block the plain hit test finds gets the click. A host without
  // onAgentPipClick has no pips to click: the point is an ordinary one.
  const pipAtClientPoint = (clientX: number, clientY: number): { block: Block; index: number } | null => {
    if (!handlers.onAgentPipClick) return null;
    const w = panzoom.clientToWorld(clientX, clientY);
    const hit = skeleton.agentPipAt(w.x, w.y);
    if (!hit) return null;
    if (!hit.inCircle) {
      const other = blockAtClientPoint(clientX, clientY);
      if (other && other.id !== hit.blockId) return null;
    }
    const block = plant.blocks.find((b) => b.id === hit.blockId);
    return block ? { block, index: hit.index } : null;
  };

  // Rail-cam focus, tracked by STABLE node id (survives the per-furl rebuilds
  // that mint fresh branch ids). null → the next frame is a plain animated fit.
  let currentFocusNodeId: string | null = null;

  // Centre of a branch's label-inclusive framing bounds — the point the camera
  // sits over when that branch is framed. The rail-cam threads these together.
  const branchFocalPoint = (branchId: string): { x: number; y: number } => {
    const b = frameBoundsForBranch(plant, styling, currentProjConfigMap, branchId, options.runFiles);
    return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  };
  // Node-id ancestry chain [node, parent, …, root] over the STABLE full-hierarchy
  // tree (parentNodeIdByNode), so it doesn't break across furl rebuilds.
  const nodeAncestorChain = (nodeId: string): string[] => {
    const chain: string[] = [];
    let id: string | undefined = nodeId;
    while (id !== undefined) { chain.push(id); id = parentNodeIdByNode.get(id); }
    return chain;
  };
  // A branch's ATTACHMENT point — where its stem meets its parent (the block it
  // hangs off). On the spine for a top-level branch, on the parent stem deeper
  // down. Routing the rail through these (rather than each branch's off-to-one-
  // side centre) makes it travel ALONG the stems instead of zig-zagging out to
  // every branch. null for the root (no parent) and unresolved cases.
  const branchAttachmentPoint = (branchId: string): { x: number; y: number } | null => {
    const attId = plant.branches.find((b) => b.id === branchId)?.parentBranchNodeId;
    if (!attId) return null;
    const blk = plant.blocks.find((b) => b.id === attId);
    return blk ? { x: blk.position.x, y: blk.position.y } : null;
  };
  // ONE geometry-tied control point for the camera arc between two nodes: the
  // attachment of their common ancestor — the structural junction where the two
  // branches' paths diverge. Falls back to the midpoint of the two branches' own
  // attachments (a bow along the spine) when the common ancestor is the root, and
  // to null (→ a straight focal glide) when neither resolves. A single control
  // point means the rail is one smooth bow through the structure, not a
  // multi-waypoint weave — simpler motion, still tied to the geometry.
  const railControlPoint = (from: string, to: string): { x: number; y: number } | null => {
    const fromSet = new Set(nodeAncestorChain(from));
    const common = nodeAncestorChain(to).find((id) => fromSet.has(id)) ?? null;
    if (common !== null && common !== from && common !== to) {
      const cbid = branchIdByNodeId.get(common);
      const cap = cbid ? branchAttachmentPoint(cbid) : null;
      if (cap) return cap;
    }
    const fa = (() => { const b = branchIdByNodeId.get(from); return b ? branchAttachmentPoint(b) : null; })();
    const ta = (() => { const b = branchIdByNodeId.get(to); return b ? branchAttachmentPoint(b) : null; })();
    if (fa && ta) return { x: (fa.x + ta.x) / 2, y: (fa.y + ta.y) / 2 };
    return ta ?? fa;
  };


  /** Same extent, new centre. A frame that keeps the CURSOR at the viewport
   *  centre rather than the branch's centre: on a large branch the fit is
   *  floored for legibility, so the branch no longer fits and "centred on the
   *  branch" would put the cursor off-screen. */
  /** The smallest bounds centred on (x, y) that hold `b`. */
  const symmetricAbout = (b: Bounds, x: number, y: number): Bounds => {
    const hw = Math.max(x - b.min.x, b.max.x - x);
    const hh = Math.max(y - b.min.y, b.max.y - y);
    return { min: { x: x - hw, y: y - hh }, max: { x: x + hw, y: y + hh } };
  };
  const recentredOn = (b: Bounds, x: number, y: number): Bounds => {
    const hw = (b.max.x - b.min.x) / 2;
    const hh = (b.max.y - b.min.y) / 2;
    return { min: { x: x - hw, y: y - hh }, max: { x: x + hw, y: y + hh } };
  };

  const frameNodeInternal = (
    branchId: string,
    pad = styling.camera.branchFitPad,
    focus?: { kind: string; shortSide: number; labelSize?: number; position: { x: number; y: number } },
  ): void => {
    if (!plant.branches.some((b) => b.id === branchId)) return;
    // Frame the branch's label-inclusive bounds, floored to its parent's extent
    // so a tiny deep stub shows its SIBLINGS instead of over-zooming (see
    // framedBoundsForBranch).
    let bounds = expandBounds(framedBoundsForBranch(plant, styling, currentProjConfigMap, branchId, options.runFiles), pad);
    // ...but the floor widens the frame only as far as the branch's own files
    // still read (READING_TEXT_PX), and never below the fit of the branch's own
    // bounds: pan-zoom lands at least at min(read scale, own fit) (ReadFloor).
    // A folder with no files of its own keeps the floor as it was.
    const readScale = branchFilesReadScale(plant, styling, branchId);
    let ownFrame = expandBounds(frameBoundsForBranch(plant, styling, currentProjConfigMap, branchId, options.runFiles), pad);
    // With a focus block the frame becomes cursor-centred and legibility-floored:
    // fitting a LARGE branch otherwise zooms out until the focus renders as a
    // glyph and the user loses it. Which branch is framed never changes.
    let minScale = 0;
    if (focus && (focus.kind === "lief" || focus.kind === "meristem")) {
      minScale = minScaleForText({
        block: {
          kind: focus.kind,
          shortSide: focus.shortSide,
          ...(focus.labelSize !== undefined && { labelSize: focus.labelSize }),
        },
        titleSize: styling.projection.titleSize,
        basalMag: styling.basalMag,
        liefShortSideInverse: LIEF_SHORT_SIDE_INV,
        textFloorPx: styling.leaf.textFloorPx,
      });
      bounds = recentredOn(bounds, focus.position.x, focus.position.y);
      // The frame is centred on the focus now: the own bounds the reading
      // floor must not crop are taken symmetric about it too.
      ownFrame = symmetricAbout(ownFrame, focus.position.x, focus.position.y);
    }
    const read: ReadFloor | undefined = readScale > 0 ? { scale: readScale, within: ownFrame } : undefined;
    // The branch's own ceiling, not the whole plant's (branchFrameMaxZoom).
    const maxScale = branchFrameMaxZoom(branchId);
    holdFrameAllowance(maxScale);
    const targetNodeId = unfurlActive ? nodeIdByBranchId.get(branchId) : undefined;
    if (targetNodeId !== undefined) {
      // Rail-cam: one smooth geometry-tied bow. A single control point (the
      // common-ancestor junction) between the current focal (flyAlongPath
      // prepends it) and the target's centre — centripetal Catmull-Rom smooths
      // the three into a single graceful arc through the structure, with none of
      // the multi-waypoint zig-zag.
      const pts: { x: number; y: number }[] = [];
      const ctrl = currentFocusNodeId ? railControlPoint(currentFocusNodeId, targetNodeId) : null;
      if (ctrl) pts.push(ctrl);
      pts.push(branchFocalPoint(branchId)); // rise into the target at the end
      panzoom.flyAlongPath(pts, bounds, CAMERA_MS, maxScale, read);
      currentFocusNodeId = targetNodeId;
    } else {
      panzoom.refitAnimated(bounds, CAMERA_MS, minScale, false, maxScale, read);
    }
  };

  // Fade+scale reveal (Task 8): the just-expanded branch's direct children
  // are the newly-revealed layer (the branch itself was already visible —
  // only its children were furled). Opacity/scale only, no geometry
  // recompute; the camera move (frameNodeInternal) is Task 7's job.
  const beginRevealForChildren = (branchId: string): void => {
    skeleton.beginReveal(directChildBranchIds(plant, branchId), styling.unfurl.revealMs);
  };

  // Selection highlight — a SET of emphasised blocks (multi-select); classic
  // single-select is a set of one. The host owns multi-selection RULES
  // (homogeneous kinds, independent subtrees — plugin multi-select.ts); the
  // renderer only paints whatever set it is handed.
  let selectedBlockIds: ReadonlySet<string> = new Set();
  // Selection can also LIGHT the chosen blocks (host-gated). Lighting is the
  // engine's existing emphasis — cursorMagnification, plus exemption from the
  // lief crowding cap — and it is what makes the keyboard
  // cursor findable. Folded in BEFORE setSelectedMany, which already redraws,
  // so this costs zero extra redraws.
  let selectionLight = false;
  const syncSelectionLight = (): void => {
    litBlockIds.clear();
    if (!selectionLight) return;
    // Liefs only: a selected folder's name keeps its own size (founder, 19
    // December 2026). Too small to read, its lens shows it (selectedLensBelowPx).
    const byId = blockByIdOf(plant);
    for (const id of selectedBlockIds) if (byId.get(id)?.kind !== "meristem") litBlockIds.add(id);
  };
  // A selected file of a lief run (interior, or a counted endpoint) pins its
  // run filled at any zoom, so it and its siblings stay drawn until deselected.
  const pinSelectedRuns = (blockIds: ReadonlySet<string>): void => {
    if (!skeleton.runTable()) return;
    const pins = new Set<string>();
    for (const id of blockIds) {
      const runId = skeleton.runOfBlock(id);
      if (runId !== undefined) pins.add(runId);
    }
    skeleton.pinRuns(pins);
  };
  // The block the selected held lens holds (the skeleton's setLensHolder):
  // only with the light overlay; without it every selected block keeps
  // selection's own look.
  let lensHolder: string | null = null;
  const setLensHolder = (id: string | null): boolean => {
    const next = lightCanvas ? id : null;
    if (next === lensHolder) return false;
    lensHolder = next;
    skeleton.setLensHolder(next);
    return true;
  };
  const selectGroupMany = (blockIds: ReadonlySet<string>): void => {
    // The same selection asked for again (a host re-applying it after an
    // update) changes nothing: no redraw of the whole coral for it.
    let same = blockIds.size === selectedBlockIds.size;
    if (same) for (const id of blockIds) if (!selectedBlockIds.has(id)) { same = false; break; }
    selectedBlockIds = blockIds;
    // The selected role holds the first item (holdSelected): told before the
    // selection's redraw, so the holder costs no redraw of its own.
    const holderMoved = setLensHolder(blockIds.values().next().value ?? null);
    if (same && !holderMoved) return;
    syncSelectionLight();
    pinSelectedRuns(blockIds);
    skeleton.setSelectedMany(blockIds);
  };
  // A node by hierarchy id: a real block, or (count-only plant with run files)
  // an interior file of a lief run — `block` then only once its run is built.
  // `blockId`: the block already in hand (a click's), kept when it bears the id.
  const resolveNode = (hierarchyId: string, blockId?: string): { id: string; ref: NodeRef; block: Block | null } | null => {
    const own = blockId === undefined ? undefined : blockByIdOf(plant).get(blockId);
    const block = own && (own as { hierarchyId?: string }).hierarchyId === hierarchyId ? own : blockByHierarchyIdOf(plant).get(hierarchyId);
    const ref = block ? nodeRefFor(block) : null;
    if (block && ref) return { id: block.id, ref, block };
    const f = options.runFiles ? locateRunFile(skeleton.runTable(), options.runFiles, hierarchyId) : null;
    return f ? { id: f.blockId, ref: f.ref, block: skeleton.filledBlock(f.blockId) } : null;
  };

  // ── The held lenses (spec 2026-11-24-held-lens-design.md) ──────────────────
  // Per role: what the host named (kept by hierarchy id, so a rebuild holds it
  // again), the spec the light holds, and, for a fallback target, its place
  // in world units (carried to the canvas at each redraw).
  const HELD_ROLES: readonly HeldRole[] = ["found", "selected"];
  const heldNamed: Record<HeldRole, { hid: string; opts: HoldLensOptions } | null> = { found: null, selected: null };
  const heldSpec: Record<HeldRole, HeldSpec | null> = { found: null, selected: null };
  const heldWorld: Record<HeldRole, { x: number; y: number } | null> = { found: null, selected: null };
  /** A lens target for an item the coral does not draw: a file lief of `name`
   *  (as a run's filled file is made; a folder's has no file type) at `w`, in
   *  the branch of `folder`, taking its folder's run's size when it has one. */
  const fallbackTarget = (id: string, hid: string, name: string, isFolder: boolean, folder: Block, w: { x: number; y: number }): LightFileTarget | null => {
    const runId = skeleton.runTable()?.byFolderId.get((folder as { hierarchyId?: string }).hierarchyId ?? "");
    const run = runId === undefined ? undefined : skeleton.runTable()!.byRunId.get(runId);
    const endpoint = run ? plant.blocks.find((b) => b.id === run.endpointIds[0]) : undefined;
    const size = endpoint ?? folder;
    const b: LiefBlock = {
      id, kind: "lief", branchId: folder.branchId, index: 0, arcPosition: 0,
      shortSide: size.shortSide, position: w, tangent: folder.tangent, rotation: folder.tangent, side: "right",
      name, hierarchyId: isFolder ? "" : hid,
    };
    const labelSize = (size as { labelSize?: number }).labelSize;
    if (labelSize !== undefined) (b as LiefBlock & { labelSize?: number }).labelSize = labelSize;
    const lp = labelParamsForBlock(b, makeLabelParamsCtx(plant, styling, currentProjConfigMap));
    if (!lp) return null;
    if (isFolder) { delete lp.fileType; delete lp.ext; }
    return { kind: "file", id, d: 0, lp, ax: 0, ay: 0, under: true };
  };
  /** A resolved item's own place for when the redraw draws nothing of it
   *  (heldTargetOf null: a folder's name not drawn, a run's endpoint file
   *  hidden in its envelope, a file panned off the canvas): a folder's
   *  meristem, with a lens of its own name; a file's own ray end, with its
   *  own label params; a file of a run not built yet, its run's place at its
   *  run's size. In world units; null when there is none. */
  const nodePlaceOf = (node: { id: string; ref: NodeRef; block: Block | null }, hid: string): { fallback: LightFileTarget; world: { x: number; y: number } } | null => {
    const b = node.block;
    if (b?.kind === "meristem") {
      const fallback = fallbackTarget(node.id, hid, node.ref.name, true, b, b.position);
      return fallback ? { fallback, world: b.position } : null;
    }
    if (b?.kind === "lief") {
      const lp = labelParamsForBlock(b, makeLabelParamsCtx(plant, styling, currentProjConfigMap));
      if (!lp) return null;
      return { fallback: { kind: "file", id: node.id, d: 0, lp, ax: 0, ay: 0, under: true }, world: { x: lp.anchorX, y: lp.anchorY } };
    }
    if (b || node.ref.kind !== "lief") return null;
    const f = options.runFiles ? locateRunFile(skeleton.runTable(), options.runFiles, hid) : null;
    const endpoint = f ? blockByIdOf(plant).get(f.entry.endpointIds[0] ?? "") : undefined;
    if (!f || !endpoint) return null;
    const world = runFilePlace(f.entry, f.fileIndex);
    const fallback = fallbackTarget(node.id, hid, node.ref.name, false, endpoint, world);
    return fallback ? { fallback, world } : null;
  };
  /** The spec a role holds for `hid`, and its fallback's world place; null
   *  when the item has no place. `blockId`: as resolveNode's. */
  const heldSpecOf = (hid: string, opts: HoldLensOptions, blockId?: string): { spec: HeldSpec; world: { x: number; y: number } | null } | null => {
    const node = resolveNode(hid, blockId);
    if (node) {
      const spec: HeldSpec = { id: node.id };
      const pos = node.block?.position;
      if (pos) spec.near = { x: pos.x, y: pos.y };
      if (opts.at) spec.at = opts.at;
      const place = nodePlaceOf(node, hid);
      if (place) spec.fallback = place.fallback;
      return { spec, world: place?.world ?? null };
    }
    if (opts.frond === undefined || !opts.name) return null;
    const folder = resolveNode(opts.frond)?.block;
    if (!folder || folder.kind !== "meristem") return null;
    // The middle of the folder's own frond at the end of its branch (not of
    // its sub-tree); a folder with no files of its own: its meristem.
    const fb = frondBoundsForFolder(plant, styling, currentProjConfigMap, folder.branchId, options.runFiles);
    const world = fb ? { x: (fb.min.x + fb.max.x) / 2, y: (fb.min.y + fb.max.y) / 2 } : folder.position;
    const id = "held:" + hid;
    const fallback = fallbackTarget(id, hid, opts.name, opts.isFolder === true, folder, world);
    if (!fallback) return null;
    const spec: HeldSpec = { id, fallback };
    if (opts.at) spec.at = opts.at;
    return { spec, world };
  };
  /** Carry each fallback's place to the canvas (CSS px) at the current view. */
  const placeHeldFallbacks = (): void => {
    const v = skeleton.view();
    for (const role of HELD_ROLES) {
      const f = heldSpec[role]?.fallback, w = heldWorld[role];
      if (!f || !w) continue;
      f.ax = w.x * v.scale + v.tx;
      f.ay = w.y * v.scale + v.ty;
    }
  };
  /** The points of light: one per held role the light lenses (an item already
   *  past a held lens has none; nor does anything without the light). */
  const placeStars = (): void => {
    const pts: { x: number; y: number }[] = [];
    if (lightOverlay) {
      for (const role of HELD_ROLES) {
        const p = lightOverlay.heldPoint(role);
        if (p?.lens) pts.push({ x: p.sx, y: p.sy });
      }
    }
    foundMark.set(pts);
  };
  const setHeld = (role: HeldRole, held: { spec: HeldSpec; world: { x: number; y: number } | null } | null): void => {
    heldSpec[role] = held?.spec ?? null;
    heldWorld[role] = held?.world ?? null;
    placeHeldFallbacks();
    lightOverlay?.hold(role, heldSpec[role]);
    placeStars();
    // A holder the selection's own redraw did not already know (a re-hold
    // after a rebuild, a host's own hold): redraw when it restyles a
    // selected block.
    if (role === "selected") {
      const was = lensHolder;
      if (setLensHolder(heldSpec.selected?.id ?? null) &&
          ((lensHolder !== null && selectedBlockIds.has(lensHolder)) || (was !== null && selectedBlockIds.has(was)))) {
        skeleton.redrawLast();
      }
    }
  };
  heldAfterRedraw = () => { placeHeldFallbacks(); placeStars(); };
  /** holdLens: the same item again only moves its sway. `blockId`: as resolveNode's. */
  const holdRole = (role: HeldRole, hid: string | null, opts: HoldLensOptions = {}, blockId?: string): boolean => {
    if (hid === null) { heldNamed[role] = null; setHeld(role, null); return true; }
    const prev = heldNamed[role], spec = heldSpec[role];
    if (prev && spec && prev.hid === hid && prev.opts.name === opts.name && prev.opts.isFolder === opts.isFolder && prev.opts.frond === opts.frond) {
      heldNamed[role] = { hid, opts };
      const next: HeldSpec = { ...spec };
      if (opts.at) next.at = opts.at; else delete next.at;
      setHeld(role, { spec: next, world: heldWorld[role] });
      return true;
    }
    const held = heldSpecOf(hid, opts, blockId);
    heldNamed[role] = held ? { hid, opts } : null;
    setHeld(role, held);
    return held !== null;
  };
  /** A rebuild minted new block ids: hold both roles again from their names. */
  const reholdRoles = (): void => {
    for (const role of HELD_ROLES) {
      const named = heldNamed[role];
      if (!named) continue;
      const held = heldSpecOf(named.hid, named.opts);
      if (!held) heldNamed[role] = null;
      setHeld(role, held);
    }
  };
  /** The selected role follows the selection: its first item, or none. */
  const holdSelected = (hid: string | null, blockId?: string): void => { holdRole("selected", hid, {}, blockId); };
  const selectGroup = (blockId: string | null): void => {
    if (blockId !== null && selectedBlockIds.size === 1 && selectedBlockIds.has(blockId)) return;
    selectGroupMany(blockId === null ? new Set() : new Set([blockId]));
  };

  // ── The opening frame ─────────────────────────────────────────────────────
  const GROWTH_MARGIN_PX = 24;
  // The opening frame (frameOpening): one fixed frame sized from the FINAL
  // coral, held from the first mount until fitAll/fullView. `box` is the
  // camera's plant bounds meanwhile (zoom floor and pan clamp); `view` the
  // frame last applied, null once the camera moved off it (the user's move,
  // a key, a node frame) — from then a resize leaves the camera alone.
  let opening: { final: Bounds; extents: FitExtent[]; clearance: number; box: Bounds; maxScale: number; view: View | null; follow: boolean } | null = null;
  // The plant bounds pan-zoom should clamp to for content bounds `cur`.
  const cameraBounds = (cur: Bounds): Bounds => (opening ? opening.box : cur);
  // Within float noise of a landed tween.
  const sameView = (a: View, b: View): boolean =>
    Math.abs(a.scale - b.scale) <= 1e-6 * b.scale &&
    Math.abs(a.tx - b.tx) < 0.5 && Math.abs(a.ty - b.ty) < 0.5;
  // Back to the bare coral's bounds and floor, without moving the camera now
  // (the fit that follows does that).
  const endGrowth = (): void => {
    if (opening === null) return;
    opening = null;
    panzoom.setPlantBounds(wholeCoralBounds(), { preserveView: true, reclamp: false });
  };

  // The layout box, as pan-zoom reads it: gBCR only as a fallback.
  const layoutViewport = (): { width: number; height: number } => ({
    width: svg.clientWidth || svg.getBoundingClientRect().width,
    height: svg.clientHeight || svg.getBoundingClientRect().height,
  });
  const frameOpeningInternal = (o: { finalPlant: Plant; clearance: number }): void => {
    releaseFrameAllowance(); // a whole-plant frame
    const projMap = buildProjectionConfigMap(o.finalPlant, styling);
    const final = projectedContentBounds(o.finalPlant, styling, projMap);
    // The final coral's folder titles at their drawn size, in the canvas's
    // own label measure: the opening keeps them in as the settled fit does.
    const extents = projectedTitleExtents(o.finalPlant, styling, projMap, skeleton.measure);
    const box = openingBox(final, o.clearance);
    // The same zoom cap a fit of the final coral uses (frame ceiling, 200×).
    const maxScale = Math.min(frameMaxZoomFor(o.finalPlant), 200);
    opening = { final, extents, clearance: o.clearance, box, maxScale, view: null, follow: true };
    panzoom.setPlantBounds(box, { preserveView: true, reclamp: false });
    const v = openingFrame(final, layoutViewport(), o.clearance, GROWTH_MARGIN_PX, maxScale, extents);
    if (!v) return; // an unusable viewport: the first usable resize frames it
    opening.view = v;
    panzoom.setTransform(v.tx, v.ty, v.scale);
  };
  // pan-zoom's resize hook: the opening frame for the new viewport, or null to
  // leave the camera alone (no opening, or the camera is no longer ours).
  const openingResizeView = (viewport: { width: number; height: number }): View | null => {
    if (!opening || !opening.follow) return null;
    const current: View = { tx: currentTx, ty: currentTy, scale: currentScale };
    if (panzoom.isCameraUserOwned() || (opening.view !== null && !sameView(current, opening.view))) {
      opening.follow = false;
      return null;
    }
    const v = openingFrame(opening.final, viewport, opening.clearance, GROWTH_MARGIN_PX, opening.maxScale, opening.extents);
    if (!v) return null;
    opening.view = v;
    return v;
  };

  // Animate the camera to the whole (label-inclusive) coral — same bounds
  // expression as the initial mount fit, recomputed against the CURRENT plant.
  const fitAllInternal = (durationMs = 500): void => {
    endGrowth();
    releaseFrameAllowance();
    // Whole-coral fit resets the rail focus — the next branch-frame flies fresh
    // from the overview rather than along a stale (pre-fit) rail.
    currentFocusNodeId = null;
    panzoom.refitAnimated(wholeCoralBounds(), durationMs, 0, true);
  };

  // ── Transition render internals (shared by the handle methods + the unfurl
  // driver, Task 9b) ─────────────────────────────────────────────────────────
  // renderSnapshotInternal: paint `snapshot` at the CURRENT camera, clearing any
  // per-block alpha left by a transition frame (setBlockAlpha does NOT self-clear
  // — a stale alpha would multiply into every later redraw). This is the guaranteed
  // clean-frame render the unfurl driver ends on.
  // `stableMeristems` is ONLY set true by the growth-FILM's public
  // `renderSnapshot` handle method (its captured follow-up redraw needs every
  // meristem title forced full-text). The interactive unfurl's settle reuses
  // this same internal but passes false, so the film-only flag can never leak
  // into — and stick after — an interactive settle (Fix 1b).
  const renderSnapshotInternal = (snapshot: Plant, stableMeristems: boolean): void => {
    skeleton.setBlockAlpha(null);
    // Belt-and-suspenders (mirrors the setBlockAlpha(null) reset just above):
    // a normal snapshot redraw always shows full lief text (frac 1) with NO
    // reveal scope, even if a prior transition left the reveal channel mid-fade.
    skeleton.setLiefTextReveal(1, null);
    const projConfig = buildProjectionConfigMap(snapshot, styling);
    skeleton.setStableMeristems(stableMeristems);
    skeleton.setPlant(snapshot, undefined, projConfig, null, new Set());
    skeleton.redraw(currentTx, currentTy, currentScale);
  };

  // renderTransitionFrameInternal: paint ONE transition frame — override the
  // swept liefs' relative angle (fold-out) on a fresh projection map, redraw in
  // place. The lief-text fade is a separate channel (skeleton.setLiefTextReveal,
  // driven per frame by the live-sweep driver's `render`); the retired keyframe
  // per-block-alpha fade is gone.
  const renderTransitionFrameInternal = (
    frame: Plant,
    opts: { liefAngleById?: Map<string, number> },
  ): void => {
    // Interactive sweep frames must NEVER force-show meristems: reset the
    // film-only flag so a stale `true` (e.g. from an earlier renderSnapshot)
    // can't leak in and balloon the swept titles (Fix 1b).
    skeleton.setStableMeristems(false);
    const projConfig = applyLiefAngleOverrides(
      buildProjectionConfigMap(frame, styling),
      opts.liefAngleById,
    );
    skeleton.setPlant(frame, undefined, projConfig, null, new Set());
    skeleton.redraw(currentTx, currentTy, currentScale);
  };

  // The mount holds AT MOST ONE in-flight unfurl transition. cancelActiveTransition
  // snaps it to the clean final frame (renderFinal → renderSnapshot, clearing block
  // alpha) and drops the reference. Idempotent: the driver no-ops a second cancel,
  // and a settled transition already nulled itself via `done`.
  //
  // Fix I1: the driver's `handle.cancel()` paints a TERMINAL frame via the
  // sweep's own `render` closure — for a REVERSE (furl) sweep that's the
  // shrunk/folded stub with `setLiefTextReveal(0, N-subtree scope)`. Because
  // `activeTransition` is nulled BEFORE `cancel()` runs, the sweep's deferred
  // `done.then(...)` reconciliation (which would collapse furl-state / reset
  // the reveal channel) is skipped by its `activeTransition === handle` guard
  // — so an aborted furl left the canvas stuck showing a text-less, dimmed
  // stub for a branch that's still logically OPEN, with the lief-text-reveal
  // channel wedged at (frac 0, N-subtree scope) forever (nothing else resets
  // it). Reconcile here instead: whenever a transition was actually in
  // flight, follow its cancel with a `renderSnapshotInternal(plant, false)` —
  // the mount's committed geometry (for an aborted FURL, `plant` is still the
  // OPEN branch — "aborted → stay open"; for an aborted UNFURL, `plant` is
  // already the natural target, set synchronously before the sweep starts).
  // `renderSnapshotInternal` resets the reveal channel to (1, null), resets
  // block-alpha, and re-keys the canvas to `plant`'s ids — exactly what the
  // driver's terminal render bypasses. Guarded on the captured handle (not
  // the now-null `activeTransition`) so a no-op cancel (nothing in flight)
  // does nothing extra.
  let activeTransition: LiveSweepHandle | null = null;
  // Mount-scoped capture of the current frame's lief fold-out fraction. The
  // live-sweep `buildFrame` sets it (liefRelativeAngle is a VIEWER-side
  // projection knob, not engine geometry, so it can't go through build()); the
  // paired `render` reads it back the same frame to fold the unfurling node's
  // liefs. buildFrame/render fire back-to-back per frame, so the capture is
  // reliable. Default 1 (fully open) so any stray render outside a sweep is natural.
  let currentLiefAngleFrac = 1;
  // A note-open deferred to the current unfurl transition's settle (the unfurl
  // branch of toggleFurlByNode stashes its `onUnfurlSettle` here when it arms
  // the sweep). It fires exactly once — either at the natural settle, or, when
  // the sweep is cancelled by a USER INPUT STEAL (pan/zoom), carried through the
  // cancel so the note the user asked for still opens. A cancel by a SUPERSEDING
  // toggle / vault rebuild drops it (the new action owns the next open).
  let pendingDeferredOpen: (() => void) | null = null;
  const cancelActiveTransition = (runPendingOpen = false): void => {
    const t = activeTransition;
    activeTransition = null;
    if (t === null) return;
    t.cancel();
    // Reconcile the canvas to committed state (see the Fix I1 note above) —
    // ONLY when a transition was actually in flight.
    renderSnapshotInternal(plant, false);
    // Settle the pending deferred note-open (if any). A pan/zoom steal
    // (runPendingOpen) still owes the user the open they clicked for, so run it
    // AFTER the reconcile (plant is settled). A superseding toggle / rebuild
    // (runPendingOpen false) drops it. Capture+null first so it fires exactly
    // once and the transition's own `done.then` settle can't double-run it.
    const pending = pendingDeferredOpen;
    pendingDeferredOpen = null;
    if (runPendingOpen && pending) pending();
  };

  // ── Build-per-state furl routines (Task 9a, active mode only) ──────────────
  // Rebuild the plant for the current `furled` (NODE id) state and re-render
  // via the existing snapshot path — INSTANT (no rAF/animation; that's 9b).
  // Hidden branches are ABSENT from the built plant, so this path NEVER calls
  // applyFurl / skeleton.setFurlState (no visibility-gating — no double-hide).
  const rebuildForFurl = (): void => {
    underlayChanged();
    plant = build(
      hierarchyForFurlState(fullHierarchy!, furled),
      undefined,
      engineConfig!,
    ) as unknown as Plant;
    // Selection block ids don't survive a rebuild — clear the (now-stale) ring.
    selectedBlockIds = new Set();
    syncSelectionLight();
    skeleton.pinRuns(new Set());
    skeleton.setSelected(null);
    currentProjConfigMap = buildProjectionConfigMap(plant, styling);
    skeleton.setPlant(plant, undefined, currentProjConfigMap, null, new Set());
    rebuildNodeMaps();
    // Re-apply the cached agent tints (Fix 9a-review #1): the maps setAgentTints
    // stored are keyed by the OLD plant's ephemeral block/branch ids, which this
    // rebuild just replaced wholesale — re-resolve the path-keyed cache against
    // the new plant so the glow doesn't vanish. No-op when tints were never set.
    if (cachedTintColorsByPath.size > 0) applyAgentTintsInternal(cachedTintColorsByPath);
    // Re-apply cached seed badges too — same staleness fix, same guard.
    if (cachedSeedBadgePaths.size > 0) applySeedBadgesInternal(cachedSeedBadgePaths);
    render();
    // The held lenses too: their block ids were this rebuild's to replace.
    // The selected lens goes with the selection cleared above; the found one
    // is held again.
    holdSelected(null);
    reholdRoles();
    // Re-clamp to the new plant's bounds, keeping the camera where it is (a
    // separate camera anchor follows in the click/API caller). Guarded like
    // update(): a 0×0 (hidden) pane produces a NaN transform.
    const rect = svg.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      // While an opening frame holds, its box (as update() does).
      panzoom.setPlantBounds(cameraBounds(wholeCoralBounds()), {
        preserveView: true,
      });
    }
  };

  // Engine-knob rebuild (site `?dev` panel): a slider drag fires many `input`s,
  // and each engine-knob change needs a full `build()`. Coalesce to one rebuild
  // per animation frame so scrubbing stays smooth. No-op outside the live-engine
  // (unfurl) path — frozen bundles have nothing to rebuild.
  let engineRebuildScheduled = false;
  const scheduleEngineRebuild = (): void => {
    if (engineRebuildScheduled || !unfurlActive) return;
    engineRebuildScheduled = true;
    win.requestAnimationFrame(() => {
      engineRebuildScheduled = false;
      rebuildForFurl();
    });
  };

  // Return a COPY of `engineConfig` with a SPARSE per-node override that folds/
  // grows just node `nodeId`'s branch — only `growthFactor`/`foldFactor`, never
  // mutating the shared config. Used per live-sweep frame to rebuild the plant
  // with the unfurling node partly grown-in / folded.
  const withOverride = (
    cfg: EngineConfig,
    nodeId: string,
    o: { growthFactor: number; foldFactor: number },
  ): EngineConfig => ({
    ...cfg,
    overrides: {
      ...(cfg.overrides ?? {}),
      [nodeId]: { growthFactor: o.growthFactor, foldFactor: o.foldFactor },
    },
  });

  // Build the per-lief fold-out angle map for the unfurling node's branch (the
  // branch in `frame` whose tip meristem `hierarchyId === nodeId`): each lief on
  // that branch takes `frac * (π/2)` — its natural liefRelativeAngle scaled by
  // the sweep's liefAngleFrac. liefRelativeAngle is a viewer-side projection
  // knob, so it rides the projection map (renderTransitionFrameInternal), not build().
  const liefAnglesForNode = (
    frame: Plant,
    nodeId: string,
    frac: number,
  ): Map<string, number> => {
    const m = new Map<string, number>();
    const branchId = frame.blocks.find(
      (b) => b.kind === "meristem" && (b as { hierarchyId?: string }).hierarchyId === nodeId,
    )?.branchId;
    if (branchId === undefined) return m;
    const angle = frac * (Math.PI / 2);
    for (const b of frame.blocks) {
      if (b.kind === "lief" && b.branchId === branchId) m.set(b.id, angle);
    }
    return m;
  };

  // Toggle furl for a NODE id. Furled → UNFURL one level: drop this node, then
  // add its DIRECT children that are themselves furlable (so they land as
  // furled stubs — progressive disclosure). Unfurled → FURL: add this node.
  const toggleFurlByNode = (nodeId: string, onUnfurlSettle?: () => void): void => {
    // At most one in-flight sweep: any new toggle cancels the previous one
    // (snapping it to its final full-open frame) before we start.
    cancelActiveTransition();

    if (furled.has(nodeId)) {
      // ── UNFURL: animate via a live per-frame rebuild (Task 6 live-sweep) ────
      // 1. The SAME instant state update 9a does: unfurl one level (drop this
      //    node, re-furl its furlable direct children as stubs), then rebuild
      //    the plant to the natural target, rebuild node maps + re-apply tints.
      //    Mount state (`plant`) is fully consistent immediately, exactly as 9a
      //    — only the VISIBLE frames are deferred to the sweep below, which
      //    paints its own temporary per-frame builds without touching `plant`.
      furled.delete(nodeId);
      for (const childId of directChildNodeIds.get(nodeId) ?? []) {
        if (furlableNodes.has(childId)) furled.add(childId);
      }
      rebuildForFurl();
      // 2. Build the sweep's buildFrame/render closures up front (tune-camera-
      //    sequence) — they're used BOTH for the one-off stub render below AND
      //    as the live sweep's own per-frame callbacks. Each frame rebuilds the
      //    target-furled hierarchy with a sparse growthFactor/foldFactor
      //    override on the unfurling node, captures the frame's liefAngleFrac,
      //    and paints it (canvas geometry + lief fold-out + lief-text reveal).
      const buildFrame = (p: FrameOverrides): Plant => {
        currentLiefAngleFrac = p.liefAngleFrac;
        return build(
          hierarchyForFurlState(fullHierarchy!, furled),
          undefined,
          withOverride(engineConfig!, nodeId, {
            growthFactor: p.growthFactor,
            foldFactor: p.foldFactor,
          }),
        ) as unknown as Plant;
      };
      const render = (frame: Plant, opts: { textRevealFrac: number }): void => {
        // Scope the text-reveal to the unfurling branch N's SUBTREE in THIS
        // frame (lief + meristem block ids), recomputed per frame since growth
        // adds/removes blocks — so only N's subtree titles+liefs hide during
        // grow; the rest of the coral stays fully lit (Fix 2).
        skeleton.setLiefTextReveal(
          opts.textRevealFrac,
          subtreeLabelBlockIds(frame, nodeId),
        );
        renderTransitionFrameInternal(frame, {
          liefAngleById: liefAnglesForNode(frame, nodeId, currentLiefAngleFrac),
        });
      };
      // 3. Paint the branch as a fully-closed STUB before the camera moves.
      //    rebuildForFurl (above) already committed the NATURAL (full-grown)
      //    target to the canvas — its setPlant + setPlantBounds(preserveView)
      //    redraw synchronously — so without this, the fully-open plant would
      //    flash on screen while the camera is still panning toward it. This
      //    one-off render (same closures the sweep uses) overwrites that paint
      //    synchronously, in the same tick, before anything is observable.
      render(buildFrame({ growthFactor: 0, foldFactor: 0, liefAngleFrac: 0 }), { textRevealFrac: 0 });
      // 4. Grow the unfurl IN PLACE — in whatever view the coral is already in,
      //    with NO camera move first (startDelayMs 0 → growth begins immediately).
      //    Moving the camera during/around growth is what made the coral feel
      //    jumpy; keeping it still means the branches simply sprout where they
      //    are. The single camera move — opening the panel and recentring the
      //    now-grown coral into the coral-panel — happens ONCE, on settle (below).
      const handle = runLiveSweep({
        nodeId,
        buildFrame,
        render,
        durationMs: SWEEP_MS,
        startDelayMs: 0,
      });
      activeTransition = handle;
      // Stash the note-open for this transition so a pan/zoom steal mid-sweep can
      // still run it (cancelActiveTransition(true)); a superseding toggle drops it.
      if (onUnfurlSettle) pendingDeferredOpen = onUnfurlSettle;
      // On settle, drop the reference AND run a clean snapshot of the held
      // `plant` (natural target) so setLiefTextReveal/block-alpha reset and the
      // canvas ends keyed to the mount's real plant ids. Guarded so a cancel
      // (which nulls activeTransition first) doesn't double-render.
      void handle.done.then(() => {
        if (activeTransition === handle) {
          activeTransition = null;
          // Interactive settle: stableMeristems FALSE so the film-only flag
          // never sticks after the unfurl (Fix 1b).
          renderSnapshotInternal(plant, false);
          handlers.onUnfurlChange?.();
          // Growth is done and settled — NOW open the note and recentre in ONE
          // clean camera move (Pavlos: grow in place, then the panel opens and the
          // coral recentres). Add panel-inset FIRST so the panel-open's own
          // setPanelInset(true) is a no-op (no double move); then frame the node
          // into the coral-panel — the single, post-growth camera move. Fires on
          // NATURAL completion only (guarded by activeTransition === handle): a
          // superseding click cancels this transition and skips the stale open.
          // Run via the pending slot so a steal-cancel that already fired the
          // open (cancelActiveTransition(true)) doesn't double-fire it here.
          const open = pendingDeferredOpen;
          if (open) {
            pendingDeferredOpen = null;
            document.body.classList.add("panel-inset");
            open();
          }
          // Recentre the now-grown coral into the coral-panel — the single,
          // post-growth camera move. The panel inset is derived from the panel's
          // own width (readInsets), not the transform-tainted svg rect, and the
          // fly eases the focal's on-screen anchor toward its inset position (see
          // flyAlongPath), so this lands in the coral-panel as ONE fluid move.
          if (!options.noUnfurlCamera) frameNodeByNodeId(nodeId);
        }
      });
    } else {
      // ── FURL of an OPEN node: play the unfurl IN REVERSE (fold up + shrink to
      // a stub), THEN collapse to the real furled hierarchy on settle (Task
      // tune-reverse-furl). Do NOT mutate furl-state yet — the branch must stay
      // UNFURLED so buildFrame renders the OPEN geometry we animate FROM; the
      // collapse is deferred to the sweep's `done` so the reverse playback ends
      // on the stub exactly as the true furled stub takes its place.
      //
      // Same buildFrame/render closures the unfurl path uses (sparse growth/
      // fold override on N; scoped text-reveal + lief fold-out per frame). Here
      // `furled` still has N OPEN, so each frame rebuilds the open branch partly
      // shrunk/folded — the reverse sweep drives growth/fold 1→0.
      const buildFrame = (p: FrameOverrides): Plant => {
        currentLiefAngleFrac = p.liefAngleFrac;
        return build(
          hierarchyForFurlState(fullHierarchy!, furled),
          undefined,
          withOverride(engineConfig!, nodeId, {
            growthFactor: p.growthFactor,
            foldFactor: p.foldFactor,
          }),
        ) as unknown as Plant;
      };
      const render = (frame: Plant, opts: { textRevealFrac: number }): void => {
        skeleton.setLiefTextReveal(
          opts.textRevealFrac,
          subtreeLabelBlockIds(frame, nodeId),
        );
        renderTransitionFrameInternal(frame, {
          liefAngleById: liefAnglesForNode(frame, nodeId, currentLiefAngleFrac),
        });
      };
      // No camera `startDelayMs` — the branch is already framed (the user
      // clicked furl on it); the parent recenter happens on settle below.
      const handle = runLiveSweep({
        nodeId,
        buildFrame,
        render,
        durationMs: SWEEP_MS,
        reverse: true,
      });
      activeTransition = handle;
      // On settle, NOW collapse: the existing instant-furl state update (add N
      // to `furled`), rebuild to the TRUE furled hierarchy (swaps the animated
      // open-branch stub for the real furled stub — visually continuous), then
      // recenter the PARENT branch (the existing furl camera behaviour). Guarded
      // so an external cancel (which nulls activeTransition first) doesn't
      // collapse a furl the user aborted.
      void handle.done.then(() => {
        if (activeTransition === handle) {
          activeTransition = null;
          furled.add(nodeId);
          rebuildForFurl();
          renderSnapshotInternal(plant, false); // reset reveal(1,null)+alpha+stableMeristems (Fix item 2)
          handlers.onUnfurlChange?.();
          const parentNodeId = parentNodeIdByNode.get(nodeId);
          if (parentNodeId !== undefined && branchIdByNodeId.has(parentNodeId)) {
            frameNodeByNodeId(parentNodeId);
          } else {
            panzoom.refit();
          }
        }
      });
    }
  };

  // Camera anchor keyed by NODE id across the rebuild: resolve the branch in the
  // NEW plant whose meristem hierarchyId === nodeId, then frame it.
  // Framing pad for the unfurl/recenter camera: the branch fills ~1/pad of the
  // frame. Looser than a tight fit so lower-level branches aren't over-zoomed and
  // the attention shift into them is gentler (Pavlos: more padding = smoother).
  const frameNodeByNodeId = (nodeId: string, pad = styling.camera.branchFramePad): void => {
    const branchId = branchIdByNodeId.get(nodeId);
    if (branchId) frameNodeInternal(branchId, pad);
  };

  let pendingClick: number | null = null;
  // The block the live pendingClick belongs to (the pair test for selectAtOnce).
  let pendingClickBlock: string | null = null;
  // setReportOnlyClick: the clicks that are only reported (null: none).
  let reportOnlyClick: ((node: NodeRef) => boolean) | null = null;
  const onClick = (e: MouseEvent): void => {
    const pip = pipAtClientPoint(e.clientX, e.clientY);
    if (pip) {
      handlers.onAgentPipClick?.((pip.block as { hierarchyId?: string }).hierarchyId ?? "", pip.index);
      return;
    }
    const block = blockAtClientPoint(e.clientX, e.clientY, true);
    const ref = block ? nodeRefFor(block) : null;
    if (!ref) {
      // A plain click on empty space clears the selection (founder's review,
      // 11 Nov 2026), after the same dblclick window so a double-click's
      // first click doesn't flash it away. A drag's trailing click never
      // gets here (pan-zoom swallows it).
      // A selected lens of an item with no block is a selection too.
      if (e.metaKey || e.ctrlKey || (selectedBlockIds.size === 0 && heldNamed.selected === null)) return;
      if (pendingClick !== null) win.clearTimeout(pendingClick);
      if (styling.camera.selectAtOnce) {
        // Cleared on the click itself (a double click on empty space is two
        // clears of nothing).
        pendingClick = null;
        selectGroup(null);
        holdSelected(null);
        handlers.onSelectionCleared?.();
        return;
      }
      pendingClick = win.setTimeout(() => {
        pendingClick = null;
        selectGroup(null);
        holdSelected(null);
        handlers.onSelectionCleared?.();
      }, CLICK_CANCEL_MS);
      return;
    }
    // Cmd/ctrl-click → the additive multi-select channel (opt-in, see
    // MountHandlers). Fires IMMEDIATELY: an additive click never opens a note,
    // so the 250ms dblclick-cancel window doesn't apply — and it never moves
    // the camera and never routes furl intents. The host computes the new set
    // (its rules) and calls back highlightNodes; the renderer paints nothing here.
    if ((e.metaKey || e.ctrlKey) && handlers.onNodeAdditiveClick) {
      if (pendingClick !== null) {
        win.clearTimeout(pendingClick);
        pendingClick = null;
      }
      handlers.onNodeAdditiveClick(ref);
      return;
    }
    // A click the host only wants reported (setReportOnlyClick): no selection,
    // no camera, no draw; the host is told once the click is known to be single.
    if (reportOnlyClick !== null && reportOnlyClick(ref)) {
      if (pendingClick !== null) win.clearTimeout(pendingClick);
      pendingClickBlock = block!.id;
      pendingClick = win.setTimeout(() => {
        pendingClick = null;
        pendingClickBlock = null;
        handlers.onNodeClick?.(ref);
      }, CLICK_CANCEL_MS);
      return;
    }
    // The second click of a double click: the first click's timer is still live
    // for this same block.
    const secondOfPair = pendingClick !== null && pendingClickBlock === block!.id;
    if (pendingClick !== null) win.clearTimeout(pendingClick);
    const atOnce = styling.camera.selectAtOnce;
    // Select (and own the camera BEFORE the host opens its HUD: opening the HUD
    // resizes the plant pane (and pop-out panes transit through 0×0), and
    // without ownership the resize-driven auto-fit would jump the view to
    // whole-plant before the host's frameNode lands — the "view resets after a
    // spell" flicker).
    const select = (): void => {
      selectGroup(block!.id);
      holdSelected(ref.hierarchyId, block!.id);
      panzoom.ownCamera();
    };
    if (atOnce) {
      // Select again on the second click of a pair (harmless), but tell the
      // host once per double click.
      select();
      if (!secondOfPair) handlers.onNodeSelect?.(ref);
    }
    pendingClickBlock = block!.id;
    pendingClick = win.setTimeout(() => {
      pendingClick = null;
      pendingClickBlock = null;
      if (!atOnce) select();

      // ── Build-per-state click routing (Task 9a) ────────────────────────────
      // Node identity is the meristem hierarchyId; resolve the clicked block's
      // branch → nodeId and route the furl intent, rebuilding per state.
      if (unfurlActive) {
        const nodeId = nodeIdByBranchId.get(ref.branchId);
        const meristemFurled =
          block!.kind === "meristem" && nodeId !== undefined && furled.has(nodeId);
        if (isExpandAffordance(block!) || meristemFurled) {
          // Unfurl one level — toggleFurlByNode itself now owns the camera
          // move (stub-render → frame the node's branch → live sweep held
          // for CAMERA_MS, tune-camera-sequence) so it isn't kicked twice.
          // Clicking the furled meristem OR its "click to expand" affordance both
          // open the owner note (Pavlos: clicking either is "like clicking the
          // meristem"). The affordance lief has no note of its own, so resolve the
          // OWNER meristem's ref (nodeId is its hierarchyId). Deferred to settle so
          // the note swaps after all movement.
          if (nodeId !== undefined) {
            const openRef = meristemFurled ? ref : nodeRefByHierarchyId(plant, nodeId);
            toggleFurlByNode(nodeId, openRef ? () => handlers.onNodeClick?.(openRef) : undefined);
          }
          return;
        }
        if (isFurlAffordance(block!)) {
          // Furl this node — toggleFurlByNode now owns the whole collapse: it
          // plays the unfurl in reverse (fold up + shrink), then on settle
          // collapses the state AND recenters on the PARENT (what the user is
          // left looking at; root → whole-coral refit). So — unlike the old
          // instant furl — we do NOT recenter synchronously here (that would
          // yank the camera mid-animation). Consumes the click: furling never
          // opens a note.
          if (nodeId !== undefined) toggleFurlByNode(nodeId);
          return;
        }
        // else: an unfurled meristem or a real-lief click → normal below.
      } else {
        // LEGACY visibility-gating click routing (default-off): when disabled,
        // clickIntentFor always returns "normal" and this falls straight
        // through to the pre-existing behaviour below — bit-for-bit unchanged.
        const intent = clickIntentFor(block!, { enabled: styling.unfurl.enabled, furled });
        const bid = ref.branchId;
        if (intent === "furl") {
          // The furl-affordance lief lives ON its owner branch — `bid` IS the
          // branch to collapse. Centre on its PARENT (the branch the user is
          // left looking at); no parent (root) → whole-coral refit. Consumes
          // the click: furling never opens a note.
          toggleFurlInternal(bid);
          const parent = plant.branches.find((b) => b.id === bid)?.parentBranchId;
          if (parent) frameNodeInternal(parent, 1.5);
          else panzoom.refit();
          return;
        }
        if (intent === "expand-only") {
          // Reveal this branch's direct children (one level) and centre on it
          // generously (pad 1.5) so the newly-revealed children are in frame.
          // Consumes the click: expanding never opens a note. beginReveal runs
          // BEFORE toggleFurlInternal so the reveal-alpha map is already
          // populated when setFurlState's synchronous redraw first paints the
          // newly-unhidden children — otherwise that one frame would render
          // them at full opacity ahead of the fade-in (a one-frame pop).
          beginRevealForChildren(bid);
          toggleFurlInternal(bid);
          frameNodeInternal(bid, 1.5);
          return;
        }
        if (intent === "expand-and-open") {
          // A furled meristem: unfurl + frame exactly like "expand-only", but
          // ALSO notify the host — the user clicked the node itself, not an
          // affordance, so the note opens too.
          beginRevealForChildren(bid);
          toggleFurlInternal(bid);
          frameNodeInternal(bid, 1.5);
          handlers.onNodeClick?.(ref);
          return;
        }
      }

      // "normal" / "none": pre-existing behaviour, unchanged. When a host owns
      // the click (the plugin's HUD), let *it* frame the node — opening the
      // HUD shrinks the plant area, and the 120% framing must be computed
      // against that smaller viewport. The host calls `frameNode` after its
      // layout settles. Standalone (no handler) frames immediately.
      if (handlers.onNodeClick) handlers.onNodeClick(ref);
      else frameNodeInternal(ref.branchId);
    }, CLICK_CANCEL_MS);
  };
  const onDblClick = (e: MouseEvent): void => {
    // A modified double-click is two additive clicks, not a fit gesture —
    // additive selection never moves the camera.
    if ((e.metaKey || e.ctrlKey) && handlers.onNodeAdditiveClick) return;
    if (pendingClick !== null) {
      win.clearTimeout(pendingClick);
      pendingClick = null;
    }
    // A double-click on a pip is two pip clicks, not a fit or an open.
    if (pipAtClientPoint(e.clientX, e.clientY)) return;
    const block = blockAtClientPoint(e.clientX, e.clientY, true);
    const ref = block ? nodeRefFor(block) : null;
    if (ref) handlers.onNodeDoubleClick?.(ref);
  };
  // Right-click a node → hand the node to the host (the plugin shows Obsidian's
  // file-menu). Only when a block is hit; over empty canvas the browser/host
  // default is left alone.
  const onContextMenu = (e: MouseEvent): void => {
    // A right-click on a pip is on its folder.
    const block = pipAtClientPoint(e.clientX, e.clientY)?.block ?? blockAtClientPoint(e.clientX, e.clientY);
    const ref = block ? nodeRefFor(block) : null;
    if (!ref) return;
    e.preventDefault();
    handlers.onNodeContextMenu?.(ref, e);
  };
  svg.addEventListener("click", onClick);
  svg.addEventListener("dblclick", onDblClick);
  svg.addEventListener("contextmenu", onContextMenu);

  // The node under a hover pointer (onNodeHover, opt-in): the same hit test as
  // a click, run once per frame for the latest point, reported on change.
  // Independent of the cursor light, which may be off. Not while the camera
  // moves or a button is held, nor when the host does not want it
  // (hoverWanted): the pointer's last point is kept and tested once when the
  // camera comes to rest and after a rebuild, so the report does not go stale.
  let hoverAt: { x: number; y: number } | null = null; // the point the next frame tests
  let hoverFrame = false;
  let hoverReported: string | null = null; // the reported node's hierarchy id
  let pointerAt: { x: number; y: number } | null = null; // the hover pointer's last point in the coral
  let pointerButtons = 0; // the buttons it last held
  // After a test that took c ms (8 or more) the next waits 4 × c, 250 ms at
  // most: a cheap test stays once a frame, a slow one takes a fifth of the
  // time at most.
  const HOVER_SLOW_MS = 8, HOVER_GAP_PER_COST = 4, HOVER_MAX_GAP_MS = 250;
  let hoverNotBefore = 0;
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  const hoverWanted = (): boolean => options.hoverWanted?.() ?? true;
  const reportHover = (ref: NodeRef | null): void => {
    const id = ref ? ref.hierarchyId : null;
    if (id === hoverReported) return;
    hoverReported = id;
    handlers.onNodeHover?.(ref);
  };
  const clearHover = (): void => {
    hoverAt = null; // a frame still asked tests nothing
    reportHover(null);
  };
  const testHoverSoon = (x: number, y: number): void => {
    if (!hoverWanted()) { clearHover(); return; }
    hoverAt = { x, y };
    if (hoverFrame) return;
    hoverFrame = true;
    win.requestAnimationFrame(() => {
      hoverFrame = false;
      const at = hoverAt;
      hoverAt = null;
      // Moving again, or pressed, since it was asked: the next settle asks again.
      if (!at || !cameraAtRest || pointerButtons !== 0) return;
      if (!hoverWanted()) { reportHover(null); return; }
      // A slow test (a very large coral: tens of ms) is spaced out, so pointer
      // motion is not held to its pace; the latest point is tested when due.
      const wait = hoverNotBefore - performance.now();
      if (wait > 0) {
        if (hoverTimer === null) hoverTimer = setTimeout(() => { hoverTimer = null; retestHover(); }, wait);
        return;
      }
      __mountCountersForTest.hoverTests++;
      const t0 = performance.now();
      const block = blockAtClientPoint(at.x, at.y);
      const t1 = performance.now();
      hoverNotBefore = t1 - t0 < HOVER_SLOW_MS ? 0 : t1 + Math.min(HOVER_MAX_GAP_MS, HOVER_GAP_PER_COST * (t1 - t0));
      reportHover(block ? nodeRefFor(block) : null);
    });
  };
  /** The kept point, tested again (at rest; a move in flight tests it when it settles). */
  const retestHover = (): void => {
    if (pointerAt && cameraAtRest && pointerButtons === 0) testHoverSoon(pointerAt.x, pointerAt.y);
  };
  const onHoverMove = (e: PointerEvent): void => {
    if (e.pointerType === "touch") return;
    pointerAt = { x: e.clientX, y: e.clientY };
    pointerButtons = e.buttons;
    if (!hoverWanted()) { clearHover(); return; }
    if (!acceptsLightPointer(e) || !cameraAtRest) return;
    testHoverSoon(e.clientX, e.clientY);
  };
  const onHoverDown = (e: PointerEvent): void => {
    pointerButtons = e.buttons || 1;
    clearHover();
  };
  const onHoverUp = (e: PointerEvent): void => { pointerButtons = e.buttons || 0; };
  const onHoverLeave = (): void => {
    pointerAt = null;
    clearHover();
  };
  if (handlers.onNodeHover) {
    svg.addEventListener("pointermove", onHoverMove);
    svg.addEventListener("pointerleave", onHoverLeave);
    svg.addEventListener("pointerdown", onHoverDown);
    svg.addEventListener("pointerup", onHoverUp);
    svg.addEventListener("pointercancel", onHoverUp);
    hoverAfterSettle = retestHover;
  }

  // Cancel-on-input (Task 9b): genuine user pan/zoom/pointer input steals the
  // camera, so it must snap any in-flight unfurl morph to its final frame. These
  // fire ONLY on real DOM events — the concurrent, programmatic anchor-framing
  // (frameNodeByNodeId → refitAnimated) dispatches no pointer/wheel events, so it
  // never self-cancels the transition it runs alongside.
  // A genuine pan/zoom steal must still HONOUR a note-open the user asked for
  // (deferred to the sweep's settle) — pass runPendingOpen=true so the open
  // survives the cancel. All OTHER cancel sites (superseding toggle / rebuild /
  // teardown) pass no arg → drop the stale open.
  const onUserInputSteal = (): void => cancelActiveTransition(true);
  svg.addEventListener("pointerdown", onUserInputSteal);
  svg.addEventListener("wheel", onUserInputSteal, { passive: true });

  // Cursor light (spec 2026-10-22): hover pointers with no button held.
  // setLightFollows: false — no pointer moves the light (the phone form).
  let lightFollows = true;
  const onLightMove = (e: PointerEvent): void => {
    if (!lightFollows || !lightOverlay || !acceptsLightPointer(e)) return;
    lightOverlay.moveClient(e.clientX, e.clientY); // converted once per frame, not per event
  };
  const onLightLeave = (): void => lightOverlay?.leave();
  const onLightDown = (): void => lightOverlay?.suspend();
  // A press that moved nothing (a click, or a cancelled press): the coral is
  // still at rest, so the held lenses the press put out come back now.
  const onLightUp = (): void => { if (cameraAtRest) settleLight(); };
  const reducedMotionQuery = typeof win.matchMedia === "function" ? win.matchMedia("(prefers-reduced-motion: reduce)") : null;
  // Folder paths for the lens (spec 2026-10-23 §3), rebuilt lazily per plant.
  let pathIndexFor: Plant | null = null;
  let pathIndex: (blockId: string) => string[] = () => [];
  const pathOf = (blockId: string): string[] => {
    if (pathIndexFor !== plant) { pathIndex = folderPathIndex(plant, styling.projection.pathIncludeRoot); pathIndexFor = plant; }
    return pathIndex(blockId);
  };
  if (lightCanvas) {
    lightOverlay = installLightOverlay({
      canvas: lightCanvas, source: skeletonCanvas, overscan: overscanOf, skeleton, styling, pathOf,
      ...(options.lensCaption !== undefined ? { captionOf: (blockId: string) => {
        const block = plant.blocks.find((b) => b.id === blockId) ?? skeleton.filledBlock(blockId);
        const ref = block ? nodeRefFor(block) : null;
        return ref ? options.lensCaption!(ref) : null;
      } } : {}),
      win: doc.defaultView ?? window,
      clientToWorld: (x, y) => panzoom.clientToWorld(x, y),
      ...(options.onLightTimed !== undefined ? { onFrameTimed: options.onLightTimed } : {}),
      // A media lief's lens is its magnified picture with its name (spec 2026-10-29 §3).
      ...(options.pictures !== undefined ? { picOf: skeleton.picOf, pictures: options.pictures } : {}),
      reducedMotion: () => reducedMotionQuery?.matches ?? false,
    });
    svg.addEventListener("pointermove", onLightMove);
    svg.addEventListener("pointerleave", onLightLeave);
    svg.addEventListener("pointerdown", onLightDown);
    svg.addEventListener("pointerup", onLightUp);
    svg.addEventListener("pointercancel", onLightUp);
  }

  // The point of light's place for a node (canvas CSS px, as the view box),
  // what nodeOnScreen tests and nodePlace reports: the label's ray end or the
  // envelope file's anchor (heldTargetOf, with `near`, so a name too small to
  // paint is found), else its own place (nodePlaceOf: a folder's meristem, a
  // file's ray end, a run's place); an item held with a frond fallback, the
  // fallback's place. null when it has none.
  const lightPlaceOf = (hierarchyId: string): { sx: number; sy: number } | null => {
    const node = resolveNode(hierarchyId);
    if (node) {
      const t = skeleton.heldTargetOf(node.id, node.block?.position);
      if (t) return t.kind === "label" ? { sx: t.item.rayEndX, sy: t.item.rayEndY } : { sx: t.ax, sy: t.ay };
      // Nothing of it drawn: its own place, as heldSpecOf gives the point.
      const w = nodePlaceOf(node, hierarchyId)?.world;
      const v = skeleton.view();
      return w ? { sx: w.x * v.scale + v.tx, sy: w.y * v.scale + v.ty } : null;
    }
    const role = HELD_ROLES.find((r) => heldNamed[r]?.hid === hierarchyId && heldSpec[r]?.fallback);
    const f = role ? heldSpec[role]!.fallback! : null;
    return f ? { sx: f.ax, sy: f.ay } : null;
  };

  /** The handle's stillFit in steps: one dry layout of the whole coral (measureStill, nothing painted) per step. */
  function* stillFitSteps(insets: StillInsets, text?: StillText): Steps<StillView | null> {
    // Only the names the still draws take room (a film without names is framed on its wood and files alone).
    const textMask: StillMask | null = text === undefined ? null : {
      hiddenBranchIds: new Set(), hiddenBlockIds: new Set(), runShown: new Map(),
      ...(text.textOf !== undefined ? { textOf: text.textOf } : {}),
      ...(text.stemNames !== undefined ? { stemNames: text.stemNames } : {}),
    };
    // A small coral is not blown up: no closer than where its files' names are STILL_READ_PX (basal), its
    // folders' with no file at all.
    const stillZoomCap = (): number => {
      // (A coral with no file: where a file the size of its smallest-titled folder would read so.)
      let files = 0, folders = 0;
      for (const b of plant.blocks) {
        if (b.kind !== "lief" && b.kind !== "meristem") continue;
        const s = scaleForTextPx({ block: { ...b, kind: "lief" as const }, titleSize: styling.projection.titleSize, basalMag: styling.basalMag, liefShortSideInverse: LIEF_SHORT_SIDE_INV }, STILL_READ_PX);
        if (b.kind === "lief") files = Math.max(files, s); else folders = Math.max(folders, s);
      }
      const cap = files > 0 ? files : folders;
      return cap > 0 && Number.isFinite(cap) ? cap : Infinity;
    };
    const vp = layoutViewport();
    if (!(vp.width > 0) || !(vp.height > 0)) return null;
    const k = STILL_FIT_SLACK_PX;
    const area = { x0: insets.left + k, y0: insets.top + k, x1: vp.width - insets.right - k, y1: vp.height - insets.bottom - k };
    if (!(area.x1 > area.x0) || !(area.y1 > area.y0)) return null;
    const bounds = wholeCoralBounds(skeleton.contentBounds());
    const cap = Math.min(frameMaxZoom(), stillZoomCap());
    yield;
    // A first guess: the whole-coral fit, its folder titles kept inside (as a whole fit solves them). With only some
    // names drawn, the bounds alone: the rounds below only narrow, so a guess with room for titles would keep it.
    const s0 = computeFitTransform(bounds, vp, insets, 0, cap).scale;
    let v: StillView = textMask !== null ? computeFitTransform(bounds, vp, insets, 0, cap) : computeFitTransformWithExtents(bounds,
      skeleton.fitExtents({ scale: s0, width: vp.width, height: vp.height, sizes: (scale, viewport) => cascade.folderSizesAt(scale, viewport) }),
      vp, insets, 0, cap, 0, TITLE_FIT_MARGIN_PX, fitLabelInsetPx(styling.projection.meristemLiftEm, styling.leaf.meristemTextCapPx));
    if (!(Number.isFinite(v.scale) && v.scale > 0 && Number.isFinite(v.tx) && Number.isFinite(v.ty))) return null;
    // Then the picture itself: the whole coral laid out with every name (as drawFinal draws it with names 'all')
    // but not painted (measureStill), the box it would paint measured, and the camera narrowed and moved until
    // that box lies inside the insets. The names are drawn at screen sizes, so a few rounds may be needed. What
    // the first round would build as it went is built first, in steps (warmSteps).
    yield;
    yield* skeleton.warmSteps(v.scale);
    for (let round = 0; round < 16; round++) {
      skeleton.setStillMask(textMask);
      cascade.setView(v.tx, v.ty, v.scale);
      skeleton.measureStill(v.tx, v.ty, v.scale);
      const e = skeleton.drawnExtent();
      if (!e) break;
      const ew = e.maxX - e.minX, eh = e.maxY - e.minY;
      if (e.minX >= area.x0 && e.maxX <= area.x1 && e.minY >= area.y0 && e.maxY <= area.y1) break;
      const f = Math.min(1, (area.x1 - area.x0) / Math.max(ew, 1e-9), (area.y1 - area.y0) / Math.max(eh, 1e-9));
      const scale = f < 1 ? v.scale * f * (round < 4 ? 0.99 : 0.95) : v.scale;
      // The box's centre stays the same point of the coral, put at the area's centre.
      const cx = ((e.minX + e.maxX) / 2 - v.tx) / v.scale, cy = ((e.minY + e.maxY) / 2 - v.ty) / v.scale;
      v = { scale, tx: (area.x0 + area.x1) / 2 - cx * scale, ty: (area.y0 + area.y1) / 2 - cy * scale };
      // One dry layout of the whole coral per step.
      yield;
    }
    return v;
  }

  return {
    update(next: Plant, opts?: { runFiles?: RunFileIndex; paint?: boolean }) {
      // One paint for the whole update: each step below (clear selection,
      // setPlant, furl state, kept selection, bounds) asks the skeleton for a
      // redraw, and on a big tree each costs ~0.6 s — all but the last are
      // painted over before the browser shows a frame.
      skeleton.batchRedraws(() => {
        // Block ids are minted per build: drop the light and its sprites.
        lightOverlay?.reset();
        // A vault-driven rebuild replaces the plant wholesale — snap any in-flight
        // unfurl morph to its final frame first so it can't paint stale ids over it.
        cancelActiveTransition();
        // Spec §4.4.3: a live update keeps the selection. Block ids are minted per
        // build, so carry it by hierarchy id (read against the OLD plant/skeleton)
        // and re-resolve below; nodes that vanished drop out.
        const keptSelection: string[] = [];
        // One pass over the blocks for the whole selection (first match wins).
        const selectedBlocks = new Map<string, Block>();
        if (selectedBlockIds.size > 0) {
          for (const x of plant.blocks) if (selectedBlockIds.has(x.id) && !selectedBlocks.has(x.id)) selectedBlocks.set(x.id, x);
        }
        for (const id of selectedBlockIds) {
          const b = selectedBlocks.get(id) ?? skeleton.filledBlock(id);
          const h = (b as { hierarchyId?: string } | null)?.hierarchyId;
          if (h !== undefined) keptSelection.push(h);
        }
        plant = next;
        // A new run-file index replaces the mount option (read live by framing,
        // node resolution and hit-testing) and the skeleton's copy (filled names).
        const nextRunFiles = opts?.runFiles;
        if (nextRunFiles !== undefined) {
          options = { ...options, runFiles: nextRunFiles };
          skeletonOpts = { ...skeletonOpts, runFiles: nextRunFiles };
        }
        selectedBlockIds = new Set();
        syncSelectionLight();
        skeleton.pinRuns(new Set());
        skeleton.setSelected(null);
        // Rebuild projection config for the new plant before setPlant so the
        // canvas label renderer has the correct config from the first redraw.
        __mountCountersForTest.projectionMaps++;
        currentProjConfigMap = buildProjectionConfigMap(next, styling);
        skeleton.setPlant(next, nextRunFiles !== undefined ? skeletonOpts : undefined, currentProjConfigMap, null, new Set());
        // The badge set by path, against the new plant's block ids.
        if (cachedSeedBadgePaths.size > 0) applySeedBadgesInternal(cachedSeedBadgePaths);
        // Branch ids can change across a rebuild — recompute the furlable set
        // and re-push the (unchanged) `furled` state's derived sets against the
        // NEW plant so the cascade + skeleton draw channel stay in sync with it.
        // Skipped in build-per-state mode: `furled` there is NODE ids (not branch
        // ids) and hidden branches are absent from the plant, so the legacy
        // visibility-gating would mis-key. (Build-per-state hosts drive furl
        // changes through toggleFurl/unfurlAll/furlAll, not update().)
        if (!unfurlActive) {
          furlableIds = furlableBranchIds(plant);
          applyFurl();
        } else {
          rebuildNodeMaps();
        }
        // Re-apply the kept selection through the highlight path (no framing).
        if (keptSelection.length > 0) {
          const ids = new Set<string>();
          for (const h of keptSelection) {
            const node = resolveNode(h);
            if (node) ids.add(node.id);
          }
          selectGroupMany(ids);
        }
        // The held lenses, by their names against the new plant.
        reholdRoles();
        // The projection map (above) and, when applyFurl ran, the cascade maps
        // are already this plant's: nothing since has changed their inputs.
        render({ mapsFresh: !unfurlActive, projectionFresh: true });
        // Guard: refitting against a hidden pane's 0×0 viewport produces a
        // NaN/zero transform (permanently blank plant). Callers should defer
        // updates while hidden; this is the belt-and-braces.
        const rect = svg.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          // Same-plant rebuild (folder changes go through a fresh mount), so keep
          // the camera where the user left it instead of snapping to full view.
          // Label-inclusive bounds (see projectedContentBounds) so min-zoom/clamp
          // and any later full-view fit keep the root/meristem titles in frame.
          // The skeleton collected this plant's labels in setPlant above, with
          // this projection map and styling: its bounds are the same ones.
          panzoom.setPlantBounds(
            cameraBounds(wholeCoralBounds(skeleton.contentBounds())),
            { preserveView: true },
          );
        }
      }, opts?.paint !== false);
      // The reset put the held lenses out: at rest they come back now (a move
      // in flight brings them back when it settles).
      if (cameraAtRest) settleLight();
      // The node under a still pointer, against the new plant (the pointer
      // gone: nothing).
      if (pointerAt) retestHover();
      else clearHover();
    },
    frameNode(branchId: string, pad?: number) {
      frameNodeInternal(branchId, pad);
    },
    isCameraUserOwned() {
      return panzoom.isCameraUserOwned();
    },
    // The site's glass panel opens/closes: mark whether the coral fits into the
    // "coral panel" (window minus the panel) and reframe when that CHANGES, so the
    // coral makes room for the panel on open and reclaims it on close. Opens
    // driven through toggleFurlByNode already set the class before framing (single
    // move), so calling this true again is a no-op; the real work here is the
    // close reframe back to full width.
    setPanelInset(active: boolean) {
      const was = document.body.classList.contains("panel-inset");
      document.body.classList.toggle("panel-inset", active);
      if (was === active) return;
      // Panel OPENING: leave the camera exactly where the reader put it. The
      // old open-reframe surfaced as a surprise whole-coral zoom-out on the
      // FIRST click after manual pan/zoom (no focus node yet → fitAll); growth
      // clicks already frame via toggleFurlByNode before this runs (Pavlos,
      // 18 July: single click never moves the view — double-click fits).
      if (active) return;
      if (currentFocusNodeId !== null && branchIdByNodeId.has(currentFocusNodeId)) {
        frameNodeByNodeId(currentFocusNodeId);
      } else {
        fitAllInternal();
      }
    },
    fullView() {
      // refit() with no focus resets activeBounds → full plant and fits, the
      // same path as the initial mount view.
      endGrowth();
      releaseFrameAllowance();
      panzoom.refit();
    },
    frameOpening(opts) {
      frameOpeningInternal(opts);
    },
    endOpening() {
      endGrowth();
    },
    fitAll(durationMs) {
      // Same label-inclusive bounds expression as the initial mount fit (see
      // the panzoom install above) — animated so it reads as a deliberate
      // camera move rather than a snap. Recomputed against the CURRENT plant/
      // furl state, not the initial one.
      fitAllInternal(durationMs);
    },
    zoomBy(factor, anchorClient, durationMs) { panzoom.zoomBy(factor, anchorClient, durationMs); },
    panBy(dxPx, dyPx, durationMs) { panzoom.panBy(dxPx, dyPx, durationMs); },
    setMotion(m) { panzoom.setMotion(m); },
    selectNode(hierarchyId: string): NodeRef | null {
      const node = resolveNode(hierarchyId);
      if (!node) return null;
      const ref = node.ref;
      selectGroup(node.id);
      holdSelected(hierarchyId);
      // A run file is built by the selection's redraw (its run is now pinned).
      const block = node.block ?? skeleton.filledBlock(node.id) ?? undefined;
      panzoom.ownCamera();
      // Programmatic select (Reveal-in-coral, grown-lief re-focus): zoom-to-fit
      // the node's parent branch so the user SEES where it sits. Deliberately
      // NOT routed through onNodeClick — a reveal shouldn't open the note in the
      // editor or toggle the HUD (that's a user-click concern), and with no HUD
      // resize the framing is computed against the current viewport directly.
      // Hosts wanting selection-state/HUD updates use the returned ref.
      // Frame the same branch as ever — but floored for legibility and centred
      // on the node itself, so a step onto a large branch can't leave the cursor
      // as an unreadable dot.
      frameNodeInternal(ref.branchId, undefined, block);
      return ref;
    },
    highlightNode(hierarchyId: string): NodeRef | null {
      // Highlight-only sibling of selectNode: applies the same selection emphasis
      // (selectGroup → skeleton.setSelected) but NEVER frames — no ownCamera, no
      // refitAnimated. A background reselect (vault change → rebuild) must leave
      // the camera exactly where the user put it (selection never moves the view).
      const node = resolveNode(hierarchyId);
      if (!node) return null; // nothing changes, as ever
      selectGroup(node.id);
      holdSelected(hierarchyId);
      return node.ref;
    },
    highlightNodes(hierarchyIds: readonly string[]): NodeRef[] {
      const blockIds = new Set<string>();
      const refs: NodeRef[] = [];
      for (const h of hierarchyIds) {
        const node = resolveNode(h);
        if (!node) continue;
        blockIds.add(node.id);
        refs.push(node.ref);
      }
      selectGroupMany(blockIds);
      holdSelected(refs[0]?.hierarchyId ?? null);
      return refs;
    },
    setCamera(tx: number, ty: number, scale: number) {
      panzoom.setTransform(tx, ty, scale);
    },
    drawStill(view: StillView, mask: StillMask | null) {
      // The cascade decides as for the whole coral (sizes and shows): what the
      // mask leaves out is the canvas's to leave, so every label shown lies
      // where it does in the whole coral (the rest are placed as ghosts).
      furlBlockHidden = new Set();
      skeleton.setStillMask(mask);
      currentTx = view.tx;
      currentTy = view.ty;
      currentScale = view.scale;
      cascade.setView(view.tx, view.ty, view.scale);
      skeleton.redraw(view.tx, view.ty, view.scale);
    },
    stillFit(insets: StillInsets, text?: StillText) {
      return runSteps(stillFitSteps(insets, text));
    },
    stillFitSteps,
    canvas() {
      return skeletonCanvas;
    },
    drawnExtent() {
      return skeleton.drawnExtent();
    },
    renderSnapshot(snapshot: Plant) {
      // Delegates to the shared internal (see renderSnapshotInternal): the growth
      // film camera fires this then a setCamera → onCommit → skeleton.redraw that
      // gets CAPTURED; stableMeristems stays ON so that captured redraw keeps its
      // meristem labels. The interactive plugin never calls this.
      renderSnapshotInternal(snapshot, true);
    },
    renderTransitionFrame(frame: Plant, opts) {
      renderTransitionFrameInternal(frame, opts);
    },
    setLiefTextReveal(frac: number, scopeBlockIds?: ReadonlySet<string> | null) {
      skeleton.setLiefTextReveal(frac, scopeBlockIds ?? null);
    },
    getBounds() {
      return plant.bounds;
    },
    getPlant() {
      return plant;
    },
    viewport() {
      return { width: svg.clientWidth, height: svg.clientHeight };
    },
    setAgentTints(colorsByPath: Map<string, string[]>) {
      cachedTintColorsByPath = colorsByPath;
      applyAgentTintsInternal(colorsByPath);
    },
    pulseBranch(path: string, ms: number) {
      const b = plant.blocks.find(
        (x) => x.kind === "meristem" && ((x as { hierarchyId?: string }).hierarchyId ?? "") === path,
      );
      if (b) skeleton.pulseBranch(b.branchId, ms);
    },
    setSeedBadges(paths: ReadonlySet<string>) {
      cachedSeedBadgePaths = paths;
      applySeedBadgesInternal(paths);
    },
    setSpectralShift(on: boolean) {
      skeleton.setSpectralShift(on);
    },
    setSelectionLight(on: boolean) {
      if (selectionLight === on) return;
      selectionLight = on;
      syncSelectionLight();
      skeleton.redrawLast();
    },
    lightNode(hierarchyId: string | null, at?: { x: number; y: number }): boolean {
      if (!lightOverlay) return false;
      if (hierarchyId === null) { lightOverlay.leave(); return true; }
      const node = resolveNode(hierarchyId);
      if (!node) return false;
      const p = skeleton.lightPointOf(node.id, at, node.block?.position);
      if (p) {
        // The overlay keeps the cursor in world coordinates (it follows the camera).
        const v = skeleton.view();
        lightOverlay.move((p.sx - v.tx) / v.scale, (p.sy - v.ty) / v.scale);
        return true;
      }
      // A folder with no drawn name: its meristem, on the wood, where the
      // branch light promotes the folder.
      if (node.block?.kind !== "meristem") return false;
      lightOverlay.move(node.block.position.x, node.block.position.y);
      return true;
    },
    holdLens(role: HeldRole, hierarchyId: string | null, opts?: HoldLensOptions): boolean {
      return holdRole(role, hierarchyId, opts);
    },
    frameFileAt(hierarchyId: string, textPx = READING_TEXT_PX): boolean {
      const node = resolveNode(hierarchyId);
      if (!node || node.ref.kind !== "lief") return false;
      let block: Block | undefined = node.block ?? undefined;
      let at = block?.position;
      if (!block) {
        // A file of a run not built yet: its run's place, at its run's size
        // (the run's endpoint files carry it).
        const f = options.runFiles ? locateRunFile(skeleton.runTable(), options.runFiles, hierarchyId) : null;
        if (!f) return false;
        at = runFilePlace(f.entry, f.fileIndex);
        block = plant.blocks.find((b) => b.id === f.entry.endpointIds[0]);
      }
      if (!block || block.kind !== "lief" || !at) return false;
      const scale = scaleForTextPx({
        block,
        titleSize: styling.projection.titleSize,
        basalMag: styling.basalMag,
        liefShortSideInverse: LIEF_SHORT_SIDE_INV,
      }, textPx);
      if (!(scale > 0)) return false;
      // Capped as a double-click on the file's branch is (branchFrameMaxZoom).
      const cap = branchFrameMaxZoom(block.branchId);
      holdFrameAllowance(cap);
      panzoom.frameAt(at, scale, CAMERA_MS, cap);
      return true;
    },
    nodeOnScreen(hierarchyId: string): boolean | null {
      const p = lightPlaceOf(hierarchyId);
      if (!p) return null;
      const box = skeleton.viewBox();
      return p.sx >= box.x0 && p.sx <= box.x1 && p.sy >= box.y0 && p.sy <= box.y1;
    },
    nodePlace(hierarchyId: string): { sx: number; sy: number } | null {
      const p = lightPlaceOf(hierarchyId);
      if (!p) return null;
      // Canvas CSS px to the container's: less the overscan margin.
      const box = skeleton.viewBox();
      return { sx: p.sx - box.x0, sy: p.sy - box.y0 };
    },
    setReportOnlyClick(pred: ((node: NodeRef) => boolean) | null): void {
      reportOnlyClick = pred;
    },
    setTapReach(reach: TapReach | null): void {
      tapReach = reach;
      panzoom.setTouchSlop(reach?.slopPx ?? null);
    },
    setLightFollows(on: boolean): void {
      lightFollows = on;
      if (!on) lightOverlay?.leave();
    },
    foldersOnScreen(): string[] {
      const blockById = blockByIdOf(plant);
      const out: string[] = [];
      for (const id of skeleton.labelsInView()) {
        const b = blockById.get(id);
        const hid = b?.kind === "meristem" ? (b as { hierarchyId?: string }).hierarchyId : undefined;
        if (hid !== undefined) out.push(hid);
      }
      return out;
    },
    debugLitBlockIds() {
      // Read-only seam: return a copy so a caller holding the reference can't
      // observe later mutations of the live litBlockIds set.
      return new Set(litBlockIds);
    },
    setNodeMetadata(_summaryByName: Map<string, string>) {
      // not drawn in leaf mode; kept for Agent Integration
    },
    setSizingKnobs(knobs) {
      // `styling` is the single mutable config object every layer reads live —
      // the cascade via its stylingConfig() getter, the skeleton via its
      // captured reference — so mutating it here re-parameterises the next
      // decisions pass without any rebuild.
      styling.optimalSize = knobs.optimalSize;
      styling.liefOptimalSize = knobs.liefOptimalSize;
      styling.attentionPropagationDecay = knobs.attentionPropagationDecay;
      styling.subtreeBoost = knobs.subtreeBoost;
      // Only when the host couples it (the plugin's lief slider); left alone for
      // callers that don't send it, so the cap stays at its shipped value.
      if (knobs.liefMaxLift !== undefined) styling.liefMaxLift = knobs.liefMaxLift;
      // In place, as above: every layer holds these same objects.
      const { leaf, liefRuns } = styling;
      if (knobs.folderCapPx !== undefined) leaf.meristemTextCapPx = knobs.folderCapPx;
      if (knobs.folderCapMinPx !== undefined) leaf.meristemTextCapMinPx = knobs.folderCapMinPx;
      if (knobs.folderDepthFalloff !== undefined) leaf.meristemDepthFalloff = knobs.folderDepthFalloff;
      if (knobs.folderSizeWeight !== undefined) leaf.meristemSizeWeight = knobs.folderSizeWeight;
      if (knobs.liefCapPx !== undefined) leaf.textCapPx = knobs.liefCapPx;
      if (knobs.liefFitScale !== undefined) liefRuns.fitScale = knobs.liefFitScale;
      cascade.sizingChanged();
      skeleton.redrawLast();
    },
    setDevKnobs(k) {
      let structural = false;
      // Cascade (decision) knobs — mutating + redrawing is enough. Tracked so a
      // camera-only call (below) can skip the redraw: camera knobs change
      // nothing until the next fit.
      let needsRedraw = false;
      if (k.optimalSize !== undefined) { styling.optimalSize = k.optimalSize; needsRedraw = true; }
      if (k.liefOptimalSize !== undefined) { styling.liefOptimalSize = k.liefOptimalSize; needsRedraw = true; }
      if (k.subtreeBoost !== undefined) { styling.subtreeBoost = k.subtreeBoost; needsRedraw = true; }
      if (k.subtreeBoostShape !== undefined) { styling.subtreeBoostShape = k.subtreeBoostShape; needsRedraw = true; }
      if (k.basalMag !== undefined) { styling.basalMag = k.basalMag; needsRedraw = true; }
      if (k.attentionPropagationDecay !== undefined) { styling.attentionPropagationDecay = k.attentionPropagationDecay; needsRedraw = true; }
      if (k.liefMaxLift !== undefined) { styling.liefMaxLift = k.liefMaxLift; needsRedraw = true; }
      // Structural knobs change label geometry (world font / ray distance), so the
      // projection map + label params must be rebuilt before redraw.
      if (k.titleSize !== undefined) { styling.projection.titleSize = k.titleSize; structural = true; }
      if (k.meristemDistance !== undefined) { styling.projection.meristemDistance = k.meristemDistance; structural = true; }
      if (k.rootMeristemDistance !== undefined) { styling.projection.rootMeristemDistance = k.rootMeristemDistance; structural = true; }
      if (k.meristemLiftEm !== undefined) { styling.projection.meristemLiftEm = k.meristemLiftEm; needsRedraw = true; }
      // Text presence. Weight is structural: the block measurer + hitTest go
      // through labelFont(styling.labelWeight), so label layout must rebuild.
      if (k.labelWeight !== undefined) { styling.labelWeight = String(k.labelWeight); structural = true; }
      if (k.dotGlyphRadiusEm !== undefined) { styling.dotGlyphRadiusEm = k.dotGlyphRadiusEm; needsRedraw = true; }
      if (k.labelStrokePx !== undefined) { styling.labelStrokePx = k.labelStrokePx; needsRedraw = true; }
      if (k.lightOpacity !== undefined) { styling.projection.lightOpacity = k.lightOpacity; needsRedraw = true; }
      if (structural) {
        currentProjConfigMap = buildProjectionConfigMap(plant, styling);
        skeleton.setPlant(plant, undefined, currentProjConfigMap, null, new Set());
        if (cachedTintColorsByPath.size > 0) applyAgentTintsInternal(cachedTintColorsByPath);
        if (cachedSeedBadgePaths.size > 0) applySeedBadgesInternal(cachedSeedBadgePaths);
        reholdRoles();
      }
      // Camera framing — these don't repaint; they take effect on the NEXT fit
      // (click a meristem to see it). frameNodeInternal/frameNodeByNodeId read
      // styling.camera.* as their default parameter at call time, so mutating it
      // is enough — no redraw here. Only fitPadding needs pushing into panzoom,
      // which captured it at install.
      if (k.branchFramePad !== undefined) styling.camera.branchFramePad = k.branchFramePad;
      if (k.branchFitPad !== undefined) styling.camera.branchFitPad = k.branchFitPad;
      if (k.fitPadding !== undefined) {
        styling.camera.fitPadding = k.fitPadding;
        panzoom.setFitPadding(k.fitPadding);
      }
      // zoomOutMax is the one camera knob that bites AT ONCE (setZoomOutMax
      // re-clamps), so dragging the slider shows the new pull-back range on the
      // coral in front of you rather than at the next fit.
      if (k.zoomOutMax !== undefined) {
        styling.camera.zoomOutMax = k.zoomOutMax;
        panzoom.setZoomOutMax(k.zoomOutMax);
      }
      if (k.pinchZoomGain !== undefined) {
        styling.camera.pinchZoomGain = k.pinchZoomGain;
        panzoom.setPinchZoomGain(k.pinchZoomGain);
      }
      if (needsRedraw || structural) skeleton.redrawLast();
    },
    getDevKnobs() {
      return {
        titleSize: styling.projection.titleSize,
        basalMag: styling.basalMag,
        optimalSize: styling.optimalSize,
        liefOptimalSize: styling.liefOptimalSize,
        subtreeBoost: styling.subtreeBoost,
        subtreeBoostShape: styling.subtreeBoostShape,
        attentionPropagationDecay: styling.attentionPropagationDecay,
        liefMaxLift: styling.liefMaxLift,
        meristemDistance: styling.projection.meristemDistance,
        meristemLiftEm: styling.projection.meristemLiftEm,
        labelWeight: Number(styling.labelWeight) || 400,
        dotGlyphRadiusEm: styling.dotGlyphRadiusEm,
        labelStrokePx: styling.labelStrokePx,
        lightOpacity: styling.projection.lightOpacity,
        rootMeristemDistance: styling.projection.rootMeristemDistance,
        fitPadding: styling.camera.fitPadding,
        branchFramePad: styling.camera.branchFramePad,
        branchFitPad: styling.camera.branchFitPad,
        zoomOutMax: styling.camera.zoomOutMax,
        pinchZoomGain: styling.camera.pinchZoomGain,
      };
    },
    setEngineKnobs(k) {
      if (!engineConfig) return; // no live engine (frozen bundle) → nothing to rebuild
      if (k.branchBuffer !== undefined) engineConfig.clearance.branchBuffer = k.branchBuffer;
      if (k.childScale !== undefined) engineConfig.sizing.childScale = k.childScale;
      if (k.firstBranchAngle !== undefined) engineConfig.angles.firstBranchAngle = k.firstBranchAngle;
      if (k.angleDecay !== undefined) engineConfig.angles.angleDecay = k.angleDecay;
      if (k.minBranchAngle !== undefined) engineConfig.angles.minBranchAngle = k.minBranchAngle;
      if (k.childAxisGrowthBlockFactor !== undefined) engineConfig.clearance.childAxisGrowthBlockFactor = k.childAxisGrowthBlockFactor;
      if (k.meristemInFactor !== undefined) engineConfig.clearance.meristemInFactor = k.meristemInFactor;
      if (k.meristemOutFactor !== undefined) engineConfig.clearance.meristemOutFactor = k.meristemOutFactor;
      scheduleEngineRebuild();
    },
    getEngineKnobs() {
      return {
        branchBuffer: engineConfig?.clearance.branchBuffer ?? 1,
        childScale: engineConfig?.sizing.childScale ?? 0.618,
        firstBranchAngle: engineConfig?.angles.firstBranchAngle ?? 60,
        angleDecay: engineConfig?.angles.angleDecay ?? 0.95,
        minBranchAngle: engineConfig?.angles.minBranchAngle ?? 0,
        childAxisGrowthBlockFactor: engineConfig?.clearance.childAxisGrowthBlockFactor ?? 2,
        meristemInFactor: engineConfig?.clearance.meristemInFactor ?? 1,
        meristemOutFactor: engineConfig?.clearance.meristemOutFactor ?? 1,
      };
    },
    toggleFurl(branchId: string) {
      if (unfurlActive) {
        const nodeId = nodeIdByBranchId.get(branchId);
        if (nodeId !== undefined) toggleFurlByNode(nodeId);
      } else {
        toggleFurlInternal(branchId);
      }
    },
    unfurlAll() {
      if (!styling.unfurl.enabled) return;
      // A bulk furl-state change supersedes any in-flight single-node morph.
      cancelActiveTransition();
      if (unfurlActive) {
        furled = new Set();
        rebuildForFurl();
        fitAllInternal();
      } else {
        furled = new Set();
        applyFurl();
      }
    },
    furlAll() {
      if (!styling.unfurl.enabled) return;
      cancelActiveTransition();
      if (unfurlActive) {
        furled = seedFurledNodeIds(fullHierarchy!, styling.unfurl.initialDepth);
        rebuildForFurl();
        fitAllInternal();
      } else {
        furled = seedFurledByDepth(plant, styling.unfurl.initialDepth);
        applyFurl();
      }
    },
    isFurled(branchId: string) {
      if (unfurlActive) {
        const nodeId = nodeIdByBranchId.get(branchId);
        return nodeId !== undefined && furled.has(nodeId);
      }
      return furled.has(branchId);
    },
    isFurlable(branchId: string) {
      if (unfurlActive) {
        const nodeId = nodeIdByBranchId.get(branchId);
        return nodeId !== undefined && furlableNodes.has(nodeId);
      }
      return furlableIds.has(branchId);
    },
    getUnfurlState() {
      // furlable nodes that are NOT currently furled = the revealed set.
      // furlableNodes is the empty set when unfurl is inactive, so this is
      // naturally `[]` there — no separate guard needed.
      const open: string[] = [];
      for (const nodeId of furlableNodes) if (!furled.has(nodeId)) open.push(nodeId);
      return open;
    },
    restoreUnfurlState(openIds: string[]) {
      if (!unfurlActive) return;
      // A bulk furl-state change supersedes any in-flight single-node morph
      // (mirrors unfurlAll/furlAll).
      cancelActiveTransition();
      const openSet = new Set(openIds);
      furled = new Set([...furlableNodes].filter((id) => !openSet.has(id)));
      rebuildForFurl();
      renderSnapshotInternal(plant, false);
      handlers.onUnfurlChange?.();
    },
    revealNode(hierarchyId: string) {
      if (!unfurlActive) {
        const ref = nodeRefByHierarchyId(plant, hierarchyId, options.runFiles, skeleton.runTable());
        if (ref) frameNodeInternal(ref.branchId);
        return;
      }
      cancelActiveTransition();
      // Unfurl every furlable ancestor of the target (a no-op delete for ids
      // that were never in `furled`), then rebuild + settle to that state.
      const chain = nodeAncestorChain(hierarchyId);
      for (const nid of chain) furled.delete(nid);
      rebuildForFurl();
      renderSnapshotInternal(plant, false);
      handlers.onUnfurlChange?.();
      // Frame the target: when hierarchyId IS itself a furlable (meristem)
      // node, frame its own branch via the stable node-id map; otherwise
      // (a lief leaf) resolve its owning branch directly.
      if (branchIdByNodeId.has(hierarchyId)) {
        frameNodeByNodeId(hierarchyId);
      } else {
        const ref = nodeRefByHierarchyId(plant, hierarchyId, options.runFiles, skeleton.runTable());
        if (ref) frameNodeInternal(ref.branchId);
      }
    },
    refreshPictures(dimsChanged: boolean) {
      if (motion.isActive()) {
        // Held until rest (onRestEntered repaints): never painted mid-motion.
        pendingPictures = true;
        pendingPictureDims ||= dimsChanged;
        return;
      }
      if (dimsChanged) cascade.picturesChanged(); // pictures refit by their shapes
      skeleton.picturesChanged(dimsChanged);
      lightOverlay?.refresh(); // the lens stays up: its sprite rebuilds on the new picture
    },
    destroy() {
      cancelUnderlayCapture();
      underlay.destroy();
      settleGhost.destroy();
      foundMark.destroy();
      atmosphere.destroy();
      svg.removeEventListener("pointermove", onLightMove);
      svg.removeEventListener("pointerleave", onLightLeave);
      svg.removeEventListener("pointerdown", onLightDown);
      svg.removeEventListener("pointerup", onLightUp);
      svg.removeEventListener("pointercancel", onLightUp);
      svg.removeEventListener("pointermove", onHoverMove);
      svg.removeEventListener("pointerleave", onHoverLeave);
      svg.removeEventListener("pointerdown", onHoverDown);
      svg.removeEventListener("pointerup", onHoverUp);
      svg.removeEventListener("pointercancel", onHoverUp);
      hoverAfterSettle = () => {};
      pointerAt = null;
      if (hoverTimer !== null) { clearTimeout(hoverTimer); hoverTimer = null; }
      clearHover();
      lightOverlay?.destroy();
      lightOverlay = null;
      // Stop any in-flight morph so its rAF loop can't fire after teardown.
      cancelActiveTransition();
      svg.removeEventListener("click", onClick);
      svg.removeEventListener("dblclick", onDblClick);
      svg.removeEventListener("contextmenu", onContextMenu);
      svg.removeEventListener("pointerdown", onUserInputSteal);
      svg.removeEventListener("wheel", onUserInputSteal);
      if (pendingClick !== null) win.clearTimeout(pendingClick);
      panzoom.destroy();
      skeleton.destroy();
      cascade.destroy();
      while (container.firstChild) container.removeChild(container.firstChild);
    },
  };
}

/** Test-only: counts map builds during mounts (read by tests, never by app code). */
export const __mountCountersForTest = { refreshMaps: 0, projectionMaps: 0, hoverTests: 0 };

/** A lief's place in its branch's per-side fan. `position` is the per-side
 *  fraction 0 (base) … 1 (tip) that drives the lief-distance curve. */
export interface FanInfo {
  idx: number;
  count: number;
  side: "left" | "right";
  position: number;
}

/** A lief run's share of its branch's fans: the per-side index of the run's
 *  first interior lief and the branch's per-side totals. */
export interface RunFan {
  leftCount: number;
  rightCount: number;
  leftStart: number;
  rightStart: number;
}

/** Interior liefs of a run on each side (fillRun's side rule). */
function runSideSplit(run: SpacerBlock): { left: number; right: number } {
  const n = run.runCount ?? 0;
  if (!run.runAlternate) return { left: n, right: 0 };
  const firstCount = Math.ceil(n / 2);
  return run.runFirstSide === "right"
    ? { left: n - firstCount, right: firstCount }
    : { left: firstCount, right: n - firstCount };
}

/**
 * Per-side fan placement of every lief, counting a lief run's interior files
 * (a count-only plant has no interior blocks) so count-only and full plants
 * agree. `runFan` lets any filled interior lief's FanInfo be computed in O(1)
 * via `fanInfoForFilled`.
 */
export function liefFanInfo(plant: Plant): { fan: Map<string, FanInfo>; runFan: Map<string, RunFan> } {
  // Kept per plant (a plant is never changed in place): a mount asks twice,
  // for the real liefs' configs and for the filled files'.
  let info = fanInfoMemo.get(plant);
  if (!info) fanInfoMemo.set(plant, (info = buildLiefFanInfo(plant)));
  return info;
}
const fanInfoMemo = new WeakMap<Plant, { fan: Map<string, FanInfo>; runFan: Map<string, RunFan> }>();

function buildLiefFanInfo(plant: Plant): { fan: Map<string, FanInfo>; runFan: Map<string, RunFan> } {
  const blockById = blockByIdOf(plant);
  const fan = new Map<string, FanInfo>();
  const runFan = new Map<string, RunFan>();
  for (const br of plant.branches) {
    let li = 0;
    let ri = 0;
    const liefs: FanInfo[] = [];
    const runs: RunFan[] = [];
    for (const blockId of br.blockIds) {
      const block = blockById.get(blockId);
      if (!block) continue;
      if (block.kind === "lief") {
        const side = block.side === "left" ? "left" : "right";
        const info: FanInfo = { idx: side === "left" ? li++ : ri++, count: 0, side, position: 0 };
        fan.set(blockId, info);
        liefs.push(info);
      } else if (block.kind === "spacer" && block.role === "liefRun") {
        const rf: RunFan = { leftCount: 0, rightCount: 0, leftStart: li, rightStart: ri };
        const split = runSideSplit(block);
        li += split.left;
        ri += split.right;
        runFan.set(blockId, rf);
        runs.push(rf);
      }
    }
    for (const info of liefs) {
      info.count = info.side === "left" ? li : ri;
      info.position = info.idx / Math.max(info.count - 1, 1);
    }
    for (const rf of runs) {
      rf.leftCount = li;
      rf.rightCount = ri;
    }
  }
  return { fan, runFan };
}

/** FanInfo of a run's interior lief `ordinal` (fillRun: side = !runAlternate ?
 *  "left" : k even ? runFirstSide : other), without materialising the run. */
export function fanInfoForFilled(run: SpacerBlock, rf: RunFan, ordinal: number): FanInfo {
  let side: "left" | "right";
  let before: number;
  if (!run.runAlternate) {
    side = "left";
    before = ordinal;
  } else {
    const first = run.runFirstSide === "right" ? "right" : "left";
    side = ordinal % 2 === 0 ? first : first === "left" ? "right" : "left";
    before = Math.floor(ordinal / 2);
  }
  const count = side === "left" ? rf.leftCount : rf.rightCount;
  const idx = (side === "left" ? rf.leftStart : rf.rightStart) + before;
  return { idx, count, side, position: idx / Math.max(count - 1, 1) };
}

/** What `projectionConfigForLief` needs, computed once per plant. */
export interface ProjectionLiefCtx {
  styling: StylingConfig;
  branchPathMaps: ReturnType<typeof buildBranchPathMaps>;
  rootMeristemBlockId: string | undefined;
  /** Each branch's resolved config, kept as asked for: the path and its
   *  overrides are the branch's, the same for every block on it. */
  cfgByBranch?: Map<string, ProjectionConfig>;
}

export function makeProjectionLiefCtx(plant: Plant, styling: StylingConfig): ProjectionLiefCtx {
  // Root meristem carve-out: its projection ray uses rootMeristemDistance so
  // the root title lifts clear of the plant. Mirrors public.ts/main.ts.
  const rootBranch = plant.branches[0];
  const rootMeristem = rootBranch
    ? plant.blocks.find((b) => b.kind === "meristem" && b.branchId === rootBranch.id)
    : undefined;
  return {
    styling,
    branchPathMaps: buildBranchPathMaps(plant),
    rootMeristemBlockId: rootMeristem?.id,
    cfgByBranch: new Map(),
  };
}

/** One lief's or meristem's resolved ProjectionConfig: branch-path overrides,
 *  the lief's fan offset and distance ramp (from `fan`), the root-meristem
 *  distance carve-out. Shared by
 *  `buildProjectionConfigMap` (real blocks) and `projectionConfigForFilledFn`
 *  (a lief run's filled files), so both resolve identically. */
export function projectionConfigForLief(
  b: Pick<Block, "id" | "branchId" | "kind">,
  fan: FanInfo | undefined,
  ctx: ProjectionLiefCtx,
): ProjectionConfig {
  let cfg = ctx.cfgByBranch?.get(b.branchId);
  if (!cfg) {
    const path = branchPathForWithMaps(b as Block, ctx.branchPathMaps);
    cfg = resolveProjectionConfig(path, ctx.styling.projection, ctx.styling.overrides);
    ctx.cfgByBranch?.set(b.branchId, cfg);
  }

  let liefRelativeAngle = cfg.liefRelativeAngle;
  if (b.kind === "lief") {
    if (fan) {
      liefRelativeAngle += fanOffsetForLief(fan.idx, fan.count, cfg.liefFanRange, fan.side);
    }
  }

  // Lief-distance ramp: base liefs reach wider than tip liefs (wing shape).
  let liefDistance = cfg.liefDistance;
  if (b.kind === "lief") {
    const amp = cfg.liefDistanceCurveAmp;
    if (amp > 0) {
      const t = fan?.position ?? 0;
      liefDistance = cfg.liefDistance * (1 + amp * (1 - t));
    }
  }

  const meristemDistance =
    b.kind === "meristem" && b.id === ctx.rootMeristemBlockId
      ? cfg.rootMeristemDistance
      : cfg.meristemDistance;

  return { ...cfg, liefDistance, liefRelativeAngle, meristemDistance, _depth: 0 };
}

/**
 * Per-block resolved ProjectionConfig — same logic as public.ts/main.ts:
 * branch-path overrides, per-lief fan offsets, the lief-distance wing-shape
 * ramp, and the root-meristem distance carve-out. Rebuilt per render because
 * the live plant (and its block ids) changes between updates.
 */
export function buildProjectionConfigMap(
  plant: Plant,
  styling: StylingConfig,
): Map<string, ProjectionConfig> {
  return runSteps(buildProjectionConfigMapSteps(plant, styling));
}

/** buildProjectionConfigMap in steps (a growth film's opening). */
export function* buildProjectionConfigMapSteps(
  plant: Plant,
  styling: StylingConfig,
): Steps<Map<string, ProjectionConfig>> {
  const ctx = makeProjectionLiefCtx(plant, styling);
  yield;
  blockByIdOf(plant); // (kept per plant: the fan info's lookups)
  yield;
  const { fan } = liefFanInfo(plant);
  yield;

  const map = new Map<string, ProjectionConfig>();
  let n = 0;
  for (const b of plant.blocks) {
    if (++n % STEP_ITEMS === 0) yield;
    if (b.kind !== "lief" && b.kind !== "meristem") continue;
    map.set(b.id, projectionConfigForLief(b, b.kind === "lief" ? fan.get(b.id) : undefined, ctx));
  }
  return map;
}

/** The projection config of a lief run's filled file `ordinal`, resolved like a
 *  real lief (Task 2's run fan through `projectionConfigForLief`). Built once
 *  per plant; the lief-runs side-car calls it per filled file. */
export function projectionConfigForFilledFn(
  plant: Plant,
  styling: StylingConfig,
): (run: SpacerBlock, ordinal: number) => ProjectionConfig {
  const ctx = makeProjectionLiefCtx(plant, styling);
  const { runFan } = liefFanInfo(plant);
  return (run, ordinal) => {
    const rf = runFan.get(run.id);
    const fan = rf ? fanInfoForFilled(run, rf, ordinal) : undefined;
    return projectionConfigForLief({ id: run.id, branchId: run.branchId, kind: "lief" }, fan, ctx);
  };
}

/**
 * Pure projection-map override for the unfurl fold-out: returns a NEW map in
 * which every id present in both `liefAngleById` and `map` has its
 * `liefRelativeAngle` replaced by the given radians (each ProjectionConfig is
 * cloned, so neither the input map nor its configs are mutated). Ids not in
 * `map` are ignored; entries absent from `liefAngleById` pass through unchanged.
 * `collectRayParams` reads this overridden angle to compute the ray azimuth, so
 * overriding it sweeps that lief's ray (the fold-out animation).
 */
export function applyLiefAngleOverrides(
  map: Map<string, ProjectionConfig>,
  liefAngleById: Map<string, number> | undefined,
): Map<string, ProjectionConfig> {
  if (!liefAngleById || liefAngleById.size === 0) return map;
  const out = new Map(map);
  for (const [id, angle] of liefAngleById) {
    const cfg = out.get(id);
    if (cfg) out.set(id, { ...cfg, liefRelativeAngle: angle });
  }
  return out;
}

/** The set of label (lief + meristem) block ids belonging to the unfurling
 *  node N's SUBTREE in `frame`: N's own branch (the branch whose tip-meristem
 *  `hierarchyId === nodeId`) plus every descendant branch (walked via
 *  `parentBranchId`). The scope the lief-text-reveal is restricted to, so a
 *  sweep only hides N's subtree titles/liefs — not the whole coral (Fix 2).
 *  Returns an empty set when no branch matches `nodeId` (a no-op scope: nothing
 *  dims). Pure — exported for unit testing. */
/** Label-inclusive framing bounds for a branch's subtree: the AABB of the branch
 *  + all descendant branches' lief/meristem nodes AND their projected label-ray
 *  endpoints. Framing on raw `branch.bounds` excludes the meristem/root label
 *  rays (which reach out by `meristemDistance` / `rootMeristemDistance`), so the
 *  camera over-zooms and clips the titles. Falls back to the branch's raw bounds
 *  (then the whole plant) when the subtree yields no labels. Exported so the
 *  camera-framing tests compute the same target the mount does. */
export function frameBoundsForBranch(
  plant: Plant,
  styling: StylingConfig,
  projConfigByBlockId: Map<string, ProjectionConfig> | undefined,
  branchId: string,
  runFiles?: RunFileIndex,
): Bounds {
  const branchIds = new Set<string>([branchId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const br of plant.branches) {
      if (!branchIds.has(br.id) && br.parentBranchId !== null && branchIds.has(br.parentBranchId)) {
        branchIds.add(br.id);
        grew = true;
      }
    }
  }
  const blockIds = new Set<string>();
  for (const b of plant.blocks) {
    if ((b.kind === "lief" || b.kind === "meristem") && branchIds.has(b.branchId)) blockIds.add(b.id);
  }
  return (
    projectedSubtreeBounds(plant, styling, projConfigByBlockId, blockIds, runFiles) ??
    plant.branches.find((b) => b.id === branchId)?.bounds ??
    plant.bounds
  );
}

/** Label-inclusive bounds of a folder's OWN frond: its files at the end of its
 *  branch (the liefs on its own branch, with their runs) and its frond
 *  pseudo-branches (frondNodeId: its files regrouped), not its sub-folders'
 *  sub-trees nor its own name. null when the folder has no files of its own
 *  (or none in this plant). `branchId`: the folder's branch. */
export function frondBoundsForFolder(
  plant: Plant,
  styling: StylingConfig,
  projConfigByBlockId: Map<string, ProjectionConfig> | undefined,
  branchId: string,
  runFiles?: RunFileIndex,
): Bounds | null {
  const owner = new Map<string, string>(); // branch id → its meristem's hierarchy id
  for (const b of plant.blocks) if (b.kind === "meristem") owner.set(b.branchId, (b as { hierarchyId?: string }).hierarchyId ?? "");
  const folder = owner.get(branchId);
  if (folder === undefined) return null;
  const blockIds = new Set<string>();
  for (const b of plant.blocks) {
    if (b.kind !== "lief" && b.kind !== "meristem") continue;
    const hid = owner.get(b.branchId) ?? "";
    const own = b.branchId === branchId ? b.kind === "lief" : isFrondNodeId(hid) && realFolderId(hid) === folder;
    if (own) blockIds.add(b.id);
  }
  return blockIds.size === 0 ? null : projectedSubtreeBounds(plant, styling, projConfigByBlockId, blockIds, runFiles);
}

/** The camera scale at which every one of a branch's OWN files is drawn at
 *  `px` (basal size, as frameFileAt lands a pick): the files on its branch and
 *  those its frond regrouped (frondBoundsForFolder's own files), set by the
 *  SMALLEST of them so all of them read. 0 when it has no files of its own
 *  (no limit). The sibling floor of a branch frame yields to it. */
export function branchFilesReadScale(plant: Plant, styling: StylingConfig, branchId: string, px = READING_TEXT_PX): number {
  const owner = new Map<string, string>(); // branch id -> its meristem's hierarchy id
  for (const b of plant.blocks) if (b.kind === "meristem") owner.set(b.branchId, (b as { hierarchyId?: string }).hierarchyId ?? "");
  const folder = owner.get(branchId);
  let scale = 0;
  for (const b of plant.blocks) {
    if (b.kind !== "lief") continue;
    const hid = owner.get(b.branchId) ?? "";
    const own = b.branchId === branchId || (folder !== undefined && isFrondNodeId(hid) && realFolderId(hid) === folder);
    if (!own) continue;
    scale = Math.max(scale, scaleForTextPx({
      block: b, titleSize: styling.projection.titleSize, basalMag: styling.basalMag, liefShortSideInverse: LIEF_SHORT_SIDE_INV,
    }, px));
  }
  return Number.isFinite(scale) ? scale : 0;
}

/** The largest title bases among some blocks: folders', and files' (× the
 *  lief label-size inverse) — what a frame ceiling is computed from. */
type TitleMax = { meristem: number; lief: number };
function foldTitle(t: TitleMax, b: Block): void {
  if (b.kind === "meristem") t.meristem = Math.max(t.meristem, labelSizeBasis(b));
  else if (b.kind === "lief") t.lief = Math.max(t.lief, labelSizeBasis(b) * LIEF_SHORT_SIDE_INV);
}
/** Each branch's SUBTREE title maxima (the branch and every descendant
 *  branch, as frameBoundsForBranch gathers them): one pass, folded up the
 *  parent links. Exported for tests. */
export function subtreeTitleMax(plant: Plant): Map<string, TitleMax> {
  const out = new Map<string, TitleMax>();
  for (const br of plant.branches) out.set(br.id, { meristem: 0, lief: 0 });
  for (const b of plant.blocks) {
    const t = out.get(b.branchId);
    if (t) foldTitle(t, b);
  }
  const children = new Map<string, string[]>();
  for (const br of plant.branches) {
    if (br.parentBranchId === null || !out.has(br.parentBranchId)) continue;
    const list = children.get(br.parentBranchId);
    if (list) list.push(br.id); else children.set(br.parentBranchId, [br.id]);
  }
  // Post-order without recursion (deep corals): a branch folds its children
  // in after they have folded theirs.
  // `entered` makes it cycle-safe: a branch is opened once, so a corrupt
  // parentBranchId cycle ends (its members fold what they reached).
  const done = new Set<string>();
  const entered = new Set<string>();
  for (const root of plant.branches) {
    if (entered.has(root.id)) continue;
    const stack: Array<{ id: string; open: boolean }> = [{ id: root.id, open: false }];
    while (stack.length > 0) {
      const top = stack.pop()!;
      if (done.has(top.id)) continue;
      const kids = children.get(top.id) ?? [];
      if (!top.open) {
        if (entered.has(top.id)) continue;
        entered.add(top.id);
        stack.push({ id: top.id, open: true });
        for (const k of kids) if (!entered.has(k)) stack.push({ id: k, open: false });
        continue;
      }
      const t = out.get(top.id)!;
      for (const k of kids) {
        if (!done.has(k)) continue; // a cycle's back edge
        const c = out.get(k)!;
        t.meristem = Math.max(t.meristem, c.meristem);
        t.lief = Math.max(t.lief, c.lief);
      }
      done.add(top.id);
    }
  }
  return out;
}

/** Fraction of a branch's PARENT extent below which the camera won't zoom in —
 *  so a tiny deep stub shows its siblings rather than filling the viewport.
 *  0.4 → 0.25 (V 0.1 #7: branch fits were too wide). */
export const SIBLING_MIN_FRACTION = 0.25;

/** The framing bounds the camera actually uses for a branch: its label-inclusive
 *  bounds (frameBoundsForBranch), floored to `SIBLING_MIN_FRACTION` of its
 *  parent's extent (centred on the branch) so deep, tiny branches show their
 *  SIBLINGS instead of over-zooming. The root (no parent) is returned as-is.
 *  Exported so the camera-framing tests target what the mount frames. */
export function framedBoundsForBranch(
  plant: Plant,
  styling: StylingConfig,
  projConfigByBlockId: Map<string, ProjectionConfig> | undefined,
  branchId: string,
  runFiles?: RunFileIndex,
): Bounds {
  const target = frameBoundsForBranch(plant, styling, projConfigByBlockId, branchId, runFiles);
  const parentId = plant.branches.find((b) => b.id === branchId)?.parentBranchId;
  if (!parentId) return target;
  const parent = frameBoundsForBranch(plant, styling, projConfigByBlockId, parentId, runFiles);
  const tcx = (target.min.x + target.max.x) / 2;
  const tcy = (target.min.y + target.max.y) / 2;
  const halfW = Math.max((target.max.x - target.min.x) / 2, ((parent.max.x - parent.min.x) * SIBLING_MIN_FRACTION) / 2);
  const halfH = Math.max((target.max.y - target.min.y) / 2, ((parent.max.y - parent.min.y) * SIBLING_MIN_FRACTION) / 2);
  return { min: { x: tcx - halfW, y: tcy - halfH }, max: { x: tcx + halfW, y: tcy + halfH } };
}

export function subtreeLabelBlockIds(frame: Plant, nodeId: string): Set<string> {
  const ids = new Set<string>();
  const rootBranchId = frame.blocks.find(
    (b) => b.kind === "meristem" && (b as { hierarchyId?: string }).hierarchyId === nodeId,
  )?.branchId;
  if (rootBranchId === undefined) return ids;
  // Collect N's branch + all descendant branches (transitive closure over
  // parentBranchId). A fixed-point sweep handles any branch ordering.
  const branchIds = new Set<string>([rootBranchId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const br of frame.branches) {
      if (branchIds.has(br.id)) continue;
      if (br.parentBranchId !== null && branchIds.has(br.parentBranchId)) {
        branchIds.add(br.id);
        grew = true;
      }
    }
  }
  for (const b of frame.blocks) {
    if ((b.kind === "lief" || b.kind === "meristem") && branchIds.has(b.branchId)) {
      ids.add(b.id);
    }
  }
  return ids;
}

function applyCssVars(el: HTMLElement, s: StylingConfig): void {
  const set = (k: string, v: string) => el.style.setProperty(k, v);
  set("--proj-light", s.projection.light);
  set("--proj-meristem-light", s.projection.meristemLight);
  set("--proj-path-light", s.projection.pathLight);
  set("--curve", s.stem.color);
  set("--bg", s.background.color);
  set("--proj-path-opacity", String(s.projection.pathOpacity));
  set("--proj-light-opacity", String(s.projection.lightOpacity));
  set("--proj-source-opacity", String(s.projection.sourceOpacity));
  set("--proj-ray-stroke", s.projection.ray.stroke);
  set("--proj-ray-opacity", String(s.projection.ray.opacity));
  set("--proj-ray-width", String(s.projection.ray.width));
}
