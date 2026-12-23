// Paints leaf-mode labels: the liefs. Items arrive in paint order, lowest
// priority first, so a more important label's lief lies over what it collides
// with ("behind, not removed", spec 2026-10-24 §7.3).
//
// A file lief (the pill or the Retro frame; spec 2026-11-19 "The lief",
// "Zooming out"; mock-up 3 `panel`) paints, in order:
//   1. the petiole, from the ray end to its near edge;
//   2. (Retro) the outer glow, GLOW_PX × the border width wide at GLOW_OPACITY,
//      in the plain hue, under the glass (mock-up 3: only its outer half shows);
//   3. the glass: styling.glass.color at its opacity (selectedOpacity selected);
//   4. the border: borderColorOf(hue), opaque, borderWidthPx(px) wide;
//      selected, selectionColorOf (and no Retro glow);
//   5. the icon and the name at the ladder's text weight (from 4 px, fading in
//      over 1 px), the dots at its dot weight in the name's colour; the readout
//      on the lens only.
// Text-less file liefs batch: one path per (hue, border-width step, alpha
// step), traced once and painted glow (Retro), glass, border; then the dots.
//
// Picture liefs and their swatches keep their own path: the body underlayer
// (the ground at bodyOpacity), the type hue's membrane, the edge. A folder is
// text only: no lief, no edge, no petiole, no dots.
import { mixHex } from "./oklch.ts";
import { concealFill, LIEF_MIN_PX, labelTextBox, ladderText, leafLadder, leaflessLabel, leafPlacement, leafTextView, membraneOpacity, shownReadout, textCapFor, traceLeaf, labelLines, type Box, type Leaf, type LabelLike, type LabelMeasure, type LeafStyling, type MeasureLine, type PictureLeaf } from "./leaf.ts";
import { LABEL_CHAR_WIDTH_EM, LABEL_LINE_HEIGHT } from "./label-text.ts";
import { labelFontOf, labelFontSpec } from "./fonts.ts";
import { RETRO_READOUT_EM, RETRO_READOUT_LINE_EM, type ParallelogramLeaf } from "./leaf-retro.ts";
import type { PillLeaf } from "./leaf-pill.ts";
import { iconKindOf, paintIcon, type IconSprites } from "./lief-icons.ts";
import type { LabelParams } from "./skeleton-canvas.ts";
import type { PictureSource } from "./pictures.ts";
import type { StylingConfig } from "./styling.ts";
import { layoutPips, layoutSeedBadge, type NameEnd, type Pip } from "./agent-pips.ts";

export interface LeafLabel {
  lp: LabelParams;
  /** The label's one weight (the cascade's, via its decision) — the paint order's
   *  third key. */
  weight: number;
  /** Screen TEXT anchor (CSS px): ray end + the leaf placement's (textDx,
   *  textDy), lift + layer moves applied. */
  sx: number; sy: number;
  /** Screen ray end (CSS px, lift + layer moves applied) — the petiole's start. */
  rayEndX: number; rayEndY: number;
  /** Unit screen vector node → ray end — the petiole leaves along it. */
  rayUx: number; rayUy: number;
  /** The block's ray stroke width on screen (CSS px), as the ray pass draws
   *  it: max(rp.w · scale, MIN_RAY_SCREEN_PX). The petiole matches it. */
  rayWidthPx: number;
  /** The ray pass's alpha factor for this block (fade × run fill; no
   *  lightOpacity) — the petiole strokes at ray.opacity × rayAlpha. */
  rayAlpha: number;
  /** Quantised text px (capped) — a leafless label's text size. */
  fontPx: number;
  /** Continuous size (capped). */
  px: number;
  /** Combined label alpha (lightOpacity × fades × run fill × agent pulse). */
  alpha: number;
  /** TEXT colour: pale ice (an agent tint or a frond's text colour applied). */
  color: string;
  /** false → no text: placement covered it completely (textAlpha 0). */
  textAllowed: boolean;
  /** The placement's text alpha (spec §7.3): the text fades as the liefs of
   *  higher-priority labels cover it. Absent = 1. Scales the name and readout. */
  textAlpha?: number;
  /** Styled selected (the skeleton's styledSelected: the held lens's own
   *  item only once past the lens; before that it is drawn as any other and
   *  the lens marks it). A file lief's border (a picture's or a swatch's edge)
   *  takes selectionColorOf, its glass selectedOpacity; its icon and readout
   *  keep their colours. A selected file lief always paints in order (never
   *  batched); a selected swatch stays batched, in a batch of its own. */
  selected: boolean;
  /** The item the selected held lens holds: styled selected, its border is
   *  white (styling.selectionBorder). Absent, a selected item's border is the
   *  selection glow's colour (no held lens marks it). */
  lensHeld?: true;
  /** Selected, big or not (the renderer's pinning): never culled under
   *  LIEF_MIN_PX, and a text-less file lief paints in order (never batched),
   *  so the label pass's paint order puts it last, on top. */
  pinned?: true;
  /** A picture lief (its placement's shape): paints under text liefs. */
  picture?: boolean;
  /** A folder on the path from the root to a selection: its lief takes
   *  pathLight (handover §5). */
  onPath?: boolean;
  /** Culled by the placement (spec §1): a folder that drew too little to keep
   *  its label draws nothing (a folder has no mark). `px` stays the real size
   *  (the lens magnifies from it). */
  culled?: boolean;
  /** The lens's item (light-projection.ts): a picture lief lays out at the
   *  lens size with its name band (look.lens) and prints its name there. */
  lens?: boolean;
}

