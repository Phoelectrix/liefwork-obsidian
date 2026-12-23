// The desktop app's engine configuration. Mirrors the plugin's
// `coralEngineConfig("default")` layering (library defaults ← shipped Liefwork
// tuning) and adds the desktop sort rules from spec §4.2 as amended by the
// leaf-grammar spec §5 (size order).
import { defaultEngineConfig, defaultWoodConfig, type EngineConfig } from "../../src/library/index.ts";
import { defaultFrondConfig } from "../../src/library/frond.ts";
import { liefworkEngineDefaults as e, liefworkStylingDefaults } from "./liefwork-defaults.ts";
import { defaultCursorLightStyling, defaultStylingConfig, type StylingConfig } from "./styling.ts";
import { defaultLayerConfig, LAYER_FADE_MS } from "./label-layers.ts";
import { desktopLeafStyling } from "./leaf.ts";
import { organic, withLook } from "./themes.ts";
import { twilight } from "./palettes.ts";

export function desktopEngineConfig(): EngineConfig {
  const cfg = structuredClone(defaultEngineConfig);
  cfg.sizing = {
    ...cfg.sizing,
    ...e.sizing,
    // The founder's PROVISIONAL taper values (7 October 2026, from the
    // spike/log-runs experiments) — "not gospel", to be tuned in the app. With
    // both tapers on, the 19,659-item vault reads as structure at the fit view.
    //   share taper: a child holding more than 28% of its parent's subtree is
    //   tapered by (0.28 / share)^0.5, compounding down the tree (strength
    //   0.2 → 0.5, founder 13 October 2026, once the depth taper went to 1);
    compressStrength: 0.5,
    compressShare: 0.28,
    //   depth taper: 1 = none (founder, 13 October 2026, was 0.62). Blocks are
    //   one size across the structure, except giants compressed by the share
    //   taper; stems still thicken with subtree size (stem-width.ts).
    childScale: 1,
  };
  // One fixed angle for every branch (founder, 8 December 2026): 68.75° with
  // no decay (angleDecay 1), so every sibling at every depth departs at
  // 68.75°, and the fronds too (frond.angleDeg below: "Fronds should also be
  // at 68.75"). Was 69° decaying by 0.95 per sibling, floored at 55° (11
  // November 2026), with fronds at that floor. The floor is off (0): with
  // decay 1 it touched no real branch, and fixed-angle fronds depart at the
  // floor whenever it is above 0 (angle.ts). The key stays for the dev panel
  // (V 0.1 #16).
  cfg.angles = { ...cfg.angles, ...e.angles, firstBranchAngle: 68.75, angleDecay: 1, minBranchAngle: 0 };
  cfg.clearance = { ...cfg.clearance, ...e.clearance };
  cfg.curve = {
    ...cfg.curve,
    ...e.curve,
    boughParams: { ...cfg.curve.boughParams, ...e.curve?.boughParams },
  };
  cfg.sort = { ...cfg.sort, ...e.sort, default: "largest-at-base", liefsLast: true, files: "created" };
  // The frond (Plan 7 Stage B1): on in the app — falling caps (the founder's
  // pick at the first look, 13 Oct 2026), Fixed (68.75°, the branches' angle,
  // founder 8 December 2026; was the 55° floor, 42° before it), no frond tapers. Always a
  // COMPLETE FrondConfig so a dev-panel edit never leaves a partial object.
  // SPIKE (17 November 2026): the pyramid frond, to judge by eye; "caps" was the default.
  // Pseudo-stems stay straight: the gentle frond curve (8 December 2026) is a
  // trial, switched in the dev panel (Fronds: Frond curve, Frond bend).
  cfg.frond = { ...defaultFrondConfig, enabled: true, taper: "even", leadIn: 0.618, buffer: 1.1, angleDeg: 68.75 };
  // The wood (woodblocks): Leonardo widths, on in the app. Plain tree maths
  // (founder, 27 Oct): count twigs, no petering off. Tip width 0.7 × short side
  // and a Leonardo power of 1.5: thinner stems (founder, 3 December 2026; was
  // 1 and 1.6 from 3 November 2026).
  // Fronds count too, a pseudo-branch at 1/φ² of a twig (founder, 18 November
  // 2026: frond stems need girth, and a big frond's folder must carry it).
  cfg.wood = { ...defaultWoodConfig, enabled: true, countTwigs: true, fade: 1, tipRatio: 0.7, exponent: 1.5, frondWeight: 0.382,
    // Pseudo-branches always thinner than the thinnest real branch (founder,
    // 18 November 2026): from 1/φ of a tip, never past 0.85 of one.
    frondTipShare: 0.618, frondMaxShare: 0.85 };
  return cfg;
}

