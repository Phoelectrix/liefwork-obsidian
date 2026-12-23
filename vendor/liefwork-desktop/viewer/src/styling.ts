// Styling config: the non-structural half of a demo. Parallel to EngineConfig
// in scope and lifecycle — hash-persistable, slider-driven, re-applied on
// change without rebuilding the plant. Defaults are deliberately neutral so
// every styling session starts from a blank slate, not a theme.

import type { IconStyle } from "./lief-icons.ts";
import { defaultLayerConfig, LAYER_FADE_MS, type LayerConfig } from "./label-layers.ts";
import { defaultLeafStyling, type LeafStyling } from "./leaf.ts";
import type { FileType } from "./file-types.ts";
import { defaultPictureStyling, type PictureStyling } from "./pictures.ts";
import { meridian, SELECTION_GLOW_YELLOW } from "./palettes.ts";

export interface StemConfig {
  maxWidth: number;
  minWidth: number;
  tipOpacity: number;
  subtreeExp: number;
  /** Minimum stem width in SCREEN px — the zoom-out floor. A palette value
   *  (light mode lifts it: 1.5 px is exactly where a dark hairline gets eaten
   *  by a white field), so it must not be a canvas constant. */
  minScreenPx: number;
  /** Most a stem may draw on screen, in px — the widest (`maxWidth`) stops
   *  here and thinner ones stop proportionally earlier (see `stemScreenWidth`). */
  maxScreenPx: number;
}

/** A stem's drawn width in SCREEN px: its world width times scale, floored at
 *  `minScreenPx` and capped at `maxScreenPx · w / maxWidth` (never below the floor). */
export function stemScreenWidth(w: number, scale: number, c: StemConfig): number {
  return Math.min(
    Math.max(w * scale, c.minScreenPx),
    Math.max(c.minScreenPx, (c.maxScreenPx * w) / c.maxWidth),
  );
}

export interface ProjectionConfig {
  /** Ray angle for liefs relative to their branch tangent (radians). */
  liefRelativeAngle: number;
  /** Ray angle for meristems relative to their branch tangent (radians). */
  meristemRelativeAngle: number;
  /** The lief angle to its branch in degrees, for a settings panel: when
   *  set, mergeStylingConfig writes it to `liefRelativeAngle` (radians). */
  liefAngleDeg?: number;
  /** Per-side angular fan (radians) spread across each branch's lief-chain. */
  liefFanRange: number;
  /** Cursor-as-light-source mode. */
  cursorLight: boolean;
  /** Cursor-light ray behaviour. "follow" (default): the lit block's ray
   *  rotates to point at the cursor (the broad sweep). "fixed": the block
   *  lights but its ray stays at its rendered default orientation. */
  cursorLightRay: "follow" | "fixed";
  /** Lief ray length in shortSide units (block-relative). */
  liefDistance: number;
  /** SCREEN-space lift of a meristem title along its ray, in px =
   *  meristemLiftEm × fontPx × subtreeNorm. The world-unit ray shrinks with
   *  the zoom while titles hold their screen size, so zoomed out they pile up
   *  whatever the world lift; this one keeps pace with the title itself.
   *  Drawn with a short screen-space ray extension so the title stays
   *  visibly tethered. 0 = off. */
  meristemLiftEm: number;
  /** Meristem ray length in shortSide units. Independent from `liefDistance`
   *  so meristem labels can be pushed further from the branch tip without
   *  affecting liefs. */
  meristemDistance: number;
  /** Source font-size as a fraction of the block's shortSide. */
  titleSize: number;
  /** Projection text fill colour for **lief** labels. */
  light: string;
  /** Projection text fill colour for **meristem** labels. */
  meristemLight: string;
  /** Projection text fill colour for the cursor-light ancestor-path overlay.
   *  Reads as "context, not headline" — typically a desaturated tone. */
  pathLight: string;
  /** When true, the cursor-light ancestor-path overlay includes the root
   *  meristem's name as its first segment. When false (default), the root
   *  is dropped — useful when the root title is already prominent and
   *  prepending it to every cursor-lit path adds visual noise. */
  pathIncludeRoot: boolean;
  /** Fill-opacity of the cursor-light path overlay (0–1). At 0 the path is
   *  effectively deactivated (invisible even when cursor-light is active). */
  pathOpacity: number;
  /** Projection ray length for the **root meristem only** (shortSide units,
   *  like `meristemDistance`). The root sits at the top of the plant; a
   *  larger value lifts its title clear of the plant content. Defaults
   *  large enough to clear typical plants — tune per plant in Studio. */
  rootMeristemDistance: number;
  /** Projection text fill-opacity. */
  lightOpacity: number;
  /** In-stencil source <text> opacity. */
  sourceOpacity: number;
  /** Light-ray <line> style. */
  ray: { stroke: string; opacity: number; width: number };
  /** Debug: render a dashed bbox around each projection label. */
  showBounds: boolean;
  /** Amplitude of lief-distance variation along the branch.
   *  0 = uniform (every lief at the same distance — current behaviour).
   *  0.5 = at the peak, distance is 50% greater than the base value.
   *  Recommended range: 0 to 1.0. */
  liefDistanceCurveAmp: number;
  /** Position along the branch where the curve peaks (max lief distance).
   *  0 = base, 1 = tip. Default 0.618 (golden mean — slightly forward of centre).
   *  Range: 0 to 1. */
  liefDistanceCurvePeak: number;
  /** @internal — injected by main.ts at render time. */
  _depth?: number;
}

export interface CullConfig {
  /** Cull-frustum overscan factor. The viewport rect used by branch and
   *  block visibility checks is inflated by this factor (centered), so
   *  peripheral content is already mounted when small motions reveal it.
   *  1.0 = no buffer (strict viewport cull); 1.5 = 50% margin per side
   *  (default); 2.0 = full screen of margin. Trades DOM weight for smoother
   *  zoom-out under rest-only mode. */
  cullBufferFactor: number;
}

/** Lief typography block: renders a lief's title plus a smaller justified
 *  summary block. Config-gated, default-off ("label" mode preserves current
 *  title-only rendering) — nothing changes until a site explicitly opts into
 *  "block" mode. */
