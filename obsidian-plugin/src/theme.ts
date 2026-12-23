import {
  defaultStylingConfig, desktopStyling, liefworkStylingDefaults, meridian, meltemi, THEMES, twilightDawn, withLook,
  type Palette, type StylingConfig,
} from "./app-engine.ts";
import { sizingStyling, type TextSizingSettings } from "./text-sizing.ts";

/** The coral's colour palette (founder, 15 December 2026: "make the switch to
 *  the Twilight palette as it is in the app as default with the existing
 *  meridian and meltemi available as options"). Twilight is the app's default,
 *  Twilight · dawn; Meridian is 0.2.0's night look; Meltemi the Cycladic light
 *  mode. */
export type CoralPalette = "twilight" | "meridian" | "meltemi";

/** Settings order. */
export const CORAL_PALETTES: readonly CoralPalette[] = ["twilight", "meridian", "meltemi"];

/** Meridian in 0.2.0's colours (founder, 19 December 2026: "let's restore the
 *  original palette we had there"): amber names, periwinkle wood throughout,
 *  and the Peach Rose selection. Its file types take Twilight's hues
 *  (founder, 23 December 2026), like Meltemi's. */
const PEACH_ROSE = "#BE7355";
const originalMeridian: Palette = {
  ...meridian,
  // Every look colours file types as Twilight does (founder, 23 December
  // 2026): magenta for pictures in one look is magenta in all three.
  types: { ...twilightDawn.types },
  selectedLabel: PEACH_ROSE,
  selectionGlow: PEACH_ROSE,
  frond: { stem: meridian.stem, leaf: meridian.bodyFill, text: meridian.meristemLabel, ramp: { ...meridian.woodRamp } },
};

/** Meltemi on Obsidian's own light background, plain white, with Twilight's
 *  file-type hues (founder, 23 December 2026), so a file keeps its colour
 *  whichever look is on. */
export const MELTEMI_BACKGROUND = "#FFFFFF";
/** Meltemi's documents, notes and docs alike: the deep teal its pictures had
 *  before the switch (founder, 23 December 2026), in place of Twilight's
 *  electric blue. Every other file type keeps Twilight's hue. */
export const MELTEMI_DOCUMENTS = "#0E7C86";
const pluginMeltemi: Palette = {
  ...meltemi, background: MELTEMI_BACKGROUND, groundDeep: MELTEMI_BACKGROUND,
  types: { ...twilightDawn.types, notes: MELTEMI_DOCUMENTS, docs: MELTEMI_DOCUMENTS },
};

const PALETTES: Record<CoralPalette, Palette> = { twilight: twilightDawn, meridian: originalMeridian, meltemi: pluginMeltemi };

function isPalette(x: unknown): x is CoralPalette {
  return typeof x === "string" && (CORAL_PALETTES as readonly string[]).includes(x);
}

/** Saved data → palette. A saved palette wins. Otherwise 0.2.0's `theme`: a
 *  user who chose light keeps Meltemi, and everyone else moves to Twilight
 *  (the switch, for this update). */
export function resolvePalette(data: { palette?: unknown; theme?: unknown }): CoralPalette {
  if (isPalette(data.palette)) return data.palette;
  return data.theme === "light" ? "meltemi" : "twilight";
}

/** The "Toggle light/dark coral" command: Meltemi ↔ Twilight. */
export function togglePalette(p: CoralPalette): CoralPalette {
  return p === "meltemi" ? "twilight" : "meltemi";
}

/** The old `theme` key, written beside `palette` so a step back to 0.2.0
 *  still finds light mode where the user left it. */
export function legacyThemeOf(p: CoralPalette): "dark" | "light" {
  return p === "meltemi" ? "light" : "dark";
}

/** Meltemi's selected cover and edge: the renderer's own dark cover. */
const MELTEMI_SELECTED = "#16203C";

/** The plugin's camera: how clicks, double-clicks and selection move the
 *  view stay as in 0.2.0 (the app's desktop camera selects at once and frames
 *  branches its own way; that is behaviour, not look). */