/** The desktop app's styling overrides: the shipped Liefwork look with
 *  layered labels and the leaf grammar on, in the base look (Organic x Twilight · spectrum)
 *  that every palette is laid over. The app's default palette is Twilight · dawn
 *  (DEFAULT_PALETTE, themes.ts, founder 8 December 2026), laid over this base.
 *  The app opens in DEFAULT_THEME (themes.ts), laid over this base by the settings store. */
export function desktopStyling(): Partial<StylingConfig> {
  return withLook<Partial<StylingConfig>>({
    ...(liefworkStylingDefaults as Partial<StylingConfig>),
    labelLayers: { enabled: true, ...defaultLayerConfig, fadeMs: LAYER_FADE_MS },
    // Agent tints rest still (a per-frame pulse holds a huge folder at 1 to 4 fps);
    // the host pulses one branch on demand. Pips on: a later task draws them.
    agentGlow: { ...defaultStylingConfig.agentGlow, orb: true, pips: true, pulse: false },
    // One lief angle and distance for every lief (founder, 16 November 2026):
    // no fan across a branch's liefs. The angle is tunable (Stems and rays).
    projection: {
      ...(liefworkStylingDefaults.projection ?? defaultStylingConfig.projection), liefFanRange: 0, liefAngleDeg: 90,
      // Rays at full opacity so they read (founder, 17 November 2026; the colour is the palette's).
      ray: { ...(liefworkStylingDefaults.projection ?? defaultStylingConfig.projection).ray, opacity: 1 },
    },
    // Files fill from a 2 px pitch, about where single liefs become discernible
    // (founder, 22 October 2026: "even earlier"), and are fully in by 8 px.
    // The reference fit on (founder, 8 December 2026: "the larger liefs look
    // good with minimal overlaps at the starting reference angle so let's flip
    // it on both in the site and app"): every run's liefs are sized as if its
    // branch stood at 21.25° from horizontal, held at the reading size until
    // its own fit catches up (lief-fit referenceFitPx). On here, for the app
    // and the page (mountGardens), not in the library default (styling.ts),
    // so other mounts keep it off. The frond curve stays straight
    // (desktopEngineConfig) until the founder's beta testing.
    liefRuns: { ...defaultStylingConfig.liefRuns, fillPitchPx: 2, fadeBandPx: 6, referenceFit: true, referenceFitDeg: 21.25 },
    // Folder names below 6 px are not drawn, so deep folders stay unlabelled
    // until zoom promotes them (founder, 3 November 2026).
    leaf: { ...desktopLeafStyling, meristemTextFloorPx: 6 },
    // Pseudo-stems stay drawn at every zoom (founder, 18 November 2026).
    // The green background was dropped (founder, 18 November 2026: distracting,
    // and too omnipresent close up to tell frond from branch); the setting stays.
    frond: { ...defaultStylingConfig.frond, backdrop: 0, stemFloor: 1, hull: true, hullMargin: 0.5, hullBase: 0.382 },
    // The cursor light (founder, 22 October 2026: teal, continuous, one stencil).
    cursorLight: {
      ...defaultCursorLightStyling, enabled: true,
      // A smallest and a largest lens (founder, 24 November 2026, replacing the
      // one size of 17 November): an item too small to see is shown at 18 px,
      // one drawn larger at twice its size, up to 36 px; anything larger is
      // already readable and left as is. Held lenses follow the same rule.
      // About 30% larger (founder, 3 December 2026; was 14 and 28).
      lensFloorPx: 18, lensFactor: 2, lensCeilingPx: 36,
      // Pulses run a hovered or selected folder's branch (founder, 26
      // November 2026: "running the whole time … a gentle pulse").
      branchPulse: true,
    }, // on again (founder, 24 Oct): the cursor explores the coral and reveals culled labels
    // A hovered picture has a smallest size too, as the text lens (founder,
    // 24 November 2026): 160 px for one too small to see, twice its size as it
    // grows, up to 320 px.
    pictures: { ...defaultStylingConfig.pictures, lensPx: 420, lensMinPx: 210, lensFactor: 2 },
    // A double-clicked branch fits its bounds to 75 % of the window's
    // limiting side (Explorer refinements, 26 November 2026; was 1.08, V 0.1
    // #7). frameFolder (search picks, the Explorer's reveal) keeps its own pad.
    camera: { ...(liefworkStylingDefaults.camera ?? defaultStylingConfig.camera), branchFitPad: 1 / 0.75, liveMotion: true, settleFadeMs: 120, selectAtOnce: true },
  }, organic, twilight);
}

/** The desktop app's canvas bitmap: a 1.25× overscan margin at standard
 *  density. WebKit (the app's webview) paints canvas pixels slowly; the default
 *  2× overscan at Retina density (12.7 million pixels for a 1040×760 coral)
 *  stalled zooms for 1–8 s on the founder's 2015 MacBook, this setting for
 *  under ~0.7 s (v0.2 profiling, 8 October 2026). */
export const desktopCanvasQuality = { overscan: 1.25, dprCap: 1 } as const;