export interface LiefBlockConfig {
  /** "label" (default): current title-only rendering. "block": title plus
   *  a smaller summary block beneath it. */
  mode: "label" | "block";
  /** Whether the summary block text is justified. */
  justify: boolean;
  /** Summary block font-size as a fraction of the title's font-size. */
  sizeRatio: number;
  /** Maximum number of summary lines before truncation. */
  maxLines: number;
}

/** Progressive-disclosure unfurling: branches collapse to furled state by depth,
 *  with injected expand/furl affordances. Config-gated, default-off — nothing
 *  renders until a site explicitly enables it. */
export interface UnfurlConfig {
  /** Master gate. Default false → the whole feature is inert (plugin/OSS viewer
   *  unaffected; no injection at build, no gating/affordances at runtime). */
  enabled: boolean;
  /** Deepest branch depth that stays UNFURLED at landing; FURLABLE branches with
   *  depth >= initialDepth start furled. Default 1. */
  initialDepth: number;
  /** Fade reveal duration (ms) for a newly-unfurled subtree. Default 420. */
  revealMs: number;
  /** Visible label on the injected "click to expand" affordance lief. */
  expandLabel: string;
  /** Visible label on the injected "− furl" affordance lief. */
  furlLabel: string;
}

/** Agent-branch beacon glow: the pulsing halo/orb drawn behind an agent-bound
 *  meristem's label (stem tint + label-text tint always pulse regardless of
 *  this flag — only the radial-gradient orb is gated). Config-gated so the
 *  plugin's existing terminal-glow look (orb on) is unaffected by default;
 *  the website opts into the orb-less variant via site.ts. */
export interface AgentGlowConfig {
  /** Whether the radial-gradient halo behind agent-bound meristem labels
   *  renders. true (default) preserves the plugin's current look. */
  orb: boolean;
  /** Whether a tinted folder's name carries its agent pips: a row of filled
   *  dots just past the end of the name, one per colour in its tint list (one
   *  per terminal, in tab order — a single tint gets one too), drawn only
   *  where the name is, at the name's alpha (never pulsed), and clickable
   *  (MountHandlers.onAgentPipClick; agent-pips.ts; without that handler a
   *  click near a pip is an ordinary click). false (default): no host that
   *  binds tints (the plugin's terminal glow, the website's cross-fading
   *  section glow) gains dots it never drew; the desktop opts in
   *  (desktopStyling). Untinted, nothing is drawn either way. */
  pips: boolean;
  /** Whether bound tints pulse (an animation loop redrawing every frame).
   *  true (default) is today's behaviour. false: tints and the orb rest at full
   *  alpha and cost nothing; only a timed pulse (mount `pulseBranch`) moves. */
  pulse: boolean;
  /** Whether a seeded-coral-root badge (a small hollow ring past the meristem
   *  label, drawn before any agent pips) renders. false (default) — the
   *  OPPOSITE default of the orb, because a marker meaningful only inside the
   *  Obsidian vault (a folder's own Growth Charter/CLAUDE.md) would misread as
   *  UI noise on the website/Studio, which have no such folders. The plugin
   *  opts IN at its mountPlant call (obsidian-plugin/src/plant-view.ts) and
   *  supplies the badge set via the mount's setSeedBadges. */
  seedBadges: boolean;
}

/** Camera framing: how much of the window a fitted/framed branch fills, and how
 *  far the reader may pull back from it. Config-gated house-style knobs over
 *  previously-hardcoded constants. See viewer/src/fit.ts (computeFitTransform,
 *  minZoomForFit) and mount-plant.ts's frameNodeInternal / frameNodeByNodeId. */
export interface CameraConfig {
  /** Symmetric padding as a fraction of the available viewport when fitting
   *  bounds. 0.12 → the fit box fills 76% of the unobstructed area. */
  fitPadding: number;
  /** Multiplier applied to a branch's label-inclusive bounds before fitting,
   *  when framing a clicked meristem. 1.0 = no expansion (branch fills the fit
   *  box); 1.5 = 50% breathing room around it. */
  branchFramePad: number;
  /** As branchFramePad, for the double-click / internal branch fit. */
  branchFitPad: number;
  /** How far past Full View the camera may be pulled back, as a MULTIPLE of the
   *  full-view frame: 1 = no further than Full View, 1.25 = the 25% empty margin
   *  that was hardcoded until 5 Aug 2026, 3 = three times the frame. The zoom
   *  floor is `fitScale / zoomOutMax`. Values below 1 are refused — a floor
   *  above the fit would put Full View itself out of reach.
   *
   *  Shipped default **2**, founder-tuned: on a WIDE coral with long meristem
   *  labels the text ran out of frame and could not be pulled back into view.
   *  A fit cannot solve that, because label size does not scale with zoom —
   *  `computeTargetScreenPx` lifts each label from its basal (zoom-proportional)
   *  size toward a fixed screen-px optimum, so zooming out shrinks the geometry
   *  while the labels keep their screen size. Any label-inclusive bounds is
   *  therefore only true at the zoom it was measured at, and headroom is the
   *  honest instrument. */
  zoomOutMax: number;
  /** A plain click selects (and clears) on the click itself, reported through
   *  `onNodeSelect`; only the furl routing and `onNodeClick` wait out the
   *  double-click window. Default false: other hosts keep the old timing. */
  selectAtOnce: boolean;
  /** How much harder a trackpad PINCH zooms than a two-finger scroll of the
   *  same reported delta. 1 = identical (the behaviour before 5 Aug 2026).
   *
   *  A pinch produces no touch or pointer events — the OS delivers it as a
   *  wheel event with `ctrlKey` set — and it carries much smaller deltas for
   *  the same physical travel, so sharing one sensitivity leaves the pinch
   *  feeling dead. This gains up the pinch delta alone; a plain scroll is
   *  untouched. Values below 1 are refused: a pinch is never duller than the
   *  gesture it is meant to feel more direct than.
   *
   *  Shipped default **7**, founder-tuned on the trackpad. High, and correctly
   *  so — it is the ratio between what the OS reports for a pinch and for a
   *  scroll of the same physical travel, not a taste setting. */
  pinchZoomGain: number;
  /** A folder opens on one fixed frame sized from its final coral, scaled by
   *  this (a linear factor about the coral's base), while the coral grows in;
   *  the coral is centred horizontally with its base at the bottom margin.
   *  Default 1.5. */
  growClearance: number;
  /** Whether a big folder grows in on opening (depth steps shown in the
   *  opening frame) before its final fit; off opens straight on the final
   *  coral. Default true. */
  growIn: boolean;
  /** The smooth zoom, in ms, from the opening frame to the fitted final
   *  coral. Default 800. */
  fitEaseMs: number;
  /** Redraw during zoom and pan when a redraw is cheap enough (pan-zoom's
   *  `liveMotion`); off = stretch the frozen picture and redraw at rest.
   *  Default false (the desktop app turns it on). */
  liveMotion: boolean;
  /** When a redraw replaces a stretched picture after a zoom, the old
   *  picture fades out over the new one for this long (ms). 0 = one cut.
   *  Default 0 (the desktop app sets 120). */
  settleFadeMs: number;
}