const pluginCamera = liefworkStylingDefaults.camera;

/** The styling a palette mounts with: the app's own look, its desktop styling
 *  with the palette laid over it by the app's withLook in the Organic form,
 *  as the app's settings store does. That brings the label layers (folder
 *  names thinned by depth and screen size, none under 6 px), the leaf
 *  grammar, the file-type hues, the fronds, the wood and the atmosphere.
 *  Meltemi, out of the app's picker, keeps the plugin's light-mode fixes:
 *  files named in its lief label colour (the renderer's white is white on
 *  cream), no glow round a selection (below), and no scanlines. Meridian
 *  keeps 0.2.0's amber branch names. */
export function stylingForPalette(name: CoralPalette): Partial<StylingConfig> {
  const p = PALETTES[name];
  const s = { ...withLook(desktopStyling(), THEMES.organic, p), camera: pluginCamera };
  const light = { ...defaultStylingConfig.cursorLight, ...(s.cursorLight ?? {}) };
  if (name === "meridian") {
    return {
      ...s,
      // The renderer draws the nearest branch names in `light`; files have their own colour.
      projection: { ...s.projection, light: p.meristemLabel } as StylingConfig["projection"],
      leaf: { ...s.leaf, fileTextColor: p.liefLabel } as StylingConfig["leaf"],
      stem: { ...s.stem, color: p.stem },
      cursorLight: { ...light, branchPulseSelectedColor: p.selectionGlow },
    };
  }
  if (p.panelTheme !== "light") return s;
  return {
    ...s,
    leaf: { ...s.leaf, fileTextColor: p.liefLabel } as StylingConfig["leaf"],
    // No glow round a selected item (founder, 19 December 2026: "lose the
    // magenta glow"): its dark cover marks it. The thin dark edge left in the
    // glow's place is what marks a selected picture, which has no cover.
    selectionGlow: MELTEMI_SELECTED,
    cursorLight: { ...light, selectedInk: MELTEMI_SELECTED, selectedGlowGrowEm: 0.1, selectedGlowBlurEm: 0 },
    // The Organic form's scanlines: a faint texture on navy, heavy stripes on
    // white. No haze or vignette either: Meltemi is Obsidian's plain white
    // (founder, 23 December 2026), not parchment with a darkened edge.
    atmosphere: { ...s.atmosphere, scanlines: false, haze: false, vignette: false } as StylingConfig["atmosphere"],
  };
}

/** The styling a coral mounts with: the palette's look, the user's text
 *  sizing, and a plate under a magnified folder name. The agent orb and pips are pinned on (the plugin has
 *  always shown them). Seed badges stay opted into, though the app's renderer
 *  at the pin draws none (setSeedBadges is a no-op there). */
/** Mount-time choices that are styling, not tree shape (a change remounts). */
export interface MountLook {
  /** "Add label razzle dazzle": the faint copies (echoes) beside a magnified
   *  name. Off by default (founder, 16 December 2026). */
  labelEchoes?: boolean;
}

/** How far a magnified folder name's plate hides the names behind it: quieted,
 *  not gone (founder, 19 December 2026). */
export const LENS_BACKDROP = 0.75;

export function mountStyling(
  name: CoralPalette,
  sizing: TextSizingSettings,
  look: MountLook = {},
): Partial<StylingConfig> {
  const base = stylingForPalette(name);
  const light = { ...defaultStylingConfig.cursorLight, ...(base.cursorLight ?? {}), lensBackdrop: LENS_BACKDROP };
  return {
    ...base,
    ...sizingStyling(sizing, base),
    agentGlow: { ...defaultStylingConfig.agentGlow, ...(base.agentGlow ?? {}), orb: true, pips: true, seedBadges: true },
    // The pinned engine has no echoes switch of its own; zero copies per side is off.
    cursorLight: look.labelEchoes === true ? light : { ...light, echoCountFolder: 0, echoCountLief: 0 },
  };
}
