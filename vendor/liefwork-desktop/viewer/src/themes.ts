import { liftLightness } from "./oklch.ts";
import { defaultWoodStyling, type StylingConfig } from "./styling.ts";
import type { Palette, PaletteName } from "./palettes.ts";
import type { LeafStyling } from "./leaf.ts";
import type { IconStyle } from "./lief-icons.ts";

/**
 * Themes are FORM (the file lief's shape, typeface, icons, glow, envelope,
 * atmosphere layers); palettes (palettes.ts) are COLOUR. `withLook` resolves
 * the pair onto a styling object, so the renderer reads one resolved look and
 * a new variation needs no code. Spec 2026-10-24 §4; presets are H§2 with
 * Appendix A's rulings.
 */
export interface Theme {
  name: string;
  fileLief: LeafStyling["shape"];
  typeface: "system" | "din";
  icons: boolean;
  /** The icon set: the familiar one, or the line one. */
  iconStyle: IconStyle;
  glow: boolean;
  envelope: "glass-spectrum";
  envelopeDominant: boolean;
  atmosphere: { haze: boolean; vignette: boolean; scanlines: boolean; strength: number };
  defaultPalette: PaletteName;
  /** Fork flare of the wood (0 = clean joint … 1 = full web); `withLook` writes `wood.flare`. */
  woodFlare: number;
}

export type ThemeName = "organic" | "retro";

/** A variation of a named theme: its base plus the keys it changes. */
export type Variation = { extends: ThemeName; overrides: Partial<Theme> };

export const organic: Theme = {
  name: "Organic",
  fileLief: "pill", typeface: "system",
  icons: true, iconStyle: "familiar",
  glow: false, envelope: "glass-spectrum", envelopeDominant: true,
  atmosphere: { haze: true, vignette: true, scanlines: true, strength: 1 },
  defaultPalette: "twilight-dawn",
  woodFlare: 0.8, // flares generously (Claude's guess, for the founder to tune)
};

export const retro: Theme = {
  name: "Retro",
  fileLief: "parallelogram", typeface: "din",
  icons: true, iconStyle: "line",
  glow: true, envelope: "glass-spectrum", envelopeDominant: true,
  atmosphere: { haze: true, vignette: true, scanlines: true, strength: 1 },
  defaultPalette: "twilight-dawn",
  woodFlare: 0, // meets cleanly and angularly
};

export const THEMES: Record<ThemeName, Theme> = { organic, retro };

/** The desktop app's default theme. */
export const DEFAULT_THEME: ThemeName = "organic";

/** The desktop app's default palette: Twilight · dawn, the site's stem colours,
 *  pale-blue wood and coral fronds (founder, 8 December 2026: "the same stem
 *  colors as the [site] - pale blue and coral as opposed to periwinkle and
 *  green"). Was Twilight · spectrum, which the picker still offers. The
 *  desktop styling (desktopStyling) stays the Organic x Twilight base the
 *  palettes are laid over. */
export const DEFAULT_PALETTE: PaletteName = "twilight-dawn";

/** A theme name as stored (a preset, a setting): anything but "retro" (a
 *  removed theme, an unknown one, none) is Organic. */
export function themeOrDefault(name: string | undefined): ThemeName {
  return name === "retro" ? "retro" : "organic";
}

export function resolveTheme(t: Theme | Variation): Theme {
  if (!("extends" in t)) return t;
  return { ...THEMES[t.extends], ...t.overrides, atmosphere: { ...THEMES[t.extends].atmosphere, ...(t.overrides.atmosphere ?? {}) } };
}

/** The stem colour a palette gives at a lightness lift (dark palettes lift; light ones keep theirs). */
export function stemColor(p: Palette, lift: number): string {
  return p.panelTheme === "light" ? p.stem : liftLightness(p.stem, lift);
}

/** Lay a theme (form) and a palette (colour) over a styling object (the shipped
 *  defaults or any partial carrying the same sub-objects). Returns a new
 *  object; the base is untouched. Idempotent. Owned (overwritten) keys: the
 *  palette's colour roles, v2Stem, wood.flare, wood.ramp, wood.coreDarken (the palette's, else
 *  the wood styling's default), the cursor light's two colours and frond (palette roles, so a palette change
 *  resets stem px and frond tints), leaf shape/opacity keys, glass, look, atmosphere.
 *  stemLightness is read, never written. */
export function withLook<T extends Partial<StylingConfig>>(base: T, theme: Theme, p: Palette): T {
  const proj = base.projection ?? ({} as NonNullable<T["projection"]>);
  return {
    ...base,
    background: { ...(base.background ?? {}), color: p.background },
    stem: { ...(base.stem ?? {}), color: stemColor(p, base.stemLightness ?? 0.06) },
    body: { ...(base.body ?? {}), fill: p.bodyFill },
    projection: {
      ...proj,
      light: p.liefLabel,
      meristemLight: p.meristemLabel,
      pathLight: p.pathLabel,
      meristemLiftEm: p.meristemLiftEm,
      lightOpacity: p.lightOpacity,
      ray: { ...(proj.ray ?? {}), stroke: p.ray },
    },
    v2Stem: { ...(base.v2Stem ?? {}), ...p.v2Stem },
    wood: {
      ...(base.wood ?? {}), flare: theme.woodFlare, ramp: { ...p.woodRamp },
      // Look-owned like the ramp, so leaving a palette that sets it (Twilight ·
      // dawn's 0) gives the default back. Whatever is laid after the look (a
      // host's styling, a panel edit) wins.
      coreDarken: p.woodCoreDarken ?? defaultWoodStyling.coreDarken,
    } as StylingConfig["wood"],
    frond: { ...(base.frond ?? {}), ...p.frond },
    leaf: {
      ...(base.leaf ?? {}),
      fill: p.leafFill,
      edge: p.leafEdge,
      shape: theme.fileLief,
      // The old shapes and picture swatches: the body underlayer, the type
      // hue's membrane (the palette's; 0.30 for pale hues) and the edge at 0.9
      // (spec 2026-10-24 §5, §6.2). A file lief is glass instead (below).
      bodyOpacity: 0.8,
      restOpacity: p.membrane.rest,
      edgeOpacity: 0.9,
    } as StylingConfig["leaf"],
    glass: { ...p.glass },
    cursorLight: {
      ...(base.cursorLight ?? {}),
      lightColor: p.light ?? "", // "" = the lief accent, so a host's own fileLiefColor still lights
      stemLightColor: p.stemLight ?? "", // "" = lightColor
    } as StylingConfig["cursorLight"],
    selectionGlow: p.selectionGlow,
    fileLiefColor: p.fileLief,
    liefBlockFill: p.liefBlockFill,
    labelWeight: p.labelWeight,
    dotGlyphRadiusEm: p.dotGlyphRadiusEm,
    labelStrokePx: p.labelStrokePx,
    labelOutline: p.labelOutline,
    labelDepthTint: p.labelDepthTint,
    subtreeBoostShape: p.subtreeBoostShape,
    panelTheme: p.panelTheme,
    look: {
      fileTypes: { ...p.types },
      typeface: theme.typeface,
      icons: theme.icons,
      iconStyle: theme.iconStyle,
      readout: false, // the lens sets it (picture and file liefs on the lens alone)
      glow: theme.glow,
      envelope: theme.envelope,
      envelopeDominant: theme.envelopeDominant,
    },
    atmosphere: { ...theme.atmosphere, ground: p.background, groundDeep: p.groundDeep, hazeColor: p.pathLabel },
  };
}