/** The cursor light (spec 2026-10-22-cursor-light-design.md §5). */
export interface CursorLightStyling {
  /** Install the light (desktop: on). It also needs leaf mode. */
  enabled: boolean;
  /** Screen radius of the light (px). */
  radiusPx: number;
  /** Half-life of a glow once the cursor has left it (ms). */
  trailMs: number;
  /** Leaf glow alpha at full intensity (text glows at the intensity itself). */
  glowOpacity: number;
  /** Lens ramp in / out (ms). */
  rampMs: number;
  /** A rival must be nearer by this much (px) to take the lens. */
  switchPx: number;
  /** Most targets glowing at once (nearest first). */
  maxGlows: number;
  /** Light colour; "" = the palette's lief accent (fileLiefColor). */
  lightColor: string;
  /** The light's pool on the stems; "" = lightColor. */
  stemLightColor: string;
  /** Drawn stems within the radius glow as a soft pool. */
  stemPools: boolean;
  /** Lens (spec 2026-10-23 §2.2): × the label's current size… */
  lensFactor: number;
  /** …never smaller than this (px)… */
  lensFloorPx: number;
  /** …nor larger than this (px); a label already larger is left as it is. */
  lensCeilingPx: number;
  /** A lief's lens: × the floor and the ceiling (1 = as a folder's). */
  lensLiefScale: number;
  /** A lit folder shows its path above the lens. */
  showPath: boolean;
  /** Files still inside an envelope can take the lens. */
  lensEnvelopeFiles: boolean;
  /** Light projection (spec 2026-10-25-light-projection-design.md). Gap (px)
   *  between the original label and the lens, past it. */
  lensGapPx: number;
  /** Lens halo, × the lens text size. */
  lensHaloEm: number;
  /** A text-only lens (a folder's name) lies on a soft-edged plate of the
   *  ground colour at this opacity, so names behind it are quieted: 0 = none
   *  (the default), 1 = hidden. A file's lens has its own opaque body. */
  lensBackdrop: number;
  /** Smallest sway reach (px). */
  swayMinReachPx: number;
  /** Echoes per side for a file (a lief, envelope files included)… */
  echoCountLief: number;
  /** …and for a folder (a meristem label). */
  echoCountFolder: number;
  /** Which sides carry echoes: both, one, or away from the cursor. */
  echoSides: "both" | "one" | "away";
  /** Echoes swing with the cursor. */
  echoFollow: boolean;
  /** Echo swing range (degrees), from / to. */
  echoSwingMinDeg: number;
  echoSwingMaxDeg: number;
  /** Echo angle when not swinging (degrees). */
  echoAngleDeg: number;
  /** First echo's extra distance, × lens text. */
  echoFirstEm: number;
  /** Echo spacing, × lens text. */
  echoSpacingEm: number;
  /** Echo colour: the light's, or the label's own. */
  echoColor: "light" | "own";
  /** Crystal outlines (0-3). */
  outlines: number;
  /** Outline glint (px). */
  glintPx: number;
  /** Projection rays on / off. */
  rays: boolean;
  /** Rays per edge (phi steps). */
  raysPerEdge: number;
  /** Ray strength (alpha). */
  rayStrength: number;
  /** Ray sway with the cursor (px). */
  raySwayPx: number;
  /** Rays carry on through the lens (px). */
  rayThroughPx: number;
  /** Carry-through swing (degrees). */
  raySwingDeg: number;
  /** How the projection follows the cursor: "swing" — the lens swings on a
   *  tight arc about the original's ray end and the rays stay straight;
   *  "sway" — the lens stays put and the rays bow and swing (raySwayPx, raySwingDeg). */
  projectionMotion: "swing" | "sway";
  /** The lens's swing arc (degrees each way), "swing" mode. */
  lensArcDeg: number;
  /** The selected glow (spec 2026-11-25-explorer-refinements-design.md, goal
   *  10): its shape is the lens's (or, past a lens, the item's) grown outward
   *  by this × the text px… */
  selectedGlowGrowEm: number;
  /** …and blurred by this × the text px. */
  selectedGlowBlurEm: number;
  /** The selected item itself (never its lens) is drawn dark on a white
   *  ground (goal 9), on the light canvas over it. */
  selectedInvert: boolean;
  /** The inverted item's ink; null = the coral's background colour. */
  selectedInk: string | null;
  /** A selected folder's name takes the theme's file lief (`theme`) or the
   *  pill whatever the theme (`pill`); a file keeps its own lief either way
   *  (spec 2026-11-27-gardens-design.md, section 1). */
  selectedFolderShape: "theme" | "pill";
  /** The selected item is shown by one of two, never both (spec
   *  2026-11-26-further-refinements-design.md, goal 4): drawn at this many
   *  px or more on screen, by itself (inverted); smaller, or not drawn, by
   *  its lens (inverted too, goal 6). */
  selectedLensBelowPx: number;
  /** Pulses run a held folder's own stem (Explorer refinements, Task 8): two
   *  from its two ends, crossing and bouncing back, on the light canvas, for
   *  a folder hovered (under the pointer, or found) and for the selected one.
   *  None under reduced motion or while the coral moves. */
  branchPulse: boolean;
  /** One pulse's time for the stem's whole length (ms). */
  branchPulseMs: number;
  /** A pulse's diameter, × the stem's drawn width. */
  branchPulseWidth: number;
  /** The hovered folder's pulses. */
  branchPulseHoverColor: string;
  /** The selected folder's pulses (default: the selection glow's yellow). */
  branchPulseSelectedColor: string;
}

