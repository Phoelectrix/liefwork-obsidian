import type { StemConfig } from "./styling.ts";
import type { FileType } from "./file-types.ts";

/** The selection glow's yellow (every palette's selectionGlow; the selected
 *  branch pulse's colour). */
export const SELECTION_GLOW_YELLOW = "#EEFF41";

/**
 * Named palettes — every COLOUR role of the shipped look, plus the weight that
 * rides with it (stem widths, label weight), so a theme is one object and the
 * geometry/LOD tuning is shared untouched.
 *
 *   • Meridian — the LOCKED dark default ([[Default Look]]). Its values here
 *     are the same literals `liefwork-defaults.ts` has always carried; the
 *     identity test in test/viewer/palettes.test.ts pins that.
 *   • Twilight · spectrum — the desktop default from 24 Oct 2026 to 8 Dec
 *     2026, and still the base styling the app's palettes are laid over: H§3
 *     of the coral's look handover, with eight file-type hues.
 *   • Twilight · dawn — the app's default palette since 8 Dec 2026 (the
 *     site's stem colours): Twilight with pale-blue wood and coral fronds.
 *   • Meltemi — the Cycladic light mode (28 Aug 2026). REFERENCE ONLY: it left
 *     the picker on 24 Oct 2026 and returns with the light-mode project.
 *
 * A palette is COLOUR; a theme (themes.ts) is FORM. `withLook` lays both over
 * a styling object.
 */
export interface Palette {
  /** Leaf fill / edge (leaf grammar). "" = each label's own colour. */
  leafFill: string;
  leafEdge: string;
  name: string;
  /** Field / page background (the ground). */
  background: string;
  /** The atmosphere's far end: the ground's radial gradient runs background → groundDeep. */
  groundDeep: string;
  /** One hue per file type (the lief's membrane, edge, icon and readout). */
  types: Record<FileType, string>;
  /** Branch stems. */
  stem: string;
  /** Lief (note) labels. */
  liefLabel: string;
  /** Meristem (branch) labels. */
  meristemLabel: string;
  /** Path-to-root highlight. */
  pathLabel: string;
  /** Connector rays (opacity stays with the base styling). */
  ray: string;
  /** Body mid-tone fill (off by default via body.baseOpacity 0). */
  bodyFill: string;
  /** The selection colour of the app's chrome (the sidebar's --lw-selection,
   *  app/src/chrome-tokens.ts). The coral no longer reads it: its selection is
   *  the glow (selectionGlow). */
  selectedLabel: string;
  /** The selection glow around the held lens's selected item (in its own
   *  shape, on the light canvas), and the border and edge of a selected item
   *  no held lens holds (no light overlay, or a second selected item). */
  selectionGlow: string;
  fileLief: string;
  /** The cursor light: names, lens, echoes and rays. Absent = the lief accent (styling.fileLiefColor). */
  light?: string;
  /** The cursor light's pool on the stems (laid over the wood at the glow's
   *  alpha, so its own hue decides what the wood shifts to). Absent = light. */
  stemLight?: string;
  liefBlockFill: string;
  panelTheme: "light" | "dark";
  labelWeight: string;
  dotGlyphRadiusEm: number;
  /** projection.lightOpacity — label alpha. Meridian's 0.95 softens light-on-
   *  dark; on whitewash the same alpha lightens dark text into grey. */
  lightOpacity: number;
  /** Same-colour stroke under full-tier text, screen px (see styling.ts). */
  labelStrokePx: number;
  /** A dark halo stroked under names (lief and folder), "" = none. */
  labelOutline: string;
  /** How far deep folder names lean toward meristemLabel (0 = none). */
  labelDepthTint: number;
  /** The membrane's alpha (the type hue) of the liefs that still have one: the
   *  old shapes and picture swatches (leaf.restOpacity). */
  membrane: { rest: number };
  /** A file lief's glass: its fill, at `opacity` (`selectedOpacity` selected). */
  glass: { color: string; opacity: number; selectedOpacity: number };
  /** projection.meristemLiftEm — the screen-space title lift. */
  meristemLiftEm: number;
  /** subtreeBoostShape — the attention curve's shape; tuned per theme (founder, 22 Sept 2026). */
  subtreeBoostShape: number;
  v2Stem: StemConfig;
  /** Frond pseudo-branch stem, envelope and label tints. */
  frond: { stem: string; leaf: string; text: string; ramp?: { rim: string; core: string } };
  /** The wood's band ramp: `rim` is the light outer band; `core` supplies the
   *  hue and chroma the bands drift toward (see `woodRamp`, which sets the
   *  lightness). A hue shift between the two gives a spectrum. */
  woodRamp: { rim: string; core: string };
  /** The wood's core darkening (wood.coreDarken: how much darker the last band
   *  is than the rim), when the palette has its own. withLook writes it, so it
   *  is look-owned like the ramp; absent = the wood styling's default
   *  (defaultWoodStyling.coreDarken). A host's styling, laid after the look,
   *  and a later edit in the settings panel win over it. */
  woodCoreDarken?: number;
}

