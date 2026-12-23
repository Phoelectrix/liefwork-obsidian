// The leaf grammar: every file label sits in a lief fitted to its content (the
// pill or the parallelogram, by theme), and a picture lief is its picture. Pure
// geometry + the zoom ladder; the canvas draws, this decides. A folder (meristem)
// is a name with no lief.
import { wrapText, LABEL_CHAR_WIDTH_EM, LABEL_LINE_HEIGHT, LABEL_MAX_WIDTH_FACTOR } from "./label-text.ts";
import { pillGeometry, tracePill, pointInPill, pillExtremes, type PillLeaf, type LiefContent } from "./leaf-pill.ts";
import { parallelogramGeometry, traceParallelogram, pointInParallelogram, parallelogramExtremes, RETRO_START_EM, RETRO_READOUT_EM, RETRO_READOUT_PAD_EM, type ParallelogramLeaf } from "./leaf-retro.ts";
import { formatSize, formatDate } from "./readout.ts";
import type { FileType } from "./file-types.ts";
import { pictureKeyOf } from "./pictures.ts";
import type { StylingConfig } from "./styling.ts";
export type { ParallelogramLeaf } from "./leaf-retro.ts";
export type { PillLeaf, LiefContent } from "./leaf-pill.ts";

export interface LeafStyling {
  /** Leaf mode on (desktop). Off → the inherited tier / dot / bead path. */
  enabled: boolean;
  /** Below this, text crossfades into dot glyphs (px). Dots run on down to LIEF_MIN_PX. */
  textFloorPx: number;
  /** A file (lief) label holds at this size (px) wherever there is room... */
  textCapPx: number;
  /** ...until this share of its fitted size (its target: what its room
   *  allows) passes the cap; from there it grows with the zoom at that share
   *  (deep zoom, founder 19 November 2026): px = max(min(target, cap),
   *  target × share). 0 to 1; 0 = off, the cap alone. Files only. */
  deepGrowShare: number;
  /** The top end of the folder (meristem) cap (px), root title included: a
   *  folder of weight 1 (or a hovered one) may draw this large. */
  meristemTextCapPx: number;
  /** The bottom end of the folder cap (px): a folder of no weight. The cap
   *  grades up to meristemTextCapPx with the folder's weight. */
  meristemTextCapMinPx: number;
  /** A folder name's prominence falls by this factor per order down from
   *  the branches that fill the screen (1 = no falloff). */
  meristemDepthFalloff: number;
  /** How much a folder's subtree weight alone makes it prominent, so big
   *  nested subtrees stay labelled (prominence ≥ weight × this). */
  meristemSizeWeight: number;
  /** Folder weight (name cap, size prominence, overlap priority, lift) is
   *  measured against what fills the screen, not the whole tree. Off = the
   *  whole tree's weight. Stems always use the whole tree's. */
  meristemWeightByView: boolean;
  /** A folder's name is drawn from this size (px), fading in over
   *  MERISTEM_TEXT_FADE_PX; nothing below it. */
  meristemTextFloorPx: number;
  /** Petiole length — ray end to leaf base — in em of the label's px (0 = the
   *  base sits exactly on the ray end). */
  petioleEm: number;
  /** Font range of each crossfade (px). */
  turnPx: number;
  /** The file lief's shape: the pill (Organic) or the parallelogram (Retro). */
  shape: LeafShape;
  /** A file lief's height as a multiple of px (both shapes). */
  heightEm: number;
  /** Alpha of the body underlayer: the ground colour, filled with the lief's
   *  path under its membrane, so what lies beneath is quieted (spec §7.3; the
   *  look's 0.8). Picture swatches only. */
  bodyOpacity: number;
  /** Membrane (fill) alpha of the old shapes and picture swatches (the look's
   *  0.30). A file lief (pill, parallelogram) has glass instead. */
  restOpacity: number;
  /** The edge stroke alpha of the old shapes and picture swatches (the look's
   *  0.9; multiplied by the label alpha). A file lief's border is opaque. */
  edgeOpacity: number;
  /** Run envelope fill alpha at full. */
  envelopeOpacity: number;
  /** Frond compound leaf ⇄ pseudo-stems and run envelopes: the on-screen
   *  spacing (px) of the frond's level-1 pseudo-branches where the crossfade
   *  starts; it ends compoundBandPx later. */
  compoundPx: number;
  compoundBandPx: number;
  /** Width (screen px) of an envelope's spectrum edge. */
  envelopeEdgePx: number;
  /** An envelope fades out as its liefs grow on screen: full up to this lief
   *  size (px), gone at envelopeGonePx; envelopeTrace of its fill stays. */
  envelopeFadeFromPx: number;
  envelopeGonePx: number;
  envelopeTrace: number;
  /** Marks smaller than this (screen px) are not drawn. */
  cullSubPx: number;
  /** A selected label no held lens holds (no light overlay, or a second
   *  selected item) never draws smaller than this (px) — findability. The held
   *  lens's own item has no floor: the lens makes it findable. */
  selectedMinPx: number;
  /** Leaf fill / edge colour; "" = the label's own colour. */
  fill: string;
  edge: string;
  /** A file name's text colour; "" = the palette's lief label colour. */
  fileTextColor: string;
}