export const defaultCursorLightStyling: CursorLightStyling = {
  enabled: false, radiusPx: 140, trailMs: 300, glowOpacity: 0.35,
  rampMs: 200, switchPx: 6, maxGlows: 120, lightColor: "", stemLightColor: "", stemPools: true,
  lensFactor: 3, lensFloorPx: 12, lensCeilingPx: 28, lensLiefScale: 1, showPath: false, lensEnvelopeFiles: true,
  lensGapPx: 36, lensHaloEm: 0.9, lensBackdrop: 0, swayMinReachPx: 8,
  echoCountLief: 0, echoCountFolder: 1, echoSides: "both", echoFollow: true,
  echoSwingMinDeg: 60, echoSwingMaxDeg: 120, echoAngleDeg: 120,
  echoFirstEm: 1.2, echoSpacingEm: 1.8, echoColor: "light",
  outlines: 2, glintPx: 2.5,
  rays: true, raysPerEdge: 7, rayStrength: 0.4, raySwayPx: 10, rayThroughPx: 22, raySwingDeg: 14,
  projectionMotion: "swing", lensArcDeg: 6,
  selectedGlowGrowEm: 0.35, selectedGlowBlurEm: 1, selectedInvert: true, selectedInk: null, selectedFolderShape: "theme", selectedLensBelowPx: 9,
  branchPulse: false, branchPulseMs: 2400, branchPulseWidth: 1.5, branchPulseHoverColor: "#C9D2FF", branchPulseSelectedColor: SELECTION_GLOW_YELLOW,
};

/** The wood (woodblocks spec 2026-10-26, "The look"): how the world-space
 *  branch outlines are shaped and banded. `flare` is per theme (withLook). */
export interface WoodStyling {
  /** Fork flare: 0 = clean joint, 1 = a full web. The extra half-width at a
   *  child's base, as a share of the parent's half-width at the fork. */
  flare: number;
  /** Nested bands, rim to core. Each is an equal share of the local width
   *  (band k reaches (1 − k/bands) of the half-width), at every thickness. */
  bands: number;
  /** The halo's opacity (0 = no glow): two faint rim-coloured outlines under the wood. */
  glow: number;
  /** The halo's reach beyond the wood, as a share of the local half-width. */
  glowWidth: number;
  /** OKLCH lightness drop of the core relative to the rim. */
  coreDarken: number;
  /** A subtree whose whole extent is under this many screen px is culled. */
  cullPx: number;
  /** A culled subtree leaves a one-pixel speck. */
  specks: boolean;
  /** While a branch's folder name shows, its wood is never narrower on screen
   *  than this many CSS px (0 = off). The floor fades with the name. */
  floorPx: number;
  /** Folder names run inside the wood of thick stems, like street names. */
  names: boolean;
  /** A stem name is drawn only where its letters (0.6 × the wood's on-screen
   *  width, at most 28 px) are at least this many px. */
  nameMinPx: number;
  /** The band ramp's end colours (the palette's `woodRamp`, written by
   *  withLook): `rim` is the light outer band; `core` gives the hue and
   *  chroma the inner bands drift toward (`woodRamp` sets their lightness). */
  ramp: { rim: string; core: string };
  /** A preview (founder, 8 December 2026): the wood (or the plain stems) is
   *  painted over the labels, so a label a branch crosses lies behind the
   *  coral. The selected labels, the agent beacons and pips stay on top. Off
   *  (the default, and an older preset without the key): the usual order. */
  overLabels: boolean;
}

export const defaultWoodStyling: WoodStyling = {
  flare: 0.6, bands: 6, glow: 0.3, glowWidth: 0.6, coreDarken: 0.18, cullPx: 0.5, specks: true, floorPx: 1.5, names: true, nameMinPx: 7, overLabels: false,
  ramp: { rim: "#9DB4DC", core: "#7A55C4" }, // Twilight's (the desktop base styling's palette; the app's default is Twilight · dawn, 8 December 2026)
};

export interface StylingConfig {
  sun: { azimuth: number; elevation: number };
  bud: {
    baseline: "follow-tangent" | "screen-horizontal";
    /** @deprecated minimal-skin only. Renamed to communicate scope. */
    minimalSkinFontScale: number;
  };
  cull: CullConfig;
  projection: ProjectionConfig;
  body: {
    fill: string;
    baseOpacity: number;
    cursorBoost: number;
    edgeSoftness: number;
  };
  /** Sparse per-branch-path overrides for ProjectionConfig. */
  overrides: Record<string, Partial<ProjectionConfig>>;
  /** When true, every meristem's projection-label renders as
   *  "{parent.name} / {block.name}" (the root meristem is exempt). */
  meristemLabelIncludeParent: boolean;
  /** When true, the MD loader always wraps the parsed hierarchy under a
   *  synthetic root named after the file stem — even when the MD has a
   *  single top-level heading that would otherwise become the root directly.
   *  Adds one extra depth level. Default false (single top-level heading IS
   *  the root). */
  wrapWithFilenameRoot: boolean;
  /** Branch stem color — drives the `--curve` CSS variable.
   *  Widths are controlled by `v2Stem` via subtreeNorm. */
  stem: {
    color: string;
  };
  /** OKLCH lightness added to the palette's stem colour by `withLook` (dev-panel tunable). Default 0.06. */
  stemLightness: number;
  /** Frond pseudo-branches (spec 2026-10-13 §6.1): their stems and run
   *  envelopes are tinted so they never read as folders. Provisional sage
   *  defaults for both palettes; the founder tunes them in the spike page,
   *  and Stage B promotes the chosen values to palette tokens.
   *  text: pseudo-branch meristem label colour.
   *  labelGapShare: a span label's width as a share of the gap between its
   *  neighbours' departures (spec 2026-10-24 §2). */
  frond: {
    stem: string; leaf: string; text: string; labelGapShare: number;
    /** The frond's own wood ramp (founder, 18 November 2026: green fronds);
     *  absent = the wood's ramp, as real branches. */
    ramp?: { rim: string; core: string };
    /** The frond's compound leaf as a background that stays at every zoom,
     *  in `leaf`, under the liefs and pictures (0 = off). */
    backdrop?: number;
    /** Pseudo-stems' least opacity at wide zoom, where the compound leaf
     *  stands for them (0 = they go, the old rule; 1 = always drawn). */
    stemFloor?: number;
    /** One hull per frond (founder, 18 November 2026): its compound leaf drawn
     *  symmetric and single-peaked with `hullMargin` (in lief sizes) all round,
     *  never handed over to per-pseudo-branch envelopes; it fades to the trace
     *  as the liefs grow readable. Absent/false = the old crossfade. */
    hull?: boolean;
    hullMargin?: number;
    /** Depth of the hull's sigmoid base behind the first fork, × its half-width. */
    hullBase?: number;
  };
  /** Page / SVG background colour. Drives the `--bg` CSS variable. Combined
   *  with `stem.color` and the various projection colours, this is enough
   *  to switch the whole UI between light and dark modes. */
  background: {
    color: string;
  };
  /** Progressive-disclosure unfurling: branches collapse to furled state by depth.
   *  Config-gated, default-off. See `UnfurlConfig`. */
  unfurl: UnfurlConfig;
  /** Lief typography: title + smaller justified summary block.
   *  Config-gated, default-off ("label" mode). See `LiefBlockConfig`. */
  liefBlock: LiefBlockConfig;
  /** Agent-branch beacon glow (orb behind agent-bound meristem labels).
   *  Default `{ orb: true }` preserves the plugin's terminal-glow look;
   *  the website opts out via site.ts. See `AgentGlowConfig`. */
  agentGlow: AgentGlowConfig;
  /** Motion-time architecture mode.
   *  - "continuous": block-level work runs on every pan/zoom event (higher CPU).
   *  - "rest-only" (default): suspend block-level work during pan/zoom;
   *    recompute on settle. Drops motion-time cost on dense plants. */
  motionMode: "continuous" | "rest-only";
  /** Settle-transition style. Only consulted when motionMode = "rest-only".
   *  - "interpolated" (default): 150 ms ease-out CSS transition on the per-block
   *    scale snap from motion-time to settle-time sizing.
   *  - "instant": no transition — scale snaps in on the first post-settle frame.
   *    Useful for isolating bugs in the interpolated path. */
  settleStyle: "interpolated" | "instant";
  /** When true (default) AND motionMode is "rest-only": all liefs are
   *  initially hidden on plant load. They become eligible for normal
   *  attention-based sizing on the first user-driven `onRestEntered` call
   *  (i.e., after the first zoom or pan settles). This makes initial
   *  paint cheap on dense plants — only the structural skeleton renders
   *  until the user demonstrates interest by moving the camera. */
  initialLiefCull: boolean;