export const meridian: Palette = {
  leafFill: "", leafEdge: "",
  name: "Meridian",
  background: "#080A0C", // Void
  groundDeep: "#000000", // the Void deepened to black for the atmosphere
  // Meridian's eight type hues: Twilight's, unchanged. Checked on 24 Oct 2026
  // against the Void: pale-ice text on each 30% membrane measures Lc 84.3-89.8
  // (floor 75), and the pairwise OKLab dE minimum is 0.062 (floor 0.05), so no
  // hue needed tuning. The darker ground only raises the contrast.
  types: {
    notes: "#EDEFF0", docs: "#B2CBF9", images: "#47E9FA", data: "#48F6B9",
    code: "#BFF442", audio: "#FAB08F", video: "#CFABF9", archives: "#BABCCE",
  },
  stem: "#8499B8", // Dusty Periwinkle
  liefLabel: "#EEF2F8", // Star White
  meristemLabel: "#E8B96A", // Amber Window
  pathLabel: "#A8B4BC", // Silver Facade
  ray: "#8499B8",
  bodyFill: "#2A3540", // Deep Slate
  // Peach Rose, brightened for contrast (24 Oct 2026): #BE7355 (Lc 38 on the
  // Void; the kit's #D4927A before that) -> #F2A78A (Lc 64.5), same OKLCH hue
  // (42 deg), lightness 0.63 -> 0.79. Labels need Lc 60.
  selectedLabel: "#F2A78A",
  selectionGlow: SELECTION_GLOW_YELLOW,
  fileLief: "#5ECFBE", // Iridescent Teal
  liefBlockFill: "rgba(238,242,248,0.62)",
  panelTheme: "dark",
  labelWeight: "400",
  dotGlyphRadiusEm: 0.25, // 0.15 → 0.25 (founder's tuning, 22 Sept 2026 — the Meridian un-lock)
  lightOpacity: 0.95,
  labelStrokePx: 0,
  labelOutline: "",
  labelDepthTint: 0,
  membrane: { rest: 0.3 },
  glass: { color: "#000000", opacity: 0.62, selectedOpacity: 0.8 }, // its groundDeep
  meristemLiftEm: 0.4, // 0 → 0.4 (22 Sept 2026): a screen-space title lift only; the rays are untouched
  subtreeBoostShape: 4.3, // 3.8 → 4.3 (founder, 22 Sept 2026): steeper attention curve, cleaner wide views — same as Meltemi
  v2Stem: { maxWidth: 5, minWidth: 1.5, tipOpacity: 0.35, subtreeExp: 2.75, minScreenPx: 1.75, maxScreenPx: 7 },
  // The frond wood ramp is Twilight's green, which Meridian always showed in
  // the app (inherited from the Twilight base styling). Written out (8 December
  // 2026) so that leaving the default Twilight · dawn for Meridian does not
  // keep dawn's coral ramp: a palette's frond ramp replaces the one before.
  frond: { stem: "#9DB89A", leaf: "#6E9E78", text: "#B5D1B1", ramp: { rim: "#B4EC6E", core: "#2F7D3A" } },
  woodRamp: { rim: "#A3B4CC", core: "#5E7396" }, // plain: dusty periwinkle, light to dark
};