export const defaultLeafStyling: LeafStyling = {
  enabled: false,
  textFloorPx: 4, textCapPx: 32, deepGrowShare: 0.25, meristemTextCapPx: 24, meristemTextCapMinPx: 12, meristemDepthFalloff: 0.5, meristemSizeWeight: 1, meristemWeightByView: true, meristemTextFloorPx: 1, petioleEm: 0.6, turnPx: 1,
  shape: "pill", heightEm: 1.9, bodyOpacity: 1,
  restOpacity: 0.15, edgeOpacity: 0.5,
  envelopeOpacity: 0.32, compoundPx: 12, compoundBandPx: 18, envelopeEdgePx: 2,
  envelopeFadeFromPx: 3, envelopeGonePx: 6, envelopeTrace: 0.18,
  cullSubPx: 0.25, selectedMinPx: 10,
  fill: "", edge: "", fileTextColor: "#FFFFFF",
};

// Files grow to 16 px wherever there is room (founder, 3 November 2026): a
// fixed size past which the space keeps opening as you zoom, so liefs of
// neighbouring folders part instead of growing into each other. At deep zoom
// they grow again, at deepGrowShare of their room (19 November 2026).
export const desktopLeafStyling: LeafStyling = { ...defaultLeafStyling, enabled: true, shape: "pill", textCapPx: 16 };

// ── Ladder ──────────────────────────────────────────────────────────────────
export interface Ladder { text: number; dots: number }

/** A folder's name fades in over this many px above meristemTextFloorPx. */
export const MERISTEM_TEXT_FADE_PX = 0.25;

const ramp = (x: number, a: number, b: number): number =>
  b <= a ? (x >= b ? 1 : 0) : Math.min(1, Math.max(0, (x - a) / (b - a)));

/** File liefs smaller than this are not drawn (Appendix A "Skips"). */
export const LIEF_MIN_PX = 0.6;

/** Text / dot weights at on-screen size `px`, each continuous in px.
 *  A file lief (`kind` "lief" or absent): text 1 from textFloorPx, crossfading
 *  to dots over the turnPx below it; dots are 1 − text, down to LIEF_MIN_PX
 *  (a file is never filled with its hue). A folder (`kind` "meristem") never
 *  gets dots: its text is 0 up to meristemTextFloorPx and 1 from
 *  MERISTEM_TEXT_FADE_PX above it (a folder is a name, with no lief). */
export function leafLadder(px: number, s: LeafStyling, kind?: "lief" | "meristem"): Ladder {
  const text = ladderText(px, s, kind);
  if (kind === "meristem") return { text, dots: 0 };
  return { text, dots: 1 - text };
}

/** leafLadder's `text` alone (no Ladder object): for hot paths that need only it. */
export function ladderText(px: number, s: LeafStyling, kind?: "lief" | "meristem"): number {
  return kind === "meristem"
    ? ramp(px, s.meristemTextFloorPx, s.meristemTextFloorPx + MERISTEM_TEXT_FADE_PX)
    : ramp(px, s.textFloorPx - Math.max(s.turnPx, 0), s.textFloorPx);
}

