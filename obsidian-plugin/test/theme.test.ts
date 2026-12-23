import { test, expect } from "bun:test";
import {
  resolvePalette, togglePalette, stylingForPalette, mountStyling, legacyThemeOf, CORAL_PALETTES,
  LENS_BACKDROP
} from "../src/theme.ts";
import {
  meridian, meltemi, twilightDawn, desktopStyling, withLook, THEMES, liefworkStylingDefaults, defaultStylingConfig,
} from "../src/app-engine.ts";
import { DEFAULT_TEXT_SIZING } from "../src/text-sizing.ts";

// The founder (15 December 2026): "for this update we should make the switch to
// the Twilight palette as it is in the app as default with the existing
// meridian and meltemi available as options in the settings."

test("resolvePalette: Twilight by default, a saved palette wins, a saved light theme keeps Meltemi", () => {
  expect(resolvePalette({})).toBe("twilight");
  expect(resolvePalette({ theme: "dark" })).toBe("twilight"); // the switch: 0.2.0's dark moves to Twilight
  expect(resolvePalette({ theme: "light" })).toBe("meltemi");
  expect(resolvePalette({ palette: "meridian" })).toBe("meridian");
  expect(resolvePalette({ palette: "meridian", theme: "light" })).toBe("meridian");
  expect(resolvePalette({ palette: "garbage", theme: "light" })).toBe("meltemi");
  expect(resolvePalette({ palette: "garbage" })).toBe("twilight");
});

test("togglePalette: the light/dark command moves between Meltemi and Twilight", () => {
  expect(togglePalette("twilight")).toBe("meltemi");
  expect(togglePalette("meridian")).toBe("meltemi");
  expect(togglePalette("meltemi")).toBe("twilight");
});

test("legacyThemeOf: the old theme key still says light for Meltemi, so a step back to 0.2.0 keeps it", () => {
  expect(legacyThemeOf("meltemi")).toBe("light");
  expect(legacyThemeOf("twilight")).toBe("dark");
  expect(legacyThemeOf("meridian")).toBe("dark");
});

// The look is the app's: its desktop styling with the palette laid over it by
// its own withLook (Organic form), exactly as the app's settings store does.
// Only the camera stays the plugin's (click and selection behaviour, not look).
test("Twilight is the app's own look, the camera kept the plugin's", () => {
  const app = withLook(desktopStyling(), THEMES.organic, twilightDawn);
  expect(stylingForPalette("twilight")).toEqual({ ...app, camera: liefworkStylingDefaults.camera });
});

// The founder (19 December 2026): "the colors in Meridian have been largely
// lost - let's restore the original palette we had there". 0.2.0's values.
test("Meridian wears 0.2.0's colours", () => {
  const s = stylingForPalette("meridian");
  expect(s.background?.color).toBe("#080A0C");
  expect(s.stem?.color).toBe("#8499B8");
  expect(s.projection?.light).toBe("#E8B96A"); // the nearest branch names
  expect(s.projection?.meristemLight).toBe("#E8B96A");
  expect(s.frond?.text).toBe("#E8B96A");
  expect(s.leaf?.fileTextColor).toBe("#EEF2F8");
  // File types: Twilight's hues in every look (founder, 23 December 2026).
  expect(s.look?.fileTypes).toEqual(twilightDawn.types);
  expect(s.selectionGlow).toBe("#BE7355");
  expect(s.cursorLight?.branchPulseSelectedColor).toBe("#BE7355");
  expect(s.frond?.ramp).toEqual(meridian.woodRamp);
});

// The two causes of the founder's 15 December report.
test("folder names are thinned by the app's label layers (no crowding at wide zoom)", () => {
  for (const name of CORAL_PALETTES) {
    const s = stylingForPalette(name);
    expect(s.labelLayers?.enabled).toBe(true);
    expect(s.leaf?.meristemTextFloorPx).toBe(6);
  }
});

test("the coral carries its palette's colour: file-type hues, fronds, wood, rays", () => {
  const s = stylingForPalette("twilight");
  expect(s.look?.fileTypes).toEqual(twilightDawn.types);
  expect(s.frond?.stem).toBe("#FF8A78"); // coral pink
  expect(s.wood?.ramp).toEqual(twilightDawn.woodRamp);
  expect(s.projection?.ray?.stroke).toBe(twilightDawn.ray);
  expect(s.leaf?.restOpacity).toBe(twilightDawn.membrane.rest);
});