export interface PaintOptions {
  /** THE text-width source (label-measure-cache.ts), shared with layout and hit. */
  measure: LabelMeasure;
  /** Icon sprites (absent → icons are drawn as vectors). */
  icons?: IconSprites | undefined;
  dpr?: number;
  /** A media lief's picture box at px (the renderer's picOf): a box → the
   *  lief is its picture; null or undefined → the text lief. Absent → text liefs. */
  pic?: ((lp: LabelLike, px: number) => { w: number; h: number } | null | undefined) | undefined;
  /** The host's pictures: a picture lief's bitmap (asked at its long side × dpr). */
  pictures?: PictureSource | undefined;
  /** Paths over the bitmap budget (not asked as pictures, spec §4.7): unless a
   *  bitmap is held, a swatch, not the loading membrane. */
  overflow?: ReadonlySet<string> | undefined;
  /** Agent pips (agent-pips.ts) past a folder's name, painted right after the
   *  name at its text alpha. `of`: the folder's colours and its label alpha
   *  without the agent pulse (undefined → no pips); `drawn`: each row painted
   *  at PIP_HIT_MIN_ALPHA or more (a fainter one is drawn but not clickable),
   *  with the name's painted text box, in this context's px. Absent → no pips
   *  (the lens and the light pass none). */
  pips?: {
    of(it: LeafLabel): { colors: readonly string[]; alpha: number } | undefined;
    drawn(it: LeafLabel, pips: Pip[], name: Box): void;
  } | undefined;
  /** The seed badge (styling agentGlow.seedBadges): whether a folder is a
   *  seeded coral root, marked by a hollow ring in the first slot past its
   *  name, the pips then starting one slot further out. Absent → no badges. */
  badge?: { has(it: LeafLabel): boolean } | undefined;
  /** The wood-over-labels preview (styling wood.overLabels): called once, after
   *  every unpinned item is painted and before the first pinned one (or at the
   *  end), with the context's state as it was; the pips of the items before it
   *  are held back and painted right after it, so they stay over what it paints.
   *  Absent → one paint order, as always. */
  beforePinned?: (() => void) | undefined;
}

export interface PaintCounts { leaves: number; texts: number; dots: number; icons: number; readouts: number }

const ALPHA_STEPS = 32;
const stepIndex = (a: number): number => Math.round(Math.min(1, Math.max(0, a)) * ALPHA_STEPS);

export { LIEF_MIN_PX };
/** A picture's edge width (and its swatch's). */
export const LIEF_EDGE_PX = 1;
/** The Retro glow: a second, wide stroke under the edge (no blur). */
export const GLOW_PX = 3.5;
export const GLOW_OPACITY = 0.22;
/** The readout text alpha (of the label alpha), in the hue. */
export const READOUT_OPACITY = 0.85;

/** A file lief: the pill or the Retro frame (glass, border, icon, name, dots). */
export type FileLief = PillLeaf | ParallelogramLeaf;
export const isFileLief = (leaf: Leaf): leaf is FileLief => leaf.shape === "pill" || leaf.shape === "parallelogram";

/** A file lief's border colour: its type hue mixed 28% toward white (sRGB),
 *  so it reads on the dark ground. Anything but a hex comes back as given. */
const BORDER_WHITE = 0.28;
const borderMemo = new Map<string, string>();
export function borderColorOf(hue: string): string {
  let c = borderMemo.get(hue);
  if (c === undefined) {
    if (borderMemo.size > 64) borderMemo.clear();
    c = hue.startsWith("#") ? mixHex("#FFFFFF", hue, BORDER_WHITE) : hue;
    borderMemo.set(hue, c);
  }
  return c;
}

/** A file lief's border width: 1 px from 5 px names, thinning below with the lief. */
export function borderWidthPx(px: number): number {
  return px >= 5 ? 1 : Math.max(0.35, px / 5);
}
/** Batched border widths are quantised to this many steps per px (0.05 px)... */
const BORDER_WIDTH_STEPS = 20;
/** ...and below this lief px (borders 0.35 to 0.6 px) to 0.1 px: fewer stroke batches. */
const COARSE_BORDER_BELOW_PX = 3;
/** A batched lief's border width step (in 1 / BORDER_WIDTH_STEPS px). */
export function borderWidthStep(px: number): number {
  const w = borderWidthPx(px);
  return px < COARSE_BORDER_BELOW_PX ? 2 * Math.round(w * BORDER_WIDTH_STEPS / 2) : Math.round(w * BORDER_WIDTH_STEPS);
}

/** On-screen size driving the ladder and leaf geometry: continuous (never
 *  quantised, never floored at 1 — leaves shrink to nothing), capped at the
 *  kind's text cap (textCapFor, graded for a folder by its weight, the top
 *  when hovered; a file's grows with its target at deep zoom:
 *  leaf.deepGrowShare). A selected label is sized as any other. */
export function leafPx(
  targetPx: number, s: LeafStyling, kind: "lief" | "meristem", weight?: number, attention?: number,
): number {
  return Math.min(targetPx, textCapFor(kind, s, weight, attention, targetPx));
}

/** The size a label's name is drawn at: a lief's continuous px (its leaf is
 *  fitted to it), down to the quarter pixel so fonts repeat; a leafless label's
 *  quantised fontPx. */
export function nameFontPx(it: Pick<LeafLabel, "px" | "fontPx">, hasLeaf: boolean): number {
  // Rounded DOWN: the drawn text never outgrows the lief measured at px.
  return hasLeaf ? Math.max(0.25, Math.floor(it.px * 4) / 4) : it.fontPx;
}

/** A lief's hue (a file lief's border, icon, readout and glow derive from it;
 *  a picture's membrane and edge take it; spec 2026-10-24 §5): a folder's
 *  amber (pathLight on the selected path, frond.stem for a frond's folder); a
 *  file's type hue. Selection does not change it (a selected lief's border is
 *  selectionBorder; its icon and readout keep their colours). */
export function liefHue(it: Pick<LeafLabel, "lp" | "onPath">, styling: StylingConfig): string {
  const lp = it.lp;
  if (lp.kind === "meristem") return lp.frond ? styling.frond.stem : it.onPath ? styling.projection.pathLight : lp.color;
  const types = styling.look.fileTypes;
  return styling.leaf.fill || types[lp.fileType ?? "notes"] || types.notes;
}

/** Below this lief px a line's dots are drawn as one white line (spec: permitted for speed). */
export const DOT_LINE_BELOW_PX = 1.5;

/** One dot (a square, so a batch is one path of rects) per character of each
 *  line, spaces skipped, LABEL_CHAR_WIDTH_EM apart, on the centre of the
 *  line's x-height. A file lief's dots run left to right from its name slot,
 *  one centred in each character's cell (the slot is that wide at the dot
 *  stage). */