/** A label drawn as text only, no lief: a folder, always. It keeps its
 *  inherited anchor (no petiole placement). */
export function leaflessLabel(kind: "lief" | "meristem" | undefined): boolean {
  return kind === "meristem";
}

/** A selected picture swatch's least membrane alpha (swatches only: a file lief has glass, no membrane). */
export const SELECTED_MEMBRANE_OPACITY = 0.45;

/** A picture swatch's membrane (fill) alpha: restOpacity at every size, never
 *  fainter than SELECTED_MEMBRANE_OPACITY when selected (the hue marks it). */
export function membraneOpacity(s: LeafStyling, selected = false): number {
  return selected ? Math.max(SELECTED_MEMBRANE_OPACITY, s.restOpacity) : s.restOpacity;
}

/** Parse "#rrggbb", "#rgb", "rgb(r,g,b)" or "rgba(r,g,b,a)" → channels + alpha. */
function parseColor(c: string): { rgb: [number, number, number]; a: number } | null {
  const t = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(t);
  if (m) { const h = m[1]!; return { rgb: [0, 1, 2].map((i) => parseInt(h[i]! + h[i]!, 16)) as [number, number, number], a: 1 }; }
  m = /^#([0-9a-f]{6})$/i.exec(t);
  if (m) { const n = parseInt(m[1]!, 16); return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], a: 1 }; }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(t);
  if (m) return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], a: m[4] === undefined ? 1 : Math.min(1, Number(m[4])) };
  return null;
}

/** The membrane fill as drawn: the hue itself at its real alpha (rgba's alpha
 *  multiplies op). What lies beneath is quieted by the body underlayer (the
 *  ground at bodyOpacity, painted first), not by pre-mixing the hue into the
 *  background. Accepts #rrggbb, #rgb, rgb()/rgba(); a parsed colour comes back
 *  as hex, anything unparseable unchanged. */
export function concealFill(fill: string, op: number): { color: string; alpha: number } {
  let c = concealCache.get(fill);
  if (c === undefined) {
    const f = parseColor(fill);
    if (f) {
      const hex = (i: number): string => Math.min(255, Math.max(0, Math.round(f.rgb[i]!))).toString(16).padStart(2, "0");
      c = { color: `#${hex(0)}${hex(1)}${hex(2)}`, a: f.a };
    } else c = null;
    if (concealCache.size >= 256) concealCache.clear();
    concealCache.set(fill, c);
  }
  return c ? { color: c.color, alpha: op * c.a } : { color: fill, alpha: op };
}
/** Parsed hex and alpha per input colour (only the opacity varies per call). */
const concealCache = new Map<string, { color: string; a: number } | null>();

// ── Shape ───────────────────────────────────────────────────────────────────
export interface Box { minX: number; minY: number; maxX: number; maxY: number }
/** The icon's side, em of px. */
const LIEF_ICON_EM = 1.15;
/** The file lief's shape: the pill (Organic) or the parallelogram (Retro). */
export type LeafShape = "pill" | "parallelogram";

/** A leaf in the box's coordinates: base (bx, by), axis along +x·dir, length
 *  L, half-breadth b. */
export type LeafShapeTag = LeafShape | "picture";
export interface LeafBase { shape: LeafShapeTag; bx: number; by: number; dir: 1 | -1; L: number; b: number }
/** A media lief that is its picture (spec 2026-10-29 §2): an axis-aligned
 *  rounded rectangle spanning [bx, bx + dir·L] × [by − b, by + b]. The picture
 *  fills its top 2b − caption, the lens's name band (at capPx) the rest.
 *  path: the key its picture is asked by (pictureKeyOf: its picture key,
 *  else the file's hierarchyId); r: the corner radius (0 = sharp); lines:
 *  the band's name lines (0 off the lens, else 1 or 2). */
export interface PictureLeaf extends LeafBase { shape: "picture"; path: string; caption: number; capPx: number; lines: 0 | 1 | 2; r: number; video: boolean }
export type Leaf = ParallelogramLeaf | PillLeaf | PictureLeaf;