// Meltemi is out of the app's picker, so two light-mode fixes stay the
// plugin's: the renderer names files in white (white on cream) and glows
// neon yellow round a selection (~1:1 on cream). Meltemi names files in its
// lief label colour, and a selection has a thin dark edge and no glow.
test("Meltemi is the app's look in Meltemi's colours, with its two light-mode fixes", () => {
  const s = stylingForPalette("meltemi");
  // Obsidian's light background, and Twilight's file hues (founder, 23 December 2026).
  expect(s.background?.color).toBe("#FFFFFF");
  // Documents teal (founder, 23 December 2026); the rest Twilight's.
  expect(s.look?.fileTypes).toEqual({ ...twilightDawn.types, notes: "#0E7C86", docs: "#0E7C86" });
  expect(s.panelTheme).toBe("light");
  expect(s.atmosphere?.ground).toBe("#FFFFFF");
  expect(s.atmosphere?.groundDeep).toBe("#FFFFFF");
  expect(s.atmosphere?.haze).toBe(false);
  expect(s.atmosphere?.vignette).toBe(false);
  expect(s.wood?.ramp).toEqual(meltemi.woodRamp);
  expect(s.leaf?.fileTextColor).toBe(meltemi.liefLabel);
  expect(s.selectionGlow).toBe("#16203C");
  expect(s.cursorLight?.selectedGlowBlurEm).toBe(0);
});

// The Organic form's scanlines are a faint texture on navy but read as heavy
// stripes on Meltemi's cream (headless render, 16 December 2026). Off for
// Meltemi only; the dark palettes keep the app's atmosphere as is.
test("Meltemi draws no scanlines; the dark palettes keep the app's", () => {
  expect(stylingForPalette("meltemi").atmosphere?.scanlines).toBe(false);
  expect(stylingForPalette("twilight").atmosphere?.scanlines).toBe(THEMES.organic.atmosphere.scanlines);
});

// The app's renderer turned agent pips off by default; the plugin has always
// shown them. The seed badge (item 11, founder 16 Dec) is on in the plugin;
// the app's engine draws it only when asked (plugin/engine-0.3.0).
test("mountStyling keeps the agent orb and pips on (and the seed-badge flag)", () => {
  for (const name of CORAL_PALETTES) {
    const s = mountStyling(name, DEFAULT_TEXT_SIZING);
    expect(s.agentGlow?.orb).toBe(true);
    expect(s.agentGlow?.pips).toBe(true);
    expect(s.agentGlow?.seedBadges).toBe(true);
  }
});

test("mountStyling lays the text sizing over the palette", () => {
  const sizing = { ...DEFAULT_TEXT_SIZING, liefText: 30 };
  const s = mountStyling("meltemi", sizing);
  expect(s.leaf?.textCapPx).toBe(30);
  expect(s.leaf?.fileTextColor).toBe(meltemi.liefLabel); // the palette's own leaf stands
  expect(s.cursorLight?.lensBackdrop).toBe(LENS_BACKDROP);
  expect(s.background?.color).toBe("#FFFFFF");
  expect(s.labelLayers?.enabled).toBe(true);
});

// The app's atmosphere comes with its look: the ground runs from the palette's
// background to its deep end (no longer flat, as 0.2.0's was).
test("mountStyling keeps the app's atmosphere, in the palette's own ground", () => {
  const s = mountStyling("twilight", DEFAULT_TEXT_SIZING);
  expect(s.atmosphere?.ground).toBe(twilightDawn.background);
  expect(s.atmosphere?.groundDeep).toBe(twilightDawn.groundDeep);
});

// Item 1 (founder, 16 Dec): the side copies beside a magnified name ("echoes")
// are off by default; the "Add label razzle dazzle" setting brings them back.
test("mountStyling: no label echoes unless razzle dazzle is on", () => {
  for (const name of CORAL_PALETTES) {
    const off = mountStyling(name, DEFAULT_TEXT_SIZING);
    expect(off.cursorLight?.echoCountFolder).toBe(0);
    expect(off.cursorLight?.echoCountLief).toBe(0);
    const on = mountStyling(name, DEFAULT_TEXT_SIZING, { labelEchoes: true });
    const base = stylingForPalette(name).cursorLight ?? defaultStylingConfig.cursorLight;
    expect(on.cursorLight?.echoCountFolder).toBe(base.echoCountFolder);
    expect(on.cursorLight?.echoCountLief).toBe(base.echoCountLief);
    expect(on.cursorLight?.echoCountFolder).toBeGreaterThan(0);
    // The rest of the light is the palette's own either way.
    expect(off.cursorLight?.lensGapPx).toBe(on.cursorLight?.lensGapPx);
  }
});