  // ── Sizing pipeline fields ───────────────────────────────────────────────────
  basalMag: number;
  optimalSize: number;
  /** Size liefs lift toward under attention/boost. Separate from meristem
   *  `optimalSize` so liefs can be tuned independently. Default 24. */
  liefOptimalSize: number;
  bubbleWidth: number;
  subtreeBoost: number;
  subtreeBoostShape: number;
  cursorMagnification: number;
  /** CROWDING CEILING for lief labels: the most a lief may be drawn at, as a
   *  multiple of its own basal (geometric) size. 0 = off. Because lief spacing
   *  and basal both scale with zoom, `target / basal` is the zoom-invariant
   *  measure of crowding — see sizing/composition.ts. Not applied to a
   *  cursor-lit lief, so hover always reveals. Default 0 (off) here; the
   *  shipped LiefWork default sets it — see liefwork-defaults.ts. */
  liefMaxLift: number;
  staggerBatchSize: number;
  v2Stem: StemConfig;
  /** The wood: outline flare, bands, cull. See `WoodStyling`. */
  wood: WoodStyling;
  /** How much of a parent branch's effective attention propagates to children.
   *  When you focus on a branch, its descendants inherit attention scaled by
   *  this factor recursively. 0 = no propagation (descendants get only their
   *  own viewport-fill attention). 1 = full propagation (descendants are as
   *  attentive as ancestors). Default 0.8 — a 5-level descent attenuates to
   *  ~0.33, still legible at optimalSize ≈ 60 px. */
  attentionPropagationDecay: number;
  /** Side-panel visual theme. "dark" is the public-viewer default; per-plant
   *  override stored here is consulted by both Studio's preview and the public
   *  viewer's bootstrap. */
  panelTheme: "light" | "dark";
  /** Camera framing: fit padding + branch-frame pads. See `CameraConfig`. */
  camera: CameraConfig;
  /** The selection glow: around the selected item's held lens, in the lens's
   *  shape (light-overlay.ts; spec 2026-11-24 item 9). Also the border and
   *  edge of a selected item no held lens holds (no light overlay, or a
   *  second selected item): selection's look before held lenses. Replaced the
   *  selected label colour. */
  selectionGlow: string;
  /** The held lens's selected item's border (a file lief's) and edge (a
   *  picture's or a swatch's), once it is past the lens (light-lens.ts
   *  pastHeldLens; before that the item is drawn as its neighbours are; spec
   *  2026-11-24 items 10, 11), and the light canvas's border on a held item
   *  past a lens. */
  selectionBorder: string;
  /** Label colour for a non-markdown file lief (all-files mode). Producer-set
   *  via LiefBlock.nonMd, so only the plugin's file liefs ever pick it up. */
  fileLiefColor: string;
  /** Lief summary-block fill — dim so the block reads as secondary. */
  liefBlockFill: string;
  /** CSS font-weight for every canvas label (draw pass AND hit-test measure —
   *  see skeleton-canvas `labelFont`). Light mode buys back with weight what
   *  halation donated for free on the Void. */
  labelWeight: string;
  /** Dot-glyph tier: dot radius as a fraction of the label's font px. A
   *  hairline-class mark — 0.15 reads on the Void, gets eaten by a white
   *  field — so it rides the palette like stem width and label weight. */
  dotGlyphRadiusEm: number;
  /** Text presence (10 Sept 2026): a same-colour stroke drawn under every
   *  full-tier label, in screen px. 0 = none (the pre-0.2.0 draw). Dark-on-
   *  white small text loses its edges to anti-aliasing against the bright
   *  surround — the mirror of the halation that fattens light-on-dark for
   *  free — and a hairline stroke buys that weight back at one extra draw call
   *  per label. Negligible on large text, decisive at 8–12 px, so it rides
   *  the palette rather than a size ramp. */
  labelStrokePx: number;
  /** A dark halo stroked under names at readable sizes (founder's review,
   *  11 Nov 2026: separate names from membranes and stems). "" = none. */
  labelOutline: string;
  /** Folder names deepen toward meristemLabel with their screen order (the
   *  same order that shrinks them): 0 at the branches filling the screen, up
   *  to `max` deep down. 0 = off. */
  labelDepthTint: number;
  /** Label placement (spec 2026-10-24 §7.3): folders retry ray lengths,
   *  losers lie behind with their text fading by coverage; `fadeMs` eases a
   *  change in shift or text alpha (0 = at once). Off by default so the
   *  plugin, site and Studio render unchanged. */
  labelLayers: LayerConfig & { enabled: boolean; fadeMs: number };
  /** Lief runs (structure-first, §4.6): when a count-only plant's runs fill
   *  with their files, and how runs that stay unfilled are drawn. Inert for a
   *  full plant (no runs, so the renderer never builds a run table). */
  liefRuns: LiefRunsStyling;
  /** The leaf grammar (spec 2026-10-07). Off by default: only the desktop
   *  styling turns it on, so plugin-era paths render unchanged. */
  leaf: LeafStyling;
  /** The cursor light (spec 2026-10-22). Off by default; the desktop turns it on. */
  cursorLight: CursorLightStyling;
  /** Picture liefs (spec 2026-10-29): a media file's lief is its picture. */
  pictures: PictureStyling;
  /** The resolved look (theme x palette, set by `withLook`): what the lief painter reads. */
  look: LookStyling;
  /** The atmosphere layers under the canvas (set by `withLook`; T12 reads it). */
  atmosphere: AtmosphereStyling;
  /** A file lief's glass (the palette's, set by `withLook`): its fill colour,
   *  at `opacity`, `selectedOpacity` when selected (liefs as files, 2026-11-19). */
  glass: GlassStyling;
  /** The reader over the coral (a gardens page; spec 2026-12-01). `veil`: how much of the theme's
   *  background lies between the coral and the article, 0 to 1. Nothing in the renderer reads it. */
  reader: { veil: number };
}