const unreachable = (x: never): never => { throw new Error(`unhandled leaf shape: ${JSON.stringify(x)}`); };

/** The file lief around a text box (box relative to the label anchor, at font
 *  `px`): the pill or the parallelogram by `s.shape`, fitted to its content. */
export function leafGeometry(box: Box, anchorH: "left" | "right", s: LeafStyling, px: number, content: LiefContent = { iconW: 0, readoutW: 0 }): Leaf | null {
  switch (s.shape) {
    case "parallelogram": return parallelogramGeometry(box, anchorH, px, s.heightEm, content);
    case "pill": return pillGeometry(box, anchorH, px, s.heightEm, content);
    default: return unreachable(s.shape);
  }
}

export interface PathSink {
  moveTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  closePath(): void;
}

/** Append the leaf outline, offset by (ox, oy). */
export function traceLeaf(sink: PathSink, f: Leaf, ox: number, oy: number): void {
  switch (f.shape) {
    case "parallelogram": traceParallelogram(sink, f, ox, oy); return;
    case "pill": tracePill(sink, f, ox, oy); return;
    case "picture": tracePicture(sink, f, ox, oy); return;
    default: unreachable(f);
  }
}

/** A rounded rectangle, every side and corner a cubic (k: the quarter-circle constant). */
function tracePicture(sink: PathSink, f: PictureLeaf, ox: number, oy: number): void {
  const x0 = ox + Math.min(f.bx, f.bx + f.dir * f.L), x1 = x0 + f.L;
  const y0 = oy + f.by - f.b, y1 = oy + f.by + f.b;
  const r = Math.min(f.r, f.L / 2, f.b), k = r * 0.5523;
  sink.moveTo(x0 + r, y0);
  sink.bezierCurveTo(x1 - r, y0, x1 - r, y0, x1 - r, y0);
  sink.bezierCurveTo(x1 - r + k, y0, x1, y0 + r - k, x1, y0 + r);
  sink.bezierCurveTo(x1, y1 - r, x1, y1 - r, x1, y1 - r);
  sink.bezierCurveTo(x1, y1 - r + k, x1 - r + k, y1, x1 - r, y1);
  sink.bezierCurveTo(x0 + r, y1, x0 + r, y1, x0 + r, y1);
  sink.bezierCurveTo(x0 + r - k, y1, x0, y1 - r + k, x0, y1 - r);
  sink.bezierCurveTo(x0, y0 + r, x0, y0 + r, x0, y0 + r);
  sink.bezierCurveTo(x0, y0 + r - k, x0 + r - k, y0, x0 + r, y0);
  sink.closePath();
}

/** Point inside the leaf (box coordinates), with optional slack in px. */
export function pointInLeaf(f: Leaf, x: number, y: number, padPx = 0): boolean {
  if (!(f.L > 0)) return false;
  if (f.shape === "parallelogram") return pointInParallelogram(f, x, y, padPx);
  if (f.shape === "pill") return pointInPill(f, x, y, padPx);
  const minX = Math.min(f.bx, f.bx + f.dir * f.L);
  return x >= minX - padPx && x <= minX + f.L + padPx && Math.abs(y - f.by) <= f.b + padPx;
}

/** The leaf's border points above and below the axis at fraction u of its
 *  length (box coordinates, as traceLeaf(sink, f, 0, 0)): found by bisection
 *  on y with pointInLeaf. Where nothing is inside (the tip) both are the axis point. */
export function leafRim(f: Leaf, u: number): { top: [number, number]; bottom: [number, number] } {
  const x = f.bx + f.dir * u * f.L;
  const y0 = f.by;
  if (!pointInLeaf(f, x, y0)) return { top: [x, y0], bottom: [x, y0] };
  const reach = 2 * f.b + 2;
  const side = (sign: 1 | -1): [number, number] => {
    let inside = 0, outside = reach;
    if (pointInLeaf(f, x, y0 + sign * reach)) return [x, y0 + sign * reach];
    for (let i = 0; i < 20; i++) {
      const mid = (inside + outside) / 2;
      if (pointInLeaf(f, x, y0 + sign * mid)) inside = mid; else outside = mid;
    }
    return [x, y0 + sign * inside];
  };
  return { top: side(-1), bottom: side(1) };
}