function drawDots(ctx: CanvasRenderingContext2D, it: LeafLabel, leaf: FileLief, dotRadiusEm: number): number {
  const lp = leafTextView(it.lp);
  const lines = labelLines(lp);
  const lineH = it.px * LABEL_LINE_HEIGHT;
  const r = it.px * dotRadiusEm;
  const cw = it.px * LABEL_CHAR_WIDTH_EM;
  const yStart = lp.anchorV === "top" ? it.sy : lp.anchorV === "bottom" ? it.sy - (lines.length - 1) * lineH : it.sy - ((lines.length - 1) * lineH) / 2;
  let n = 0;
  const asLine = it.px < DOT_LINE_BELOW_PX;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    const y = yStart + li * lineH - it.px * 0.3; // centre of the x-height
    const x0 = it.sx + leaf.bx + leaf.slots.nameX + cw / 2;
    if (asLine) {
      // Below DOT_LINE_BELOW_PX the dots of a line read as one: one rect of the dots' height from the first to the last.
      let a = 0, b = line.length - 1;
      while (a <= b && line[a] === " ") a++;
      while (b >= a && line[b] === " ") b--;
      if (a > b) continue;
      ctx.rect(x0 + a * cw - r, y - r, (b - a) * cw + 2 * r, 2 * r);
      n++;
      continue;
    }
    for (let ci = 0; ci < line.length; ci++) {
      if (line[ci] === " ") continue;
      const cx = x0 + ci * cw;
      ctx.rect(cx - r, y - r, 2 * r, 2 * r);
      n++;
    }
  }
  return n;
}

/** The petiole (R1): a cubic from the ray end P0 to the leaf base P3, leaving
 *  along the ray (C1 = P0 + rayDir · len/2) and arriving along the leaf's
 *  axis (C2 = P3 − axisDir · len/2). */
function tracePetiole(ctx: CanvasRenderingContext2D, it: LeafLabel, leaf: Leaf, len: number): void {
  const x0 = it.rayEndX, y0 = it.rayEndY;
  const x3 = it.sx + leaf.bx, y3 = it.sy + leaf.by;
  const h = len / 2;
  ctx.moveTo(x0, y0);
  ctx.bezierCurveTo(x0 + it.rayUx * h, y0 + it.rayUy * h, x3 - leaf.dir * h, y3, x3, y3);
}

/** The petiole's length: ray end to leaf base. 0 (none) when petioleEm is 0,
 *  and for a centred label (no base on the ray). The Retro frame's petiole
 *  bridges its RETRO_START_EM gap. */
function petioleLen(it: LeafLabel, leaf: Leaf, s: LeafStyling): number {
  if (!(s.petioleEm > 0) || it.lp.anchorH === "center") return 0;
  const len = Math.hypot(it.sx + leaf.bx - it.rayEndX, it.sy + leaf.by - it.rayEndY);
  return len > 1e-6 ? len : 0;
}
/** Petiole batch key radix (widths in ¼ px stay below it). */
const PETIOLE_K = 1 << 20;

/** The name halo (labelOutline): its stroke width as a share of the font px,
 *  capped, and the font px it starts at. */
const OUTLINE_EM = 0.24, OUTLINE_MAX_PX = 4, OUTLINE_FROM_PX = 7;

/** A file lief's name lines are held to the widths its lief was sized for:
 *  each line's measured width at the lief's px (fillLeafText's maxW). */
export function nameFit(m: MeasureLine, px: number): (line: string) => number {
  return (line) => m(line, px);
}

/** Paint a label's text lines with the leaf-mode layout: middle-anchored on
 *  the leaf's axis when it has a leaf, its own anchoring when leafless. The
 *  caller sets font, globalAlpha, fillStyle and strokeStyle. Shared by the
 *  label pass, the light overlay and the lens sprites, so all three agree.
 *  `maxW` (a lief's name): each line's width in its lief, which the line is
 *  never drawn wider than. The lief is sized from widths measured at
 *  MEASURE_REF_PX and scaled, but the system face spaces small sizes wider
 *  (its optical sizes: about 12% at 10 px, 18% at 6 px), so unchecked a name
 *  would run past its glass and over its icon. */
export function fillLeafText(
  ctx: CanvasRenderingContext2D, lp: LabelLike, hasLeaf: boolean,
  fontPx: number, x: number, y: number, strokePx: number, outline = "", maxW?: (line: string) => number,
): void {
  const v = hasLeaf ? leafTextView(lp) : lp;
  const lines = labelLines(v);
  const fill = (t: string, ty: number): void => { if (maxW) ctx.fillText(t, x, ty, maxW(t)); else ctx.fillText(t, x, ty); };
  const stroke = (t: string, ty: number): void => { if (maxW) ctx.strokeText(t, x, ty, maxW(t)); else ctx.strokeText(t, x, ty); };
  const lineH = fontPx * LABEL_LINE_HEIGHT;
  ctx.textAlign = v.anchorH === "center" ? "center" : v.anchorH === "right" ? "right" : "left";
  ctx.textBaseline = "alphabetic";
  const yStart = v.anchorV === "top" ? y : v.anchorV === "bottom" ? y - (lines.length - 1) * lineH : y - ((lines.length - 1) * lineH) / 2;
  // The halo: half its width shows outside the glyphs. Only at readable
  // sizes, where it parts the name from the membrane and stems behind it.
  const haloPx = outline && fontPx >= OUTLINE_FROM_PX ? Math.min(OUTLINE_MAX_PX, fontPx * OUTLINE_EM) : 0;
  if (haloPx > 0) {
    const prev = ctx.strokeStyle;
    ctx.strokeStyle = outline; ctx.lineWidth = haloPx; ctx.lineJoin = "round";
    for (let li = 0; li < lines.length; li++) stroke(lines[li]!, yStart + li * lineH);
    ctx.strokeStyle = prev;
  }
  if (strokePx > 0) {
    ctx.lineWidth = strokePx;
    ctx.lineJoin = "round";
    for (let li = 0; li < lines.length; li++) stroke(lines[li]!, yStart + li * lineH);
  }
  for (let li = 0; li < lines.length; li++) fill(lines[li]!, yStart + li * lineH);
}

/** Pips drawn fainter than this (a name fading in or out) are not clickable. */
export const PIP_HIT_MIN_ALPHA = 0.1;

/** The pips past a leafless name drawn at `fpx` at (it.sx, it.sy), one per
 *  colour: past the end of its last line (its far side from the anchor), on
 *  that line's mid-height (agent-pips.ts layoutPips). [] for no lines. Laid
 *  out as fillLeafText lays out a leafless name. */
export function namePips(
  it: Pick<LeafLabel, "lp" | "sx" | "sy">, fpx: number, m: MeasureLine, colors: readonly string[], startSlot = 0,
): Pip[] {
  const end = nameEnd(it, fpx, m);
  if (end === null || colors.length === 0) return [];
  return layoutPips(end, colors, startSlot);
}

/** Where a leafless name drawn at `fpx` at (it.sx, it.sy) ends: the end of its
 *  last line (its far side from the anchor), on that line's mid-height; null
 *  for no lines. Laid out as fillLeafText lays out a leafless name. */
