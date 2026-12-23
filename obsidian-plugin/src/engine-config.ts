/**
 * The engine (layout) config a coral build runs with — extracted from
 * plant-view's buildPlant so it's a pure, testable function. Layers the
 * plugin's tuned engine defaults (from the Liefwork-coral bundle, see
 * plugin-default-styling.ts) over the library defaults.
 */

import { defaultEngineConfig, defaultFrondConfig, defaultWoodConfig, type EngineConfig, type WoodConfig } from "./app-engine.ts";
import type { EngineKnobs } from "./app-engine.ts";
import { pluginDefaultEngineConfig } from "./plugin-default-styling.ts";
import { DEFAULT_BRANCH_ANGLE, ORGANIC_ANGLES, type CoralStyle } from "./style.ts";
import { BRANCH_SORT_KEYS, type BranchSort } from "./branch-sort.ts";

/** The dev panel's engine knobs, read off a config (seeds the sliders). */
export function engineKnobsOf(cfg: EngineConfig): EngineKnobs {
  return {
    branchBuffer: cfg.clearance.branchBuffer,
    childScale: cfg.sizing.childScale,
    firstBranchAngle: cfg.angles.firstBranchAngle,
    angleDecay: cfg.angles.angleDecay,
    minBranchAngle: cfg.angles.minBranchAngle ?? 0,
    childAxisGrowthBlockFactor: cfg.clearance.childAxisGrowthBlockFactor,
    meristemInFactor: cfg.clearance.meristemInFactor,
    meristemOutFactor: cfg.clearance.meristemOutFactor,
  };
}

/** A COPY of `cfg` with a sparse knob override laid over it — the plugin's
 *  dev-panel engine group (10 Sept 2026): session-only, never persisted, the
 *  shipped tuning untouched. `{}` returns the config unchanged in value. */
export function applyEngineKnobs(cfg: EngineConfig, k: Partial<EngineKnobs>): EngineConfig {
  const out = structuredClone(cfg);
  if (k.branchBuffer !== undefined) out.clearance.branchBuffer = k.branchBuffer;
  if (k.childScale !== undefined) out.sizing.childScale = k.childScale;
  if (k.firstBranchAngle !== undefined) out.angles.firstBranchAngle = k.firstBranchAngle;
  if (k.angleDecay !== undefined) out.angles.angleDecay = k.angleDecay;
  if (k.minBranchAngle !== undefined) out.angles.minBranchAngle = k.minBranchAngle;
  if (k.childAxisGrowthBlockFactor !== undefined) out.clearance.childAxisGrowthBlockFactor = k.childAxisGrowthBlockFactor;
  if (k.meristemInFactor !== undefined) out.clearance.meristemInFactor = k.meristemInFactor;
  if (k.meristemOutFactor !== undefined) out.clearance.meristemOutFactor = k.meristemOutFactor;
  return out;
}

/** Woodblocks: the desktop app's Leonardo widths, at the pin's values
 *  (liefwork-desktop viewer/src/desktop-config.ts): count twigs, no petering
 *  off, tip 0.7 of the short side, Leonardo power 1.5. Fronds stay off in the
 *  plugin, so the frond weights keep the library's defaults. Tune here, never
 *  in vendor/. */
export const PLUGIN_WOOD: WoodConfig = {
  ...defaultWoodConfig,
  enabled: true,
  countTwigs: true,
  fade: 1,
  tipRatio: 0.7,
  exponent: 1.5,
};

/** The engine config for a branching style (style.ts). Default is the shipped
 *  tuning exactly; organic lays ORGANIC_ANGLES over its `angles` block. */
/** Frond folding (item 3): a big folder's files fold into fronds, small
 *  pseudo-branches, instead of one long run of liefs. The app's settings at the
 *  pin (liefwork-desktop viewer/src/desktop-config.ts: even taper, lead-in 1/φ,
 *  buffer 1.1), departing at the plugin's own branch angle; the frond stems'
 *  girth as the app's. Off unless the "Fold big folders" setting is on. */
export function withFronds(cfg: EngineConfig): EngineConfig {
  const out = structuredClone(cfg);
  out.frond = {
    ...defaultFrondConfig, enabled: true, taper: "even", leadIn: 0.618, buffer: 1.1,
    angleDeg: out.angles.firstBranchAngle,
  };
  out.wood = { ...(out.wood ?? PLUGIN_WOOD), frondWeight: 0.382, frondTipShare: 0.618, frondMaxShare: 0.85 };
  return out;
}

export function coralEngineConfig(style: CoralStyle = "default", sort: BranchSort = "date", fronds = false): EngineConfig {
  const cfg = structuredClone(defaultEngineConfig);
  // Layer the plugin's tuned engine defaults (from the Liefwork-coral bundle)
  // over the library defaults. Sort names are tip-relative: "newest-first" =
  // ascending createdAt = newest closest to the meristem TIP (folders, lacking
  // createdAt, tie stably near the base). The coral grows at its tips.
  const e = pluginDefaultEngineConfig;
  cfg.sizing = { ...cfg.sizing, ...e.sizing };
  cfg.angles = { ...cfg.angles, ...e.angles, firstBranchAngle: DEFAULT_BRANCH_ANGLE, ...(style === "organic" ? ORGANIC_ANGLES : {}) };
  cfg.clearance = { ...cfg.clearance, ...e.clearance };
  cfg.curve = {
    ...cfg.curve,
    ...e.curve,
    boughParams: { ...cfg.curve.boughParams, ...e.curve?.boughParams },
  };
  // Liefs at the tip of every branch (item 2, the founder, 16 Dec 2026):
  // sub-branches first toward the base, then the liefs, each group in the
  // sort's own order, "otherwise liefs get lost on big branches". As the app.
  cfg.sort = { ...cfg.sort, ...e.sort, liefsLast: true, default: BRANCH_SORT_KEYS[sort] };
  // The notes' own order, named, so a frond is labelled by its dates ("Mar 3 –
  // Apr 9") rather than by note numbers: for Date and Size this is the order
  // they already had (oldest at the base). Name keeps A at the tip, which no
  // file key gives, so its fronds stay numbered.
  if (sort !== "name") cfg.sort.files = "created";
  cfg.wood = { ...PLUGIN_WOOD };
  if (fronds) return withFronds(cfg);
  // The user's text-sizing knobs are deliberately NOT baked into the engine
  // here: the viewer's adaptive normalizer (computeTargetScreenPx) lifts
  // labels toward fixed screen-px targets, so a world-level (engine-baked)
  // multiplier is absorbed and never reaches the pixels. The plugin instead
  // delivers them as the RENDERER's own numbers (mount.setSizingKnobs, and
  // the styling a mount starts from — see text-sizing.ts). The
  // engine's own textScale/textContrast params stay at their identity default
  // (1/1) for other hosts/tests that use them.
  return cfg;
}