/** The leaf's four extreme points (box coordinates): base, tip, top, bottom. */
export function leafExtremes(f: Leaf): [number, number][] {
  switch (f.shape) {
    case "parallelogram": return parallelogramExtremes(f);
    case "pill": return pillExtremes(f);
    case "picture": {
      const xm = f.bx + f.dir * f.L / 2;
      return [[f.bx, f.by], [f.bx + f.dir * f.L, f.by], [xm, f.by - f.b], [xm, f.by + f.b]];
    }
    default: return unreachable(f);
  }
}

/** The leaf's axis-aligned bounds (box coordinates), from its extremes. */
export function leafBounds(f: Leaf): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of leafExtremes(f)) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

// ── Label boxes (estimated, no measureText) ─────────────────────────────────
export interface LabelLike {
  label: string;
  boxLength: number;
  intrinsicFontSize: number;
  anchorH: "left" | "right" | "center";
  anchorV: "top" | "middle" | "bottom";
  /** Folder (meristem: a name, no lief) or file (lief; the default). */
  kind?: "lief" | "meristem" | undefined;
  /** A file's size and date, for the lens's readout. */
  sizeBytes?: number | undefined;
  modifiedAt?: string | undefined;
  /** When a photo or video was taken: the readout's date when it has one. */
  takenAt?: string | undefined;
  /** A file's type and lowercased extension (the icon's kind). */
  fileType?: FileType | undefined;
  ext?: string | undefined;
  /** A frond's label (italic): picks the measured face. */
  frond?: boolean | undefined;
  /** A file's hierarchyId (root-relative): what its picture is asked by.
   *  Never set for placeholders. */
  path?: string | undefined;
  /** An explicit picture key (the web: a note's `image:`): a lief with one is
   *  a picture lief whatever its type, asked by this key (pictureKeyOf). */
  picture?: string | undefined;
}

/** A text width at font px (CSS px, or world units — any unit, as long as it
 *  scales LINEARLY with px; the canvas measure does: label-measure-cache.ts). */
export type MeasureLine = (text: string, px: number) => number;
/** The measure for a label's own face (its kind, frond and the look). */
export type LabelMeasure = (lp: Pick<LabelLike, "kind" | "frond">) => MeasureLine;

const linesMemo = new WeakMap<object, string[]>();
/** Unit (px 1) text boxes per measure, then per label: a measure is linear,
 *  so box(px) = px · unit exactly. A cleared measurer hands out new measures,
 *  so these lapse with it. */
const unitMemo = new WeakMap<MeasureLine, WeakMap<object, Box>>();

/** The label's wrapped lines — the draw pass's rule (zoom-independent). */
export function labelLines(lp: LabelLike): string[] {
  const hit = linesMemo.get(lp);
  if (hit) return hit;
  const lines = wrapLabel(lp.label, lp);
  linesMemo.set(lp, lines);
  return lines;
}

/** `label` wrapped as `lp`'s own would be (the column follows lp's block). */
function wrapLabel(label: string, lp: Pick<LabelLike, "boxLength" | "intrinsicFontSize">): string[] {
  const maxChars = Math.max(6, Math.floor((lp.boxLength * LABEL_MAX_WIDTH_FACTOR) / (lp.intrinsicFontSize * LABEL_CHAR_WIDTH_EM)));
  return wrapText(label, maxChars).filter((l) => l.trim().length > 0);
}

/** The text cap for a label kind. Files cap at textCapPx, or, given the
 *  label's `targetPx`, at deepGrowShare of it once that passes textCapPx (the
 *  one place the deep-zoom growth is applied: leafPx and leafLabelFontPx both
 *  clamp to this). Folders (meristems,
 *  the root title included) cap between meristemTextCapMinPx and
 *  meristemTextCapPx, graded by the branch's subtree weight; `lift` (1 for a
 *  hovered folder, BlockDecision.attention) takes it to the top. Both inputs
 *  are [0, 1]; weight defaults to 1, lift to 0. */