function nameEnd(it: Pick<LeafLabel, "lp" | "sx" | "sy">, fpx: number, m: MeasureLine): NameEnd | null {
  const lp = it.lp;
  const lines = labelLines(lp);
  const last = lines[lines.length - 1];
  if (last === undefined) return null;
  const lineH = fpx * LABEL_LINE_HEIGHT;
  const yStart = lp.anchorV === "top" ? it.sy : lp.anchorV === "bottom" ? it.sy - (lines.length - 1) * lineH : it.sy - ((lines.length - 1) * lineH) / 2;
  const baseline = yStart + (lines.length - 1) * lineH;
  const w = m(last, fpx);
  const endX = lp.anchorH === "right" ? it.sx - w : lp.anchorH === "center" ? it.sx + w / 2 : it.sx + w;
  // The name's box is 0.8 px of ascent over 0.2 of descent (labelTextBox): its middle is 0.3 px above the baseline.
  return { endX, midY: baseline - 0.3 * fpx, textHeight: fpx, dir: lp.anchorH === "right" ? -1 : 1 };
}

/** The seed badge's strength, × the name's alpha: present, never mistaken for a pip. */
export const SEED_BADGE_ALPHA = 0.5;

/** A seeded coral root's badge: a hollow ring in the first slot past its name,
 *  in the name's colour at SEED_BADGE_ALPHA of the name's alpha. */