export const meltemi: Palette = {
  leafFill: "", leafEdge: "",
  name: "Meltemi",
  background: "#F6F3EB", // sunlit whitewash, warm bone (L* 96)
  groundDeep: "#E4DFD0", // reference only (Meltemi is out of the picker)
  types: { // reference only: Meltemi gets its own type hues in the light-mode project
    notes: "#313D49", docs: "#2F5D9E", images: "#0E7C86", data: "#1E7F5C",
    code: "#5C7A12", audio: "#B2542B", video: "#7B4FA8", archives: "#6B6F85",
  },
  stem: "#5A4A34", // hillside ochre × bougainvillea trunk (L* 33) — width carries the trunk, colour the earth
  liefLabel: "#313D49", // whitewash under an archway (L* 25)
  meristemLabel: "#06192F", // the sea at the cliff base — crushed-shadow Aegean (L* 10)
  pathLabel: "#8A6A2E", // sunlit stone — the one lit thing (L* 47)
  ray: "#313D49",
  bodyFill: "#313D49",
  selectedLabel: "#B01F7D", // the blossom
  selectionGlow: SELECTION_GLOW_YELLOW,
  fileLief: "#8E3A22", // dark terracotta — pots, roof tiles (L* 34); a hue apart from every other mark (the foliage green was a value-neighbour of the slate, retired 28 Aug)
  liefBlockFill: "rgba(49,61,73,0.62)",
  panelTheme: "light",
  labelWeight: "400", // 600 → 400 (founder's tuning, 22 Sept 2026): the stroke carries the presence, not the weight
  dotGlyphRadiusEm: 0.42, // 0.15 em dots vanished on whitewash (28 Aug); 0.24 → 0.42 tuned 22 Sept
  lightOpacity: 1, // no alpha on a bright field — 0.95 read as grey on small text (founder, 10 Sept)
  labelOutline: "",
  labelDepthTint: 0,
  membrane: { rest: 0.3 },
  glass: { color: "#E4DFD0", opacity: 0.62, selectedOpacity: 0.8 }, // its groundDeep (reference only)
  labelStrokePx: 0.6, // hairline under the glyphs: the weight anti-aliasing eats at 8–12 px (0.5 → 0.6, 22 Sept)
  meristemLiftEm: 0.4, // screen-space lift — the one that holds on zoom-out (1.5 → 0.4, 22 Sept)
  subtreeBoostShape: 4.3, // a steeper attention curve — tuned here first, then adopted by Meridian too (22 Sept)
  v2Stem: { maxWidth: 6, minWidth: 2, tipOpacity: 0.35, subtreeExp: 2.75, minScreenPx: 2, maxScreenPx: 7 },
  frond: { stem: "#7C9F78", leaf: "#A7C8A2", text: "#4A7350" },
  woodRamp: { rim: "#8A7656", core: "#4A3A20" }, // ochre bark, light to dark
};

const TWILIGHT_TYPES: Record<FileType, string> = {
  // Electric blue (founder, 11 Nov 2026: blue over teal, brighter than royal
  // #2E62C9, which sat too close to the ground): OKLCH(0.58 0.19 255).
  notes: "#0278E7", docs: "#0278E7",
  data: "#218A45", // green, OKLCH(0.56 0.14 150)
  images: "#AD36A7", video: "#8A3DB8", audio: "#B94082", // magenta, purple, rose
  code: "#768B09", // olive lime, OKLCH(0.60 0.14 120)
  archives: "#66728A", // slate, OKLCH(0.55 0.04 265)
};

/** Twilight · spectrum: the desktop default until 8 December 2026 (now
 *  Twilight · dawn), still the desktop styling's base. Role values are H§3 verbatim,
 *  except the type hues, the white names and the selection (11 Nov 2026). */