export function textCapFor(kind: "lief" | "meristem", s: LeafStyling, weight?: number, lift?: number, targetPx?: number): number {
  if (kind !== "meristem") {
    const share = s.deepGrowShare;
    // (A share that is 0, absent or not a number fails the test: the cap alone.)
    return targetPx !== undefined && share > 0 ? Math.max(s.textCapPx, targetPx * Math.min(1, share)) : s.textCapPx;
  }
  const g = Math.min(1, Math.max(0, Math.max(weight ?? 1, lift ?? 0)));
  return s.meristemTextCapMinPx + (s.meristemTextCapPx - s.meristemTextCapMinPx) * g;
}

const middleMemo = new WeakMap<object, LabelLike>();

/** The label as leaf mode lays its text out: middle-anchored on the leaf's
 *  axis (same anchorH). The centred root title keeps its own anchoring. The
 *  view is stable per label, so labelTextBox's memo holds. */
export function leafTextView(lp: LabelLike): LabelLike {
  if (lp.anchorH === "center" || lp.anchorV === "middle") return lp;
  let v = middleMemo.get(lp);
  if (!v) {
    v = { label: lp.label, boxLength: lp.boxLength, intrinsicFontSize: lp.intrinsicFontSize, anchorH: lp.anchorH, anchorV: "middle", kind: lp.kind, frond: lp.frond };
    middleMemo.set(lp, v);
  }
  return v;
}

export interface LeafPlacement {
  /** In coordinates relative to the TEXT anchor. */
  leaf: Leaf;
  /** Text anchor = ray end + (textDx, textDy). */
  textDx: number;
  textDy: number;
  /** Leaf base, relative to the ray end (= textDx + leaf.bx, textDy + leaf.by). */
  baseX: number;
  baseY: number;
}

const readoutMemo = { organic: new WeakMap<object, string[]>(), retro: new WeakMap<object, string[]>() };
/** The readout's lines, size over date (spec §6.2, mock-up fileMeta): a
 *  missing or invalid field's line is omitted; [] with neither. */
export function readoutLines(lp: LabelLike, style: "organic" | "retro"): string[] {
  const memo = readoutMemo[style];
  let lines = memo.get(lp);
  if (!lines) {
    lines = [];
    if (lp.sizeBytes !== undefined && Number.isFinite(lp.sizeBytes) && lp.sizeBytes >= 0) lines.push(formatSize(lp.sizeBytes));
    const when = lp.takenAt ?? lp.modifiedAt;
    const date = when !== undefined ? formatDate(when, style) : "";
    if (date) lines.push(date);
    memo.set(lp, lines);
  }
  return lines;
}

/** The widest readout line at font px (0 with no lines). */
function readoutWidth(lines: readonly string[], px: number, measure: MeasureLine): number {
  let w = 0;
  for (const l of lines) w = Math.max(w, measure(l, px));
  return w;
}

/** Whether the look shows the readout at px, and its lines (empty when not). */
export function shownReadout(lp: LabelLike, px: number, look: StylingConfig["look"] | undefined, style: "organic" | "retro"): string[] {
  // The readout shows only on the lens (look.lens is set on the lens's look alone).
  if (!look || look.lens !== true || !look.readout) return [];
  return readoutLines(lp, style);
}

/** A file lief's content widths by the ladder. The icon is 1.15 px square
 *  scaled by the ladder's text weight, so it closes smoothly between 4 px and
 *  3 px (the geometry scales its gap by the same weight). The readout takes
 *  room only on the lens (look.lens), in the retro readout's font and slack
 *  (the pill and the parallelogram share them), its date in the theme's style.
 *  The name is the measured width at full text weight and `chars × 0.55 × px`
 *  (the dots' pitch) at none, so wide glyphs never overrun the dots; `lines`
 *  are the wrapped name lines (default: the label's own). Without a look,
 *  nothing but the name. */