function paintSeedBadge(ctx: CanvasRenderingContext2D, it: LeafLabel, fpx: number, text: number, m: MeasureLine): void {
  const end = nameEnd(it, fpx, m);
  const a = text * it.alpha * SEED_BADGE_ALPHA;
  if (end === null || !(a > 0)) return;
  const ring = layoutSeedBadge(end);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.strokeStyle = it.color;
  ctx.lineWidth = Math.max(1, ring.r * 0.36);
  ctx.beginPath();
  ctx.arc(ring.cx, ring.cy, ring.r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** A folder's agent pips: past the end of its name's last line (its far side
 *  from the anchor: leftwards for a right-anchored name), on that line's
 *  mid-height, a quarter of the name's px in radius, at the name's text weight
 *  × the pulse-free label alpha. Laid out as fillLeafText lays out a leafless
 *  name; labels are never rotated (screen space, dpr transform only). */
function paintPips(
  ctx: CanvasRenderingContext2D, it: LeafLabel, fpx: number, text: number, m: MeasureLine,
  p: NonNullable<PaintOptions["pips"]>, startSlot = 0,
): void {
  const agent = p.of(it);
  if (!agent || agent.colors.length === 0) return;
  const a = text * agent.alpha;
  if (!(a > 0)) return;
  const lp = it.lp;
  const pips = namePips(it, fpx, m, agent.colors, startSlot);
  if (pips.length === 0) return;
  ctx.globalAlpha = a;
  for (const pip of pips) {
    ctx.fillStyle = pip.color;
    ctx.beginPath();
    ctx.arc(pip.cx, pip.cy, pip.r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (a < PIP_HIT_MIN_ALPHA) return;
  const b = labelTextBox(lp, fpx, m);
  p.drawn(it, pips, { minX: it.sx + b.minX, maxX: it.sx + b.maxX, minY: it.sy + b.minY, maxY: it.sy + b.maxY });
}

/** A picture swatch's edge: alpha and width. */
interface EdgeSpec { a: number; w: number }
/** A picture swatch's edge, drawn ON its membrane, takes a light tint of the
 *  hue on a strong membrane, or it vanishes into a fill of the same hue
 *  (founder's review, 11 Nov 2026: Twilight's membranes went to 0.75). A
 *  faint membrane (Meridian's 0.30) keeps the plain hue. Swatches only: a
 *  file lief's marks take borderColorOf. */
const INK_FROM_MEMBRANE = 0.5, INK_WHITE = 0.55;
const inkMemo = new Map<string, string>();
export function inkOf(hue: string, styling: Pick<StylingConfig, "leaf">): string {
  if (!(styling.leaf.restOpacity >= INK_FROM_MEMBRANE) || !hue.startsWith("#")) return hue;
  let c = inkMemo.get(hue);
  if (c === undefined) {
    if (inkMemo.size > 64) inkMemo.clear();
    c = mixHex("#FFFFFF", hue, INK_WHITE);
    inkMemo.set(hue, c);
  }
  return c;
}

/** A selected item's border and edge colour: white (selectionBorder) on the
 *  held lens's own item past the lens, else the selection glow's colour. */
export const selectionColorOf = (it: Pick<LeafLabel, "lensHeld">, styling: StylingConfig): string =>
  it.lensHeld ? styling.selectionBorder : styling.selectionGlow;

/** A swatch's edge colour: the selection's (selected; its membrane keeps the
 *  type hue), else the palette's edge if it names one, else the hue's ink. */
const edgeColorOf = (it: LeafLabel, hue: string, styling: StylingConfig): string =>
  it.selected ? selectionColorOf(it, styling) : (styling.leaf.edge || inkOf(hue, styling));

/** Fill and stroke the current path as a picture swatch: the body underlayer,
 *  the membrane (the hue at its real alpha), the edge. */
function paintOutline(ctx: CanvasRenderingContext2D, styling: StylingConfig, hue: string, mA: number, edgeColor: string, edge: EdgeSpec, a: number): void {
  const s = styling.leaf;
  if (s.bodyOpacity > 0) {
    ctx.globalAlpha = s.bodyOpacity * a;
    ctx.fillStyle = styling.atmosphere.ground;
    ctx.fill();
  }
  const cf = concealFill(hue, mA);
  ctx.globalAlpha = cf.alpha * a;
  ctx.fillStyle = cf.color;
  ctx.fill();
  ctx.lineJoin = "miter";
  if (edge.a > 0) {
    ctx.globalAlpha = edge.a * a;
    ctx.strokeStyle = edgeColor;
    ctx.lineWidth = edge.w;
    ctx.stroke();
  }
}

/** A Retro file lief's outer glow width: GLOW_PX at a 1 px border, thinning with it. */
export const glowWidthPx = (px: number): number => GLOW_PX * borderWidthPx(px);

/** Stroke and fill the current path as a file lief: the Retro glow (in the
 *  plain hue, under the glass, so only its outer half shows), the glass, the
 *  border. Selected: no Retro glow, the glass at selectedOpacity, the border
 *  selectionColorOf. */
function paintFileOutline(ctx: CanvasRenderingContext2D, styling: StylingConfig, leaf: FileLief, it: LeafLabel, hue: string): void {
  const g = styling.glass;
  ctx.lineJoin = "miter";
  if (styling.look.glow && leaf.shape === "parallelogram" && !it.selected) {
    ctx.globalAlpha = GLOW_OPACITY * it.alpha;
    ctx.strokeStyle = hue;
    ctx.lineWidth = glowWidthPx(it.px);
    ctx.stroke();
  }
  ctx.globalAlpha = (it.selected ? g.selectedOpacity : g.opacity) * it.alpha;
  ctx.fillStyle = g.color;
  ctx.fill();
  ctx.globalAlpha = it.alpha;
  ctx.strokeStyle = it.selected ? selectionColorOf(it, styling) : borderColorOf(hue);
  ctx.lineWidth = borderWidthPx(it.px);
  ctx.stroke();
}

/** Whether drawLeafLabels can paint anything for `it` — its own early skips,
 *  without building a leaf: a zero size; a folder (a name, no lief) with no
 *  text to show, or culled; a file under LIEF_MIN_PX, unless pinned. (The
 *  breadth cull, which needs the leaf, still happens in the painter.) The
 *  label pass drops the rest before sorting; drawLeafLabels applies it itself,
 *  so the two never disagree. */
export function mayPaint(it: LeafLabel, s: LeafStyling): boolean {
  if (it.px <= 0) return false;
  const kind = it.lp.kind;
  if (leaflessLabel(kind)) {
    if (it.culled || !it.textAllowed) return false;
    return ladderText(it.px, s, kind) * (it.textAlpha ?? 1) > 0 && labelLines(it.lp).length > 0;
  }
  if (it.pinned) return true;
  return !(it.px < LIEF_MIN_PX);
}

/** A picture lief's long side (CSS px): its box less the lens's name band. */
const pictureLong = (leaf: PictureLeaf): number => Math.max(leaf.L, 2 * leaf.b - leaf.caption);
/** From these long sides (CSS px): a loading picture's type icon; a video's play glyph (spec §2.1). */
const PICTURE_ICON_FROM_PX = 16;
const PLAY_GLYPH_FROM_PX = 24;
/** A loading picture's membrane (the type hue, as a text lief's) and its icon's share of the short side. */
const PICTURE_MEMBRANE_OPACITY = 0.3;
const PICTURE_ICON_EM = 0.35;

/** The lens's name band (spec 2026-10-29 §3): the type hue's membrane over the ground. */
const CAPTION_TINT = 0.3;
/** Its inset (× the caption px, both sides together), and a two-line pair's half gap. */
const CAPTION_INSET_EM = 0.8;
const CAPTION_LINE_HALF_EM = 0.625;

/** `name` middle-ellipsised to fit maxW, the head a little longer than the
 *  tail: the extension stays in view. `w` measures at the caption's font. */
export function fitName(name: string, maxW: number, w: (t: string) => number): string {
  if (w(name) <= maxW) return name;
  const cut = (keep: number): string => {
    const head = Math.ceil(keep * 0.55);
    return name.slice(0, head) + "…" + name.slice(name.length - (keep - head));
  };
  let lo = 0, hi = name.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (w(cut(mid)) <= maxW) lo = mid; else hi = mid;
  }
  return cut(lo);
}

/** The caption's lines (spec §3): the whole name when it fits; else line 1
 *  as many whole words as fit (else characters), line 2 the rest,
 *  middle-ellipsised. One line only when the placement made a one-line band. */
function captionLines(name: string, maxW: number, twoLines: boolean, w: (t: string) => number): string[] {
  if (!twoLines || w(name) <= maxW) return [twoLines ? name : fitName(name, maxW, w)];
  const words = name.split(" ");
  let k = 0;
  while (k < words.length && w(words.slice(0, k + 1).join(" ")) <= maxW) k++;
  let l1: string, rest: string;
  if (k > 0) { l1 = words.slice(0, k).join(" "); rest = words.slice(k).join(" "); }
  else {
    let c = 1;
    while (c < name.length && w(name.slice(0, c + 1)) <= maxW) c++;
    l1 = name.slice(0, c); rest = name.slice(c);
  }
  return [l1, fitName(rest, maxW, w)];
}

/** A picture lief (spec 2026-10-29 §2.1-§2.3): Retro's glow (under it), its
 *  picture clipped to its box (the box already has the image's aspect: no
 *  crop) — or, still loading, the type-hue membrane with the type icon
 *  centred — then on the lens its name band (spec §3), a play glyph on video,
 *  then its edge: 1 px in the type hue `hue` at styling.pictures.hairline, or
 *  selected 2 px in selectionColorOf; then the band's name. Off the lens
 *  (no band) no name. `bmp` undefined: not loaded yet. `measure`: the
 *  caption's text widths (the label's face, as the placement measured);
 *  absent → the context's. */
export function paintPicture(
  ctx: CanvasRenderingContext2D, leaf: PictureLeaf, it: LeafLabel, hue: string, styling: StylingConfig,
  bmp: CanvasImageSource | undefined, icons?: IconSprites, dpr = 1, measure?: MeasureLine,
): void {
  const minX = it.sx + Math.min(leaf.bx, leaf.bx + leaf.dir * leaf.L);
  const top = it.sy + leaf.by - leaf.b;
  const ph = 2 * leaf.b - leaf.caption;
  const long = Math.max(leaf.L, ph);
  // The glow first: the picture covers its inner half, so it shows only outside.
  if (styling.look.glow) {
    ctx.beginPath();
    traceLeaf(ctx, leaf, it.sx, it.sy);
    ctx.lineJoin = "miter";
    ctx.globalAlpha = it.alpha * GLOW_OPACITY; ctx.strokeStyle = hue; ctx.lineWidth = GLOW_PX; ctx.stroke();
  }
  ctx.save();
  ctx.beginPath();
  traceLeaf(ctx, leaf, it.sx, it.sy);
  ctx.clip();
  if (bmp) {
    ctx.globalAlpha = it.alpha;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, minX, top, leaf.L, ph);
  } else {
    const cf = concealFill(hue, PICTURE_MEMBRANE_OPACITY);
    ctx.globalAlpha = it.alpha * cf.alpha;
    ctx.fillStyle = cf.color;
    ctx.fill();
    if (long >= PICTURE_ICON_FROM_PX) {
      paintIcon(ctx, icons, iconKindOf(it.lp.fileType ?? "images", it.lp.ext ?? ""), styling.look.iconStyle,
        minX + leaf.L / 2, top + ph / 2, PICTURE_ICON_EM * Math.min(leaf.L, ph), hue, it.alpha * 0.95, dpr);
    }
  }
  if (leaf.caption > 0) {
    // The name band: opaque ground under the type hue's membrane.
    ctx.globalAlpha = it.alpha;
    ctx.fillStyle = styling.atmosphere.ground;
    ctx.fillRect(minX, top + ph, leaf.L, leaf.caption);
    const cf = concealFill(hue, CAPTION_TINT);
    ctx.globalAlpha = it.alpha * cf.alpha;
    ctx.fillStyle = cf.color;
    ctx.fillRect(minX, top + ph, leaf.L, leaf.caption);
  }
  ctx.restore();
  if (leaf.video && long >= PLAY_GLYPH_FROM_PX) {
    // A white triangle on a ground disc, in the picture's bottom-right corner.
    const rr = Math.max(4, Math.min(10, 0.09 * long));
    const cx = minX + leaf.L - rr - 3, cy = top + ph - rr - 3;
    ctx.globalAlpha = it.alpha * 0.75; ctx.fillStyle = styling.atmosphere.ground;
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, 2 * Math.PI); ctx.fill();
    ctx.globalAlpha = it.alpha * 0.95; ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.moveTo(cx - rr * 0.35, cy - rr * 0.5); ctx.lineTo(cx + rr * 0.55, cy); ctx.lineTo(cx - rr * 0.35, cy + rr * 0.5); ctx.closePath(); ctx.fill();
  }
  ctx.beginPath();
  traceLeaf(ctx, leaf, it.sx, it.sy);
  ctx.lineJoin = "miter";
  ctx.globalAlpha = it.alpha * (it.selected ? 1 : styling.pictures.hairline);
  ctx.strokeStyle = it.selected ? selectionColorOf(it, styling) : hue;
  ctx.lineWidth = it.selected ? 2 : LIEF_EDGE_PX;
  if (ctx.globalAlpha > 0) ctx.stroke();
  if (leaf.caption > 0) {
    const fpx = Math.max(1, Math.floor(leaf.capPx * 4) / 4);
    ctx.font = labelFontOf(labelFontSpec(it.lp, styling), fpx);
    ctx.globalAlpha = it.alpha;
    ctx.fillStyle = it.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = measure ? (t: string): number => measure(t, fpx) : (t: string): number => ctx.measureText(t).width;
    const lines = captionLines(it.lp.label, leaf.L - CAPTION_INSET_EM * fpx, leaf.lines === 2, w);
    const cx = minX + leaf.L / 2, mid = top + ph + leaf.caption / 2;
    if (lines.length === 1) ctx.fillText(lines[0]!, cx, mid);
    else for (let i = 0; i < 2; i++) ctx.fillText(lines[i]!, cx, mid + (i === 0 ? -1 : 1) * CAPTION_LINE_HALF_EM * fpx);
  }
}

/** The ordered list less its first `excess` pictures (the lowest priority),
 *  each handed to `toSwatch` (spec §4: at most frameCap pictures a frame). */
function demotePictures<T extends { leaf: Leaf | null }>(items: T[], excess: number, toSwatch: (t: T) => void): T[] {
  let left = excess;
  return items.filter((t) => {
    if (left <= 0 || t.leaf?.shape !== "picture") return true;
    left--;
    toSwatch(t);
    return false;
  });
}

const lensLookMemo = new WeakMap<StylingConfig["look"], StylingConfig["look"]>();
/** The lens's look (look.lens: a picture lief takes its name band, a file lief its readout; icons on), one object per look. */
function lensLookOf(look: StylingConfig["look"]): StylingConfig["look"] {
  let l = lensLookMemo.get(look);
  if (!l) { l = { ...look, icons: true, readout: true, lens: true }; lensLookMemo.set(look, l); }
  return l;
}

export function drawLeafLabels(
  ctx: CanvasRenderingContext2D, items: LeafLabel[], styling: StylingConfig, opts: PaintOptions,
): PaintCounts {
  const s = styling.leaf;
  const look = styling.look;
  const ray = styling.projection.ray;
  const dpr = opts.dpr ?? 1;
  const n: PaintCounts = { leaves: 0, texts: 0, dots: 0, icons: 0, readouts: 0 };
  // Pass 1 — text-less items, batched.
  type Batched = { it: LeafLabel; leaf: Leaf };
  // The swatches' edge, from the look's edge alpha.
  const swatchEdge: EdgeSpec = { a: Math.max(0, s.edgeOpacity), w: LIEF_EDGE_PX };
  // Swatches batch by hue, then by a number: (membrane step · 33 + alpha step) · 4 + selection
  // (0 none, 1 selected, 2 the held lens's: a selected swatch's edge is its selection colour,
  // so it never shares another's batch).
  type Batch = { hue: string; mA: number; a: number; edgeColor: string; edge: EdgeSpec; group: Batched[] };
  const leafBatches = new Map<string, Map<number, Batch>>();
  // Dots batch by colour, then alpha step; `dotList` keeps the batches in the order they were made.
  type Dotted = { color: string; a: number; group: { it: LeafLabel; leaf: FileLief }[] };
  const dotBatches = new Map<string, Map<number, Dotted>>();
  const dotList: Dotted[] = [];
  // Petioles batch by (alpha step, width in ¼ px): k = step · PETIOLE_K + quarters.
  const petioleBatches = new Map<number, { it: LeafLabel; leaf: Leaf; len: number }[]>();
  // Text-less file liefs: one group per (hue, border-width step, alpha step,
  // Retro glow or not), found by hue, then by a number, and painted in the
  // order the groups were made (`fileList`). The hue fixes the border colour
  // and the border width the glow's, so each group is traced once.
  type FileGroup = { hue: string; border: string; w: number; a: number; glow: boolean; group: Batched[] };
  const fileGroups = new Map<string, Map<number, FileGroup>>();
  const fileList: FileGroup[] = [];
  // leaf null: a text-only folder label.
  const textItems: { it: LeafLabel; leaf: Leaf | null; text: number; dots: number; hue: string }[] = [];
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => { (m.get(k) ?? m.set(k, []).get(k)!).push(v); };
  /** A batched lief's petiole. */
  const addPetiole = (it: LeafLabel, leaf: Leaf): void => {
    const len = petioleLen(it, leaf, s);
    if (len > 0) push(petioleBatches, stepIndex(ray.opacity * it.rayAlpha) * PETIOLE_K + Math.round(it.rayWidthPx * 4), { it, leaf, len });
  };
  /** Join the batched pass as a picture swatch: by hue, membrane and alpha steps. */
  const addBatched = (it: LeafLabel, leaf: Leaf, mA: number, hue: string): void => {
    const ai = stepIndex(it.alpha), mi = stepIndex(mA);
    const k = ((mi * (ALPHA_STEPS + 1) + ai) << 2) | (it.selected ? (it.lensHeld ? 2 : 1) : 0);
    let byHue = leafBatches.get(hue);
    if (!byHue) { byHue = new Map(); leafBatches.set(hue, byHue); }
    let b = byHue.get(k);
    if (!b) { b = { hue, mA: mi / ALPHA_STEPS, a: ai / ALPHA_STEPS, edgeColor: edgeColorOf(it, hue, styling), edge: swatchEdge, group: [] }; byHue.set(k, b); }
    b.group.push({ it, leaf });
    addPetiole(it, leaf);
  };
  /** Join the batched pass as a text-less file lief: its group's (Retro) glow, glass and border. */
  const addFileBatched = (it: LeafLabel, leaf: FileLief, hue: string, dots: number): void => {
    const ai = stepIndex(it.alpha), wi = borderWidthStep(it.px);
    const glow = look.glow && leaf.shape === "parallelogram";
    const b = { it, leaf };
    let byKey = fileGroups.get(hue);
    if (!byKey) { byKey = new Map(); fileGroups.set(hue, byKey); }
    const k = ((wi * (ALPHA_STEPS + 1) + ai) << 1) | (glow ? 1 : 0);
    let g = byKey.get(k);
    if (!g) { g = { hue, border: borderColorOf(hue), w: wi / BORDER_WIDTH_STEPS, a: ai / ALPHA_STEPS, glow, group: [] }; byKey.set(k, g); fileList.push(g); }
    g.group.push(b);
    addPetiole(it, leaf);
    if (dots > 0) {
      const di = stepIndex(dots * it.alpha);
      let byStep = dotBatches.get(it.color);
      if (!byStep) { byStep = new Map(); dotBatches.set(it.color, byStep); }
      let d = byStep.get(di);
      if (!d) { d = { color: it.color, a: di / ALPHA_STEPS, group: [] }; byStep.set(di, d); dotList.push(d); }
      d.group.push(b);
    }
  };
  let shownPictures = 0;
  for (const item of items) {
    if (!mayPaint(item, s)) continue;
    const it = item;
    const l = leafLadder(it.px, s, it.lp.kind);
    if (leaflessLabel(it.lp.kind)) {
      // Text until it fades out; no leaf, edge, petiole or dots. Paint order kept.
      const text = it.textAllowed ? l.text * (it.textAlpha ?? 1) : 0;
      textItems.push({ it, leaf: null, text, dots: 0, hue: "" });
      continue;
    }
    const leaf = leafPlacement(it.lp, it.px, s, opts.measure, it.lens ? lensLookOf(look) : look, opts.pic?.(it.lp, it.px))?.leaf;
    // Cull on breadth (spec §4.4), the envelope's maxBreadth rule.
    if (!leaf || 2 * leaf.b < s.cullSubPx) continue;
    const hue = liefHue(it, styling);
    if (leaf.shape === "picture") {
      // Spec §2.3: big enough, the picture itself (in order, no name — the type
      // hue carried for its hairline and membrane); smaller, a batched swatch.
      const over = opts.overflow?.has(leaf.path) && !opts.pictures?.bitmap(leaf.path, pictureLong(leaf) * dpr);
      if (!over && pictureLong(leaf) >= styling.pictures.swatchPx) {
        textItems.push({ it, leaf, text: 0, dots: 0, hue });
        shownPictures++;
      } else addBatched(it, leaf, membraneOpacity(s, it.selected), hue);
      continue;
    }
    const text = it.textAllowed ? l.text * (it.textAlpha ?? 1) : 0;
    // A pinned lief keeps its place in the paint order (last), so never batched.
    if (text > 0 || it.selected || it.pinned) { textItems.push({ it, leaf, text, dots: l.dots, hue }); continue; }
    addFileBatched(it, leaf, hue, l.dots);
  }
  // At most frameCap pictures (spec §4): the lowest-priority ones (painted first) become swatches.
  const excess = shownPictures - styling.pictures.frameCap;
  const ordered = excess > 0 ? demotePictures(textItems, excess, (t) => addBatched(t.it, t.leaf!, membraneOpacity(s, t.it.selected), liefHue(t.it, styling))) : textItems;
  if (petioleBatches.size > 0) {
    ctx.strokeStyle = ray.stroke;
    for (const [k, group] of petioleBatches) {
      const a = Math.floor(k / PETIOLE_K) / ALPHA_STEPS, w = (k % PETIOLE_K) / 4;
      if (!(a > 0)) continue;
      ctx.globalAlpha = a;
      ctx.lineWidth = w;
      ctx.beginPath();
      for (const { it, leaf, len } of group) tracePetiole(ctx, it, leaf, len);
      ctx.stroke();
    }
  }
  for (const { hue, mA, a, edgeColor, edge, group } of [...leafBatches.values()].flatMap((m) => [...m.values()])) {
    if (!(a > 0)) continue;
    ctx.beginPath();
    for (const { it, leaf } of group) {
      traceLeaf(ctx, leaf, it.sx, it.sy);
      n.leaves++;
    }
    paintOutline(ctx, styling, hue, mA, edgeColor, edge, a);
  }
  // The text-less file liefs, a group at a time: one path, then the Retro
  // glow (under the glass, GLOW_PX × the border), the glass, the border. A
  // later group's glass lies over an earlier group's border where they overlap.
  if (fileList.length > 0) {
    const g = styling.glass;
    ctx.lineJoin = "miter";
    for (const { hue, border, w, a, glow, group } of fileList) {
      if (!(a > 0)) continue;
      ctx.beginPath();
      for (const { it, leaf } of group) { traceLeaf(ctx, leaf, it.sx, it.sy); n.leaves++; }
      if (glow) {
        ctx.globalAlpha = GLOW_OPACITY * a;
        ctx.strokeStyle = hue;
        ctx.lineWidth = GLOW_PX * w;
        ctx.stroke();
      }
      ctx.globalAlpha = g.opacity * a;
      ctx.fillStyle = g.color;
      ctx.fill();
      ctx.globalAlpha = a;
      ctx.strokeStyle = border;
      ctx.lineWidth = w;
      ctx.stroke();
    }
  }
  for (const { color, a, group } of dotList) {
    ctx.globalAlpha = a;
    if (ctx.globalAlpha <= 0) continue;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const { it, leaf } of group) n.dots += drawDots(ctx, it, leaf, styling.dotGlyphRadiusEm);
    ctx.fill();
  }
  // Pass 2 — text items (and selected or pinned ones), in paint order.
  let lastFont = "";
  const setFont = (f: string): void => { if (f !== lastFont) { ctx.font = f; lastFont = f; } };
  // beforePinned: the pips it holds back until it has run (null once it has, or without it).
  let heldPips: (() => void)[] | null = opts.beforePinned ? [] : null;
  const runBeforePinned = (): void => {
    if (heldPips === null) return;
    const held = heldPips;
    heldPips = null;
    ctx.save();
    opts.beforePinned!();
    ctx.restore();
    lastFont = "";
    for (const f of held) f();
  };
  for (const { it, leaf, text, dots: dw, hue } of ordered) {
    if (it.pinned && heldPips !== null) runBeforePinned();
    const spec = labelFontSpec(it.lp, styling);
    if (leaf) {
      const len = petioleLen(it, leaf, s);
      if (len > 0 && ray.opacity * it.rayAlpha > 0) {
        ctx.globalAlpha = ray.opacity * it.rayAlpha;
        ctx.strokeStyle = ray.stroke;
        ctx.lineWidth = it.rayWidthPx;
        ctx.beginPath();
        tracePetiole(ctx, it, leaf, len);
        ctx.stroke();
      }
      if (leaf.shape === "picture") {
        paintPicture(ctx, leaf, it, hue, styling, opts.pictures?.bitmap(leaf.path, pictureLong(leaf) * dpr), opts.icons, dpr, opts.measure(it.lp));
        n.leaves++;
        if (leaf.caption > 0) { lastFont = ""; n.texts++; } // the band's name set its own font
        continue;
      }
      if (isFileLief(leaf)) {
        ctx.beginPath();
        traceLeaf(ctx, leaf, it.sx, it.sy);
        paintFileOutline(ctx, styling, leaf, it, hue);
        n.leaves++;
        if (text > 0 && paintLiefIcon(ctx, it, leaf, look, opts.icons, borderColorOf(hue), it.alpha * text, dpr)) n.icons++;
        if (dw > 0) {
          ctx.globalAlpha = dw * it.alpha;
          ctx.fillStyle = it.color;
          ctx.beginPath();
          n.dots += drawDots(ctx, it, leaf, styling.dotGlyphRadiusEm);
          ctx.fill();
        }
      }
    }
    if (text > 0) {
      const fpx = nameFontPx(it, leaf !== null);
      setFont(labelFontOf(spec, fpx));
      ctx.globalAlpha = text * it.alpha;
      ctx.fillStyle = it.color;
      ctx.strokeStyle = it.color;
      fillLeafText(ctx, it.lp, leaf !== null, fpx, it.sx, it.sy, styling.labelStrokePx, styling.labelOutline, leaf && isFileLief(leaf) ? nameFit(opts.measure(it.lp), it.px) : undefined);
      n.texts++;
      const badged = !leaf && opts.badge !== undefined && opts.badge.has(it);
      if (badged) {
        if (heldPips !== null) heldPips.push(() => paintSeedBadge(ctx, it, fpx, text, opts.measure(it.lp)));
        else paintSeedBadge(ctx, it, fpx, text, opts.measure(it.lp));
      }
      if (!leaf && opts.pips) {
        const pips = opts.pips;
        const slot = badged ? 1 : 0;
        if (heldPips !== null) heldPips.push(() => paintPips(ctx, it, fpx, text, opts.measure(it.lp), pips, slot));
        else paintPips(ctx, it, fpx, text, opts.measure(it.lp), pips, slot);
      }
    }
    // The readout (the lens's item only): size over date, after the name in
    // its slot, in the border colour, its lines about the leaf's axis.
    if (leaf && text > 0 && isFileLief(leaf) && paintLiefReadout(ctx, it, leaf, styling, borderColorOf(hue), it.alpha * READOUT_OPACITY * text, setFont)) n.readouts++;
  }
  runBeforePinned();
  ctx.globalAlpha = 1;
  return n;
}