export interface GlassStyling { color: string; opacity: number; selectedOpacity: number }

/** The resolved look the renderer reads: one hue per file type, plus the theme's form switches. */
export interface LookStyling {
  fileTypes: Record<FileType, string>;
  typeface: "system" | "din";
  icons: boolean;
  /** Which icon set the file liefs and picture swatches draw. */
  iconStyle: IconStyle;
  readout: boolean;
  glow: boolean;
  envelope: "glass-spectrum";
  envelopeDominant: boolean;
  /** Set only on the lens's look: picture liefs draw at the lens size, with their name; a file lief takes room for its readout. */
  lens?: boolean;
}

/** Which atmosphere layers are on, their strength, and the colours they use. */
export interface AtmosphereStyling {
  haze: boolean;
  vignette: boolean;
  scanlines: boolean;
  strength: number;
  ground: string;
  groundDeep: string;
  /** The depth haze's colour (the palette's pathLabel). */
  hazeColor: string;
}

/** Tunables for filling lief runs (see `viewer/src/lief-runs.ts`). */
export interface LiefRunsStyling {
  /** A run starts to fill when its file pitch on screen reaches this (px). */
  fillPitchPx: number;
  /** Fill crossfades in over this many px of pitch past `fillPitchPx`. */
  fadeBandPx: number;
  /** Most filled files per redraw; runs past it stay unfilled, lowest attention first. */
  detailBudget: number;
  /** Timed crossfade on settle (ms). */
  fadeMs: number;
  /** Filled runs kept in the LRU cache. */
  cacheRuns: number;
  /** The gap (screen px) a run's file liefs keep from their neighbours: they
   *  take the largest size that leaves it (lief-fit.ts). */
  marginPx: number;
  /** A file lief's text size, × its fit (1 = the fit, clear of its
   *  neighbours; above 1 they may overlap). A host's text size control; the
   *  cap (leaf.textCapPx) is the host's to scale with it. Pictures keep theirs. */
  fitScale: number;
  /** The size cap's reference angle (°): no run's liefs grow past what a
   *  standard lief fits on a branch of the same weight at this angle, so
   *  steeper branches all read alike (cascade-pass capOf). */
  referenceAngleDeg: number;
  /** The reference fit (founder 8 December 2026; off in this library default,
   *  on in the app and the page, desktopStyling): a run's liefs and pictures are
   *  fitted as if its branch stood at `referenceFitDeg` on screen, and take
   *  that size wherever it is larger than their own fit, until it reaches
   *  the reading size (READING_TEXT_PX); they hold there until the own fit
   *  catches up, then follow it (lief-fit referenceFitPx). Text liefs (wide
   *  boxes, tightest along the branch when it is flat) are lifted on branches
   *  flatter than the reference, which then overlap; a steeper text run keeps
   *  its own fit once names show. A picture's box is near-square (with its
   *  name band about 74 x 76 px), tightest along its diagonal, so pictures
   *  are lifted on branches either side of that, about 21°-69° at 21.25°
   *  (21°-53° for the 4:3 mould without a band), not flatter or steeper. */
  referenceFit: boolean;
  /** The reference fit's direction (° from horizontal: 0 flat, 90 upright).
   *  21.25 = a first branch off an upright trunk at 68.75°. */
  referenceFitDeg: number;
}

