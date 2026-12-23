import { expect, test } from "bun:test";
import {
  BRANCH_EMPHASIS_RANGE,
  DEFAULT_TEXT_SIZING,
  DEPTH_FALLOFF_RANGE,
  FOLDER_TEXT_RANGE,
  LIEF_TEXT_RANGE,
  mergeTextSizing,
  sizingKnobs,
  sizingStyling,
} from "../src/text-sizing.ts";
import { coralEngineConfig } from "../src/engine-config.ts";
import { CORAL_PALETTES, stylingForPalette } from "../src/theme.ts";

const RANGES = {
  folderText: FOLDER_TEXT_RANGE, liefText: LIEF_TEXT_RANGE,
  depthFalloff: DEPTH_FALLOFF_RANGE, branchEmphasis: BRANCH_EMPHASIS_RANGE,
} as const;
const KEYS = Object.keys(RANGES) as (keyof typeof RANGES)[];

test("defaults when nothing usable is saved", () => {
  for (const raw of [undefined, null, {}, "nonsense", { folderText: "big", liefText: NaN, depthFalloff: Infinity }]) {
    expect(mergeTextSizing(raw)).toEqual(DEFAULT_TEXT_SIZING);
  }
});

test("a saved value is kept, and clamped to its slider", () => {
  for (const k of KEYS) {
    const { min, max } = RANGES[k];
    expect(DEFAULT_TEXT_SIZING[k]).toBeGreaterThanOrEqual(min);
    expect(DEFAULT_TEXT_SIZING[k]).toBeLessThanOrEqual(max);
    const mid = (min + max) / 2;
    expect(mergeTextSizing({ [k]: mid })).toEqual({ ...DEFAULT_TEXT_SIZING, [k]: mid });
    expect(mergeTextSizing({ [k]: 1e6 })[k]).toBe(max);
    expect(mergeTextSizing({ [k]: -1e6 })[k]).toBe(min);
  }
});

// 0.2.0 saved its own sizes under other names and other meanings (a folder
// size of 70 there is not 70 px here): they must not be read as these.
test("0.2.0's saved sizes are not read", () => {
  expect(mergeTextSizing({ optimalSize: 110, liefOptimalSize: 40, attentionPropagationDecay: 0.9, subtreeBoost: 0.1 }))
    .toEqual(DEFAULT_TEXT_SIZING);
});

// The defaults are the app's look: untouched sliders change nothing.
test("at the defaults, every palette's own sizes stand", () => {
  for (const name of CORAL_PALETTES) {
    const base = stylingForPalette(name);
    const s = sizingStyling(DEFAULT_TEXT_SIZING, base);
    expect(s.leaf).toEqual(base.leaf!);
    expect(s.liefRuns).toEqual({ ...base.liefRuns!, fitScale: 1 });
  }
});

// The fault this replaced: the sliders set numbers the renderer never read.
test("each slider moves a number the renderer sizes names by", () => {
  const base = stylingForPalette("twilight");
  const at = (patch: object) => sizingStyling({ ...DEFAULT_TEXT_SIZING, ...patch }, base);
  expect(at({ folderText: 48 }).leaf).toMatchObject({ meristemTextCapPx: 48, meristemTextCapMinPx: 24 });
  expect(at({ depthFalloff: 0.8 }).leaf).toMatchObject({ meristemDepthFalloff: 0.8 });
  expect(at({ branchEmphasis: 0 }).leaf).toMatchObject({ meristemSizeWeight: 0 });
  const big = at({ liefText: 32 });
  expect(big.leaf).toMatchObject({ textCapPx: 32 });
  expect(big.liefRuns).toMatchObject({ fitScale: 2 });
});

test("a live change pushes the same numbers a mount starts from", () => {
  const sizing = { folderText: 40, liefText: 24, depthFalloff: 0.7, branchEmphasis: 0.5 };
  const k = sizingKnobs(sizing);
  const s = sizingStyling(sizing, stylingForPalette("twilight"));
  expect(k).toMatchObject({
    folderCapPx: s.leaf!.meristemTextCapPx, folderCapMinPx: s.leaf!.meristemTextCapMinPx,
    folderDepthFalloff: s.leaf!.meristemDepthFalloff, folderSizeWeight: s.leaf!.meristemSizeWeight,
    liefCapPx: s.leaf!.textCapPx, liefFitScale: s.liefRuns!.fitScale,
    optimalSize: s.optimalSize, liefOptimalSize: s.liefOptimalSize, liefMaxLift: s.liefMaxLift,
  });
});

// The user's knobs are the RENDERER's adaptive targets (text-sizing.ts); the
// engine config's own tuned defaults must keep layering over the library
// regardless of what the sizing settings do.

test("the plugin's tuned engine defaults still layer over the library", () => {
  const cfg = coralEngineConfig();
  expect(cfg.sizing.baseSize).toBe(40);
  expect(cfg.sizing.childScale).toBe(1);
  expect(cfg.angles.firstBranchAngle).toBe(68.75);
  expect(cfg.sort.default).toBe("newest-first");
});

test("the tuned clearance layers over the library too", () => {
  const cfg = coralEngineConfig();
  expect(cfg.clearance.branchBuffer).toBe(1.1);
  expect(cfg.clearance.childAxisGrowthBlockFactor).toBe(10);
  expect(cfg.clearance.meristemInFactor).toBe(0);
  expect(cfg.clearance.meristemOutFactor).toBe(0);
  // Untouched by the tuning — still the library's own value.
  expect(cfg.clearance.expansionEpsilonRatio).toBe(0.02);
});
