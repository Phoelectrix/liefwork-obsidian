/**
 * Adjustable coral text sizing — a FREE accessibility feature (decision closed
 * 7 July 2026: not Pro-gated). Four controls, persisted in plugin data under
 * `display`, shown in Settings and in the coral's "Aa" panel.
 *
 * Since 0.3.0 the coral is drawn by the app's renderer in leaf mode, which
 * sizes names its own way (vendored viewer/src/sizing/composition.ts and
 * lief-fit.ts), so these set ITS numbers. 0.2.0's (optimalSize,
 * liefOptimalSize, attentionPropagationDecay, subtreeBoost) no longer reach a
 * drawn name there; saved ones are left in data.json, unread.
 *   • folderText — the largest a folder's name is drawn (px), for the heaviest
 *     folder in view; the lightest takes half.
 *   • liefText — the size a file's name grows to (px). A name is as big as the
 *     room beside its neighbours allows, up to that, so this scales the room's
 *     answer too: the control works at every zoom, and above the default names
 *     may overlap.
 *   • depthFalloff — how much of its size each level down keeps (1 = all).
 *   • branchEmphasis — how far a folder's weight alone keeps its name large
 *     (0 = depth alone decides).
 * Defaults = the shipped look.
 */
import { defaultStylingConfig, desktopStyling, type SizingKnobs, type StylingConfig } from "./app-engine.ts";
import { pluginDefaultStyling } from "./plugin-default-styling.ts";

export interface TextSizingSettings {
  folderText: number;
  liefText: number;
  depthFalloff: number;
  branchEmphasis: number;
}

const look = desktopStyling();
const leaf = look.leaf ?? defaultStylingConfig.leaf;

export const DEFAULT_TEXT_SIZING: TextSizingSettings = {
  folderText: leaf.meristemTextCapPx,
  liefText: leaf.textCapPx,
  depthFalloff: leaf.meristemDepthFalloff,
  branchEmphasis: leaf.meristemSizeWeight,
};

/** Slider bounds for the settings tab + on-coral overlay — also the clamp
 *  range for persisted values, so a hand-edited data.json can't push the
 *  renderer into absurdity. */
export const FOLDER_TEXT_RANGE = { min: 12, max: 60, step: 1 } as const;
export const LIEF_TEXT_RANGE = { min: 8, max: 40, step: 1 } as const;
export const DEPTH_FALLOFF_RANGE = { min: 0.1, max: 1, step: 0.05 } as const;
export const BRANCH_EMPHASIS_RANGE = { min: 0, max: 2, step: 0.05 } as const;

/** The controls as the renderer's own numbers: what a live change pushes
 *  (mount.setSizingKnobs), and what a mount starts from (sizingStyling). */
export function sizingKnobs(s: TextSizingSettings): SizingKnobs {
  const liefScale = s.liefText / DEFAULT_TEXT_SIZING.liefText;
  return {
    folderCapPx: s.folderText,
    folderCapMinPx: s.folderText * (leaf.meristemTextCapMinPx / leaf.meristemTextCapPx),
    folderDepthFalloff: s.depthFalloff,
    folderSizeWeight: s.branchEmphasis,
    liefCapPx: s.liefText,
    liefFitScale: liefScale,
    // Still read for a hovered file and for a file outside any run.
    optimalSize: pluginDefaultStyling.optimalSize,
    attentionPropagationDecay: pluginDefaultStyling.attentionPropagationDecay,
    subtreeBoost: pluginDefaultStyling.subtreeBoost,
    liefOptimalSize: pluginDefaultStyling.liefOptimalSize * liefScale,
    liefMaxLift: pluginDefaultStyling.liefMaxLift * liefScale,
  };
}

/** The same, laid over a look's styling at mount. */
export function sizingStyling(s: TextSizingSettings, base: Partial<StylingConfig>): Partial<StylingConfig> {
  const k = sizingKnobs(s);
  return {
    optimalSize: k.optimalSize,
    attentionPropagationDecay: k.attentionPropagationDecay,
    subtreeBoost: k.subtreeBoost,
    liefOptimalSize: k.liefOptimalSize,
    liefMaxLift: k.liefMaxLift!,
    leaf: {
      ...(base.leaf ?? defaultStylingConfig.leaf),
      meristemTextCapPx: k.folderCapPx!,
      meristemTextCapMinPx: k.folderCapMinPx!,
      meristemDepthFalloff: k.folderDepthFalloff!,
      meristemSizeWeight: k.folderSizeWeight!,
      textCapPx: k.liefCapPx!,
    },
    liefRuns: { ...(base.liefRuns ?? defaultStylingConfig.liefRuns), fitScale: k.liefFitScale! },
  };
}

function clampOr(v: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(range.max, Math.max(range.min, v));
}

/** Typed merge of the persisted (untrusted) blob over the defaults — absent or
 *  malformed values fall back to the default; out-of-range numbers clamp. */
export function mergeTextSizing(raw: unknown): TextSizingSettings {
  const r = (raw ?? {}) as Partial<Record<keyof TextSizingSettings, unknown>>;
  const d = DEFAULT_TEXT_SIZING;
  return {
    folderText: clampOr(r.folderText, FOLDER_TEXT_RANGE, d.folderText),
    liefText: clampOr(r.liefText, LIEF_TEXT_RANGE, d.liefText),
    depthFalloff: clampOr(r.depthFalloff, DEPTH_FALLOFF_RANGE, d.depthFalloff),
    branchEmphasis: clampOr(r.branchEmphasis, BRANCH_EMPHASIS_RANGE, d.branchEmphasis),
  };
}