export function liefContent(lp: LabelLike, px: number, s: LeafStyling, look: StylingConfig["look"] | undefined, measure: MeasureLine, lines: readonly string[] = labelLines(lp)): LiefContent {
  const text = ladderText(px, s, "lief");
  let measured = 0, chars = 0;
  // At the dot stage (text 0) only the character count counts: no measuring.
  if (text > 0) for (const l of lines) { measured = Math.max(measured, measure(l, px)); chars = Math.max(chars, l.length); }
  else for (const l of lines) chars = Math.max(chars, l.length);
  const nameW = text * measured + (1 - text) * chars * LABEL_CHAR_WIDTH_EM * px;
  if (!look) return { iconW: 0, readoutW: 0, nameW };
  const iconW = look.icons ? LIEF_ICON_EM * px * text : 0;
  const rows = shownReadout(lp, px, look, s.shape === "parallelogram" ? "retro" : "organic");
  const readoutW = rows.length === 0 ? 0 : readoutWidth(rows, RETRO_READOUT_EM * px, measure) + RETRO_READOUT_PAD_EM * px;
  return { iconW, readoutW, nameW };
}

/** Where a label's leaf and text sit relative to its ray end (R1, the ray
 *  becomes a petiole): the text is laid out middle-anchored, the leaf fitted
 *  around it, and both translated so the leaf's base lies one petiole-length
 *  (petioleEm · px) out from the ray end along the leaf's axis, on the
 *  horizontal through the ray end. The centred root title is unmoved (its ray
 *  is vertical and its leaf symmetric over the anchor). Null for an empty label.
 *  `pic`: a media lief's picture box at this px (pictureBox) — the lief is then
 *  that picture (a PictureLeaf); null or absent, the text lief. */
export function leafPlacement(lp: LabelLike, px: number, s: LeafStyling, measure: LabelMeasure, look?: StylingConfig["look"], pic?: { w: number; h: number } | null): LeafPlacement | null {
  const m = measure(lp);
  if (lp.anchorH === "center") return null; // a centred label is a folder: no lief
  if (pic) return picturePlacement(lp, px, s, m, look, pic);
  return placeAround(lp, labelTextBox(leafTextView(lp), px, m), px, s, m, look, labelLines(lp));
}

/** leafPlacement for a label that is `ref` in everything but its text (a
 *  run's interior file, laid out like the run's endpoint: envelope.ts). The
 *  same result as leafPlacement({ ...ref, label }, ...), with nothing kept:
 *  a run envelope asks once per file, and a big folder has tens of thousands. */
export function leafPlacementNamed(ref: LabelLike, label: string, px: number, s: LeafStyling, measure: LabelMeasure, look?: StylingConfig["look"]): LeafPlacement | null {
  const m = measure(ref);
  // leafTextView's rule: middle-anchored, the centred title excepted.
  const anchorV = ref.anchorH === "center" ? ref.anchorV : "middle";
  const lines = wrapLabel(label, ref);
  const u = unitTextBox(lines, ref.anchorH, anchorV, m);
  return placeAround(ref, { minX: u.minX * px, maxX: u.maxX * px, minY: u.minY * px, maxY: u.maxY * px }, px, s, m, look, lines);
}

/** The lief fitted around a label's text box (see leafPlacement). A centred
 *  label is a folder (the root title): it has no lief. */
function placeAround(lp: LabelLike, box: Box, px: number, s: LeafStyling, m: MeasureLine, look: StylingConfig["look"] | undefined, lines: readonly string[]): LeafPlacement | null {
  if (lp.anchorH === "center" || lp.kind === "meristem") return null;
  const leaf = leafGeometry(box, lp.anchorH, s, px, liefContent(lp, px, s, look, m, lines));
  if (!leaf) return null;
  // The parallelogram starts a fixed 0.6 px from the ray (the pad sits on the
  // ray end); the pill grows from a petiole of petioleEm.
  const petiole = leaf.shape === "parallelogram" ? RETRO_START_EM : Math.max(0, s.petioleEm);
  const baseX = leaf.dir * petiole * px;
  return { leaf, textDx: baseX - leaf.bx, textDy: -leaf.by, baseX, baseY: 0 };
}

/** Whether a picture lief drawn in `look` takes the name band: the lens's own
 *  look, or a base look that carries `lens` (the website's pages draw every
 *  pictured lief at rest with its name). picturePlacement and the run fit
 *  (cascade-pass) both ask here. */