export const defaultStylingConfig: StylingConfig = {
  sun: { azimuth: (75 * Math.PI) / 180, elevation: (25 * Math.PI) / 180 },
  bud: { baseline: "follow-tangent", minimalSkinFontScale: 0.35 },
  cull: {
    cullBufferFactor: 1.5,
  },
  projection: {
    liefRelativeAngle: Math.PI / 2,
    meristemRelativeAngle: 0,
    liefFanRange: (25 * Math.PI) / 180,
    cursorLight: false,
    cursorLightRay: "follow",
    liefDistance: 0.8,
    meristemDistance: 0.8,
    meristemLiftEm: 0,
    titleSize: 0.35,
    light: "#ffd890",
    meristemLight: "#ffd890",
    pathLight: "#c8a86c",
    pathIncludeRoot: false,
    pathOpacity: 0.85,
    rootMeristemDistance: 8.0,
    lightOpacity: 0.95,
    sourceOpacity: 0.25,
    ray: { stroke: "#ffd890", opacity: 0.35, width: 1 },
    showBounds: false,
    liefDistanceCurveAmp: 0,
    liefDistanceCurvePeak: 0.618,
  },
  body: { fill: "#ffb347", baseOpacity: 0.15, cursorBoost: 1.6, edgeSoftness: 0.5 },
  overrides: {},
  meristemLabelIncludeParent: false,
  wrapWithFilenameRoot: false,
  stem: { color: "#5a5a60" },
  frond: { stem: "#9DB89A", leaf: "#6E9E78", text: "#B5D1B1", labelGapShare: 0.8 },
  background: { color: "#0c0c0e" },
  motionMode: "rest-only",
  settleStyle: "interpolated",
  initialLiefCull: true,
  basalMag: 1.4,
  optimalSize: 60,
  liefOptimalSize: 24,
  bubbleWidth: 0.5,
  subtreeBoost: 0,
  subtreeBoostShape: 3,
  cursorMagnification: 3.0,
  liefMaxLift: 0,
  staggerBatchSize: 32,
  v2Stem: {
    maxWidth: 8,
    minWidth: 1,
    tipOpacity: 0.3,
    subtreeExp: 0.5,
    minScreenPx: 1.75,
    maxScreenPx: 7,
  },
  wood: { ...defaultWoodStyling },
  attentionPropagationDecay: 0.8,
  panelTheme: "dark",
  selectionGlow: SELECTION_GLOW_YELLOW,
  selectionBorder: "#FFFFFF",
  fileLiefColor: "#5ECFBE",
  stemLightness: 0.06,
  liefBlockFill: "rgba(238,242,248,0.62)",
  labelWeight: "400",
  dotGlyphRadiusEm: 0.15,
  labelStrokePx: 0,
  labelOutline: "",
  labelDepthTint: 0,
  labelLayers: { enabled: false, ...defaultLayerConfig, fadeMs: LAYER_FADE_MS },
  liefRuns: {
    fillPitchPx: 6,
    fadeBandPx: 6,
    detailBudget: 8000,
    fadeMs: 180,
    cacheRuns: 256,
    marginPx: 3,
    fitScale: 1,
    referenceAngleDeg: 45,
    referenceFit: false,
    referenceFitDeg: 21.25,
  },
  leaf: { ...defaultLeafStyling },
  cursorLight: { ...defaultCursorLightStyling },
  pictures: { ...defaultPictureStyling },
  look: {
    fileTypes: { ...meridian.types },
    typeface: "system", icons: false, iconStyle: "familiar", readout: false,
    glow: false, envelope: "glass-spectrum", envelopeDominant: false,
  },
  atmosphere: {
    haze: false, vignette: false, scanlines: false, strength: 1,
    ground: "#0c0c0e", groundDeep: "#0c0c0e", hazeColor: "#c8a86c",
  },
  glass: { ...meridian.glass },
  unfurl: {
    enabled: false,
    initialDepth: 1,
    revealMs: 420,
    expandLabel: "click to expand",
    furlLabel: "− furl",
  },
  liefBlock: {
    mode: "label",
    justify: true,
    sizeRatio: 0.58,
    maxLines: 5,
  },
  agentGlow: {
    orb: true,
    pips: false,
    pulse: true,
    seedBadges: false,
  },
  camera: {
    fitPadding: 0.12,
    branchFramePad: 1.5,
    branchFitPad: 1.2,
    zoomOutMax: 2,
    selectAtOnce: false,
    pinchZoomGain: 7,
    growClearance: 1.5,
    growIn: true,
    fitEaseMs: 800,
    liveMotion: false,
    settleFadeMs: 0,
  },
  reader: { veil: 0.92 },
};

/** The cursor light from a saved partial, its keys only: a stale key (the
 *  stencil's polarity, copies, plates…) is dropped, so it never resurfaces
 *  under the dev panel's "Other". */
export function knownCursorLight(partial: Partial<CursorLightStyling> | undefined): CursorLightStyling {
  const out = { ...defaultCursorLightStyling } as Record<string, unknown>;
  const p = (partial ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(out)) if (p[k] !== undefined) out[k] = p[k];
  return out as unknown as CursorLightStyling;
}

function onlyKnown<T extends object>(defaults: T, partial: Partial<T> | undefined): Partial<T> {
  const out: Record<string, unknown> = {};
  const p = (partial ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(defaults)) if (p[k] !== undefined) out[k] = p[k];
  return out as Partial<T>;
}

/** A saved partial's leaf styling, known keys only, and a known file shape: a
 *  stale key (one an older version saved) or a shape that is no longer a file
 *  lief's is dropped, so the look's own shape stands. Still partial. */
export function knownLeaf(partial: Partial<LeafStyling> | undefined): Partial<LeafStyling> {
  const out = onlyKnown(defaultStylingConfig.leaf, partial);
  if (out.shape !== undefined && out.shape !== "pill" && out.shape !== "parallelogram") delete out.shape;
  // A share: 0 to 1 (not a number → the default stands).
  if (out.deepGrowShare !== undefined) {
    if (Number.isFinite(out.deepGrowShare)) out.deepGrowShare = Math.min(1, Math.max(0, out.deepGrowShare));
    else delete out.deepGrowShare;
  }
  return out;
}

/** A saved partial's picture styling, known keys only: the retired lensMul and
 *  lensMax of an older preset are dropped. Still partial. */
export function knownPictures(partial: Partial<PictureStyling> | undefined): Partial<PictureStyling> {
  return onlyKnown(defaultPictureStyling, partial);
}

/** A saved partial's wood styling, known keys only (`ramp` included): a stale
 *  key never resurfaces under the dev panel's "Other". Still partial. */
export function knownWood(partial: Partial<WoodStyling> | undefined): Partial<WoodStyling> {
  return onlyKnown(defaultWoodStyling, partial);
}

/** A saved partial's v2 stem styling, known keys only. Still partial. The
 *  screen floors are retired (the desktop reads wood widths; the fallback stem
 *  pass keeps its defaults), so a saved one is dropped even though the
 *  defaults still carry them. */
export function knownV2Stem(partial: Partial<StemConfig> | undefined): Partial<StemConfig> {
  const out = onlyKnown(defaultStylingConfig.v2Stem, partial);
  delete out.minScreenPx;
  delete out.maxScreenPx;
  return out;
}

/** The reader's veil from a page's styling: kept between 0 and 1; what is not a finite number is the default. */
export function knownVeil(veil: unknown): number {
  return typeof veil === "number" && Number.isFinite(veil) ? Math.min(1, Math.max(0, veil)) : defaultStylingConfig.reader.veil;
}