export const twilight: Palette = {
  leafFill: "", leafEdge: "",
  name: "Twilight · spectrum",
  background: "#16203C", // ground
  groundDeep: "#090D23",
  // Saturated mid-tone type hues under white names (founder's review, 11 Nov
  // 2026: the pale membranes read as washed-out grey). Three families:
  // documents (notes + docs) electric blue, data green, media (images, video,
  // audio) magenta to purple; code and archives stay apart. White text on
  // each, at the 0.75 membrane over the ground, measures APCA Lc 83-93 (floor 75).
  types: TWILIGHT_TYPES,
  stem: "#7B93BE",
  liefLabel: "#FFFFFF", // white names on the membranes (was pale ice #ECF3FA)
  meristemLabel: "#F4CE89", // amber: the tint deep folder names take (labelDepthTint)
  pathLabel: "#B9C9DB",
  ray: "#6AC9CA", // teal, at full opacity, so lief rays read (founder, 17 Nov 2026; was the stem periwinkle #7B93BE)
  bodyFill: "#2A3540",
  // Orange (was magenta #FF98CA, which media files now use). White text on it
  // at the selected membrane measures APCA Lc 85.
  selectedLabel: "#D44F13",
  selectionGlow: SELECTION_GLOW_YELLOW,
  fileLief: "#47E9FA",
  liefBlockFill: "rgba(236,243,250,0.62)",
  panelTheme: "dark",
  labelWeight: "400",
  dotGlyphRadiusEm: 0.25,
  lightOpacity: 1, // full white (0.95 read as off-white, founder 11 Nov 2026)
  labelStrokePx: 0,
  labelOutline: "", // no halo: tried and dropped (founder, 11 Nov 2026: "it doesn't help")
  labelDepthTint: 0.85, // deep folder names lean amber, so they part from the periwinkle stems
  membrane: { rest: 0.75 }, // was 0.30 for pale hues
  glass: { color: "#0B1128", opacity: 0.62, selectedOpacity: 0.8 },
  meristemLiftEm: 0.4,
  subtreeBoostShape: 4.3,
  v2Stem: { maxWidth: 5, minWidth: 1.5, tipOpacity: 0.35, subtreeExp: 2.75, minScreenPx: 1.75, maxScreenPx: 7 },
  // Fronds in leaf green, well apart from the teal rays and the periwinkle
  // wood (founder, 18 November 2026: "quite clearly different from that of
  // the branch… in the green part of the spectrum"). Was sage #7BB9B0 / #449080 / white.
  frond: { stem: "#A6E35F", leaf: "#3E8F3A", text: "#C9F29A", ramp: { rim: "#B4EC6E", core: "#2F7D3A" } },
  woodRamp: { rim: "#9DB4DC", core: "#7A55C4" }, // spectrum: periwinkle rim drifting to violet
};

/** Twilight · dawn: Twilight with a pale-blue wood and no core darkening, and
 *  coral fronds on electric-blue leaves (3 December 2026). The app's default
 *  palette since 8 December 2026 (DEFAULT_PALETTE, themes.ts). Frond names (#F7F8FA) on the leaf (#0278E7) measure WCAG 4.08:1,
 *  APCA Lc 70 (Twilight's own frond: 3.21:1, Lc 56). */
export const twilightDawn: Palette = {
  ...twilight,
  name: "Twilight · dawn",
  stem: "#A9D4F5",
  frond: { stem: "#FF8A78", leaf: "#0278E7", text: "#F7F8FA", ramp: { rim: "#FFB9AA", core: "#E85A4D" } },
  woodRamp: { rim: "#AFD3F2", core: "#5B95CC" }, // pale rim, deeper blue centre
  woodCoreDarken: 0, // the bands keep the rim's lightness
};

export type PaletteName = "twilight" | "meridian" | "twilight-dawn";

/** The palettes the app offers, in picker order (a host names one by its key).
 *  Meltemi stays exported above as reference values only. */
export const PICKER_PALETTES: Record<PaletteName, Palette> = { twilight, meridian, "twilight-dawn": twilightDawn };