export function pictureHasCaption(look: Pick<StylingConfig["look"], "lens"> | undefined): boolean {
  return look?.lens === true;
}

/** The lens's name band under a picture at label `px`: its font is 0.7 × px,
 *  `lines` (one or two) of 1.25 × that font, and 0.7 × it of padding. The
 *  painter's band (picturePlacement) and the run fit's (cascade-pass) alike. */
export function pictureCaptionPx(lines: 1 | 2, px: number): number {
  const capPx = 0.7 * px;
  return lines * 1.25 * capPx + 0.7 * capPx;
}

/** A picture lief (spec 2026-10-29 §2.1-§2.2, §3): the box as given, never
 *  from the name; on the lens only, a name band under it at 0.7 × px, one
 *  line when the name fits the picture's width less its insets, else two.
 *  Organic corners round by min(0.1 × short side, 8), Retro's are sharp. */
function picturePlacement(lp: LabelLike, px: number, s: LeafStyling, m: MeasureLine, look: StylingConfig["look"] | undefined, pic: { w: number; h: number }): LeafPlacement {
  const { w, h } = pic;
  const lens = pictureHasCaption(look);
  const capPx = lens ? 0.7 * px : 0;
  const lines: 0 | 1 | 2 = lens ? (m(lp.label, capPx) <= w - 0.8 * capPx ? 1 : 2) : 0;
  const caption = lens ? pictureCaptionPx(lines as 1 | 2, px) : 0;
  const dir: 1 | -1 = lp.anchorH === "right" ? -1 : 1;
  const r = s.shape === "parallelogram" ? 0 : Math.min(0.1 * Math.min(w, h), 8);
  const leaf: PictureLeaf = { shape: "picture", bx: 0, by: 0, dir, L: w, b: (h + caption) / 2, path: pictureKeyOf(lp) ?? "", caption, capPx, lines, r, video: lp.fileType === "video" };
  const baseX = dir * Math.max(0, s.petioleEm) * px;
  return { leaf, textDx: baseX, textDy: 0, baseX, baseY: 0 };
}

/** The label's text box relative to its anchor at font `px` (spec §9: the one
 *  text-width source): its wrapped lines (labelLines' character-count rule)
 *  measured by `measure` — the label's own face, from the family-keyed measure
 *  cache — with an alphabetic baseline: 0.8 px of ascent above, 0.2 px of
 *  descent below. Leaf geometry, the layer boxes, hitTest, the light and the
 *  envelope all size text through here. */
export function labelTextBox(lp: LabelLike, px: number, measure: MeasureLine): Box {
  let byLabel = unitMemo.get(measure);
  if (!byLabel) { byLabel = new WeakMap(); unitMemo.set(measure, byLabel); }
  let u = byLabel.get(lp);
  if (!u) {
    u = unitTextBox(labelLines(lp), lp.anchorH, lp.anchorV, measure);
    byLabel.set(lp, u);
  }
  return { minX: u.minX * px, maxX: u.maxX * px, minY: u.minY * px, maxY: u.maxY * px };
}

/** Wrapped lines' text box at px 1, relative to the anchor. */
function unitTextBox(lines: readonly string[], anchorH: LabelLike["anchorH"], anchorV: LabelLike["anchorV"], measure: MeasureLine): Box {
  let w = 0;
  for (const l of lines) w = Math.max(w, measure(l, 1));
  const n = Math.max(lines.length, 1);
  const yStart = anchorV === "top" ? 0 : anchorV === "bottom" ? -(n - 1) * LABEL_LINE_HEIGHT : -((n - 1) * LABEL_LINE_HEIGHT) / 2;
  const minX = anchorH === "right" ? -w : anchorH === "center" ? -w / 2 : 0;
  return { minX, maxX: minX + w, minY: yStart - 0.8, maxY: yStart + (n - 1) * LABEL_LINE_HEIGHT + 0.2 };
}

/** A file name's text colour: leaf.fileTextColor, or the label's own colour when "". */
export function fileNameColor(s: Pick<LeafStyling, "fileTextColor">, lpColor: string): string {
  return s.fileTextColor || lpColor;
}