/**
 * Deep-merge a Partial<StylingConfig> over the defaults so every nested
 * sub-object (projection, projection.ray, v2Stem, etc.) is fully populated
 * even when the partial only specifies a few fields.
 *
 * Used by both the URL-hash restore path and the bundle-load path. Bundles
 * from the freeze pipeline or hand-edited fixtures may carry only the keys
 * the author cared about — without this, the spread `{...defaults, ...partial}`
 * silently replaces entire sub-objects (e.g. partial.projection without
 * `ray` drops the default `ray` and later code accessing
 * `cfg.projection.ray.stroke` crashes).
 */
export function mergeStylingConfig(partial: Partial<StylingConfig>): StylingConfig {
  const p: Partial<ProjectionConfig> = partial.projection ?? {};
  return {
    sun: { ...defaultStylingConfig.sun, ...(partial.sun ?? {}) },
    bud: { ...defaultStylingConfig.bud, ...(partial.bud ?? {}) },
    cull: { ...defaultStylingConfig.cull, ...(partial.cull ?? {}) },
    projection: {
      ...defaultStylingConfig.projection,
      ...p,
      ...(typeof p.liefAngleDeg === "number" && Number.isFinite(p.liefAngleDeg)
        ? { liefRelativeAngle: (p.liefAngleDeg * Math.PI) / 180 } : {}),
      // Deep-merge the inner `ray` sub-object too.
      ray: { ...defaultStylingConfig.projection.ray, ...(p.ray ?? {}) },
    },
    body: { ...defaultStylingConfig.body, ...(partial.body ?? {}) },
    overrides: { ...defaultStylingConfig.overrides, ...(partial.overrides ?? {}) },
    stem: { ...defaultStylingConfig.stem, ...(partial.stem ?? {}) },
    frond: { ...defaultStylingConfig.frond, ...(partial.frond ?? {}) },
    background: { ...defaultStylingConfig.background, ...(partial.background ?? {}) },
    unfurl: { ...defaultStylingConfig.unfurl, ...(partial.unfurl ?? {}) },
    liefBlock: { ...defaultStylingConfig.liefBlock, ...(partial.liefBlock ?? {}) },
    agentGlow: { ...defaultStylingConfig.agentGlow, ...(partial.agentGlow ?? {}) },
    camera: { ...defaultStylingConfig.camera, ...(partial.camera ?? {}) },
    v2Stem: { ...defaultStylingConfig.v2Stem, ...knownV2Stem(partial.v2Stem) },
    wood: { ...defaultStylingConfig.wood, ...knownWood(partial.wood) },
    leaf: { ...defaultStylingConfig.leaf, ...knownLeaf(partial.leaf) },
    cursorLight: knownCursorLight(partial.cursorLight),
    pictures: { ...defaultStylingConfig.pictures, ...knownPictures(partial.pictures) },
    look: { ...defaultStylingConfig.look, ...(partial.look ?? {}) },
    atmosphere: { ...defaultStylingConfig.atmosphere, ...(partial.atmosphere ?? {}) },
    glass: { ...defaultStylingConfig.glass, ...(partial.glass ?? {}) },
    reader: { veil: knownVeil(partial.reader?.veil) },
    meristemLabelIncludeParent: partial.meristemLabelIncludeParent ?? defaultStylingConfig.meristemLabelIncludeParent,
    wrapWithFilenameRoot: partial.wrapWithFilenameRoot ?? defaultStylingConfig.wrapWithFilenameRoot,
    motionMode: partial.motionMode ?? defaultStylingConfig.motionMode,
    settleStyle: partial.settleStyle ?? defaultStylingConfig.settleStyle,
    initialLiefCull: partial.initialLiefCull ?? defaultStylingConfig.initialLiefCull,
    basalMag: partial.basalMag ?? defaultStylingConfig.basalMag,
    optimalSize: partial.optimalSize ?? defaultStylingConfig.optimalSize,
    liefOptimalSize: partial.liefOptimalSize ?? defaultStylingConfig.liefOptimalSize,
    bubbleWidth: partial.bubbleWidth ?? defaultStylingConfig.bubbleWidth,
    subtreeBoost: partial.subtreeBoost ?? defaultStylingConfig.subtreeBoost,
    subtreeBoostShape: partial.subtreeBoostShape ?? defaultStylingConfig.subtreeBoostShape,
    cursorMagnification: partial.cursorMagnification ?? defaultStylingConfig.cursorMagnification,
    liefMaxLift: partial.liefMaxLift ?? defaultStylingConfig.liefMaxLift,
    staggerBatchSize: partial.staggerBatchSize ?? defaultStylingConfig.staggerBatchSize,
    attentionPropagationDecay: partial.attentionPropagationDecay ?? defaultStylingConfig.attentionPropagationDecay,
    panelTheme: partial.panelTheme ?? defaultStylingConfig.panelTheme,
    selectionGlow: partial.selectionGlow ?? defaultStylingConfig.selectionGlow,
    selectionBorder: partial.selectionBorder ?? defaultStylingConfig.selectionBorder,
    fileLiefColor: partial.fileLiefColor ?? defaultStylingConfig.fileLiefColor,
    stemLightness: partial.stemLightness ?? defaultStylingConfig.stemLightness,
    liefBlockFill: partial.liefBlockFill ?? defaultStylingConfig.liefBlockFill,
    labelWeight: partial.labelWeight ?? defaultStylingConfig.labelWeight,
    dotGlyphRadiusEm: partial.dotGlyphRadiusEm ?? defaultStylingConfig.dotGlyphRadiusEm,
    labelStrokePx: partial.labelStrokePx ?? defaultStylingConfig.labelStrokePx,
    labelOutline: partial.labelOutline ?? defaultStylingConfig.labelOutline,
    labelDepthTint: partial.labelDepthTint ?? defaultStylingConfig.labelDepthTint,
    labelLayers: { ...defaultStylingConfig.labelLayers, ...partial.labelLayers },
    liefRuns: { ...defaultStylingConfig.liefRuns, ...partial.liefRuns },
  };
}

/** Parse a "#rrggbb" hex into [0..255, 0..255, 0..255]. */
export function parseHexColor(hex: string): [number, number, number] {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return [r || 0, g || 0, b || 0];
}