/** A file lief's type icon (look.icons, a lief with an icon slot), in its
 *  slot, centred on the axis (one line) or on the first line, in `color` at
 *  `alpha`. The main pass's, and the selected item's inverted cover's (in the
 *  ink). Returns whether it drew. */
export function paintLiefIcon(
  ctx: CanvasRenderingContext2D, it: LeafLabel, leaf: FileLief, look: StylingConfig["look"],
  icons: IconSprites | undefined, color: string, alpha: number, dpr: number,
): boolean {
  if (!look.icons || !(leaf.iconW > 0)) return false;
  const lines = labelLines(leafTextView(it.lp)).length;
  const cy = it.sy + leaf.by - ((Math.max(lines, 1) - 1) * it.px * LABEL_LINE_HEIGHT) / 2;
  paintIcon(ctx, icons, iconKindOf(it.lp.fileType ?? "notes", it.lp.ext ?? ""), look.iconStyle,
    it.sx + leaf.bx + leaf.slots.iconX + leaf.iconW / 2, cy, leaf.iconW, color, alpha, dpr);
  return true;
}

/** A file lief's readout (the lens's item only): size over date, after the
 *  name in its slot, its lines about the leaf's axis, in `color` at `alpha`;
 *  the font set through `setFont`. The main pass's (in the border colour), and
 *  the inverted cover's (in the ink). Returns whether it drew. */
export function paintLiefReadout(
  ctx: CanvasRenderingContext2D, it: LeafLabel, leaf: FileLief, styling: StylingConfig, color: string, alpha: number,
  setFont: (font: string) => void,
): boolean {
  // The lines its slot was measured for (liefContent): Retro's upper-case date on the frame, mixed case otherwise.
  const lines = shownReadout(it.lp, it.px, it.lens ? lensLookOf(styling.look) : styling.look, leaf.shape === "parallelogram" ? "retro" : "organic");
  if (lines.length === 0 || !(alpha > 0)) return false;
  // Quantised down to the ¼ px, as the name is: fonts repeat, text never outgrows its slot.
  const rpx = Math.max(0.25, Math.floor(RETRO_READOUT_EM * it.px * 4) / 4);
  const x = it.sx + leaf.bx + leaf.slots.readoutX;
  const cy = it.sy + leaf.by, dy = RETRO_READOUT_LINE_EM * it.px;
  setFont(labelFontOf(labelFontSpec(it.lp, styling), rpx));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  if (lines.length === 1) ctx.fillText(lines[0]!, x, cy);
  else { ctx.fillText(lines[0]!, x, cy - dy); ctx.fillText(lines[1]!, x, cy + dy); }
  return true;
}
