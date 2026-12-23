// Lief fit (founder, 3 November 2026): a run's file liefs take the largest size
// that keeps every lief clear of its neighbours by a margin, and every run of
// one frond (a folder's own and its pseudo-branches') takes the least of its
// runs' fits (cascade-pass), so liefs of one frond are one size.
//
// The model, per run:
//   - Liefs are upright boxes. Every lief of a run is sized as its WIDEST name
//     (and its most-wrapped one), so neighbours on one side are equal boxes,
//     anchored alike; two of them clear when |dx| ≥ W·px + m OR |dy| ≥ H·px + m,
//     where (dx, dy) is the screen offset of their anchors (ray ends).
//   - Same-side neighbours sit P = `sidePitch` apart along the branch tangent T,
//     so the size is bounded by
//       px ≤ max((P·|Tx|·z − m) / W, (P·|Ty|·z − m) / H),
//     the least over samples along the run.
// Liefs of different folders are not checked against each other: a covered
// name fades (label layers).
//
// The reference fit (liefRuns.referenceFit; off in the library default, on in
// the app and the page, desktopStyling, founder 8 December 2026): the same
// fit taken as if the run's branch stood at one direction on screen
// (liefRuns.referenceFitDeg) instead of its own tangent, handed over to the
// run's own fit as the zoom grows (referenceFitPx, cascade-pass fitOfRun).
import { sampleCurve } from "../../src/curves/sample.ts";
import type { HierarchyNode, Plant, SpacerBlock } from "../../src/types.ts";
import { leafBounds, leafPlacement, LIEF_MIN_PX, type LabelLike, type LabelMeasure, type LeafStyling } from "./leaf.ts";
import { extOf, fileTypeOf } from "./file-types.ts";
import { blockHasPicture } from "./pictures.ts";
import { wrapText, LABEL_CHAR_WIDTH_EM, LABEL_MAX_WIDTH_FACTOR } from "./label-text.ts";
import type { StylingConfig } from "./styling.ts";

/** A run's geometry for the fit, in world units (zoom-free). */
export interface RunFitGeom {
  /** Same-side spacing: pitch × 2 when files alternate sides (Infinity: no
   *  file has a neighbour on its side). */
  sidePitch: number;
  /** |Tx|, |Ty| of the branch tangent at samples along the run. */
  tx: number[];
  ty: number[];
  /** The spacing the size cap is measured on (the branch's weight); absent →
   *  sidePitch. A one- or two-file folder has no neighbours but a weight. */
  refPitch?: number | undefined;
}

/** A lief's box per px of size (em), and the largest px it holds at (the dot
 *  stage and the name stage differ in width). */
export interface FitBox { w: number; h: number; maxPx: number }

const SAMPLES = 12;

/** Each run's fit geometry by run id. */
export function runFitGeometry(plant: Plant): Map<string, RunFitGeom> {
  const out = new Map<string, RunFitGeom>();
  const branchById = new Map(plant.branches.map((b) => [b.id, b]));
  for (const b of plant.blocks) {
    if (b.kind !== "spacer" || b.role !== "liefRun") continue;
    const run = b as SpacerBlock;
    const s = run.runSpacerSize!, l = run.runLiefSize!;
    const br = branchById.get(run.branchId);
    const g: RunFitGeom = { sidePitch: (s + l) * (run.runAlternate ? 2 : 1), tx: [], ty: [] };
    const len = run.runCount! * (s + l);
    for (let i = 0; i <= SAMPLES; i++) {
      let t = 0;
      if (br && br.arcLength > 0 && run.runStart !== undefined) {
        t = sampleCurve(br.curve, Math.min(1, (run.runStart + (len * i) / SAMPLES) / br.arcLength)).tangent;
      }
      g.tx.push(Math.abs(Math.cos(t))); g.ty.push(Math.abs(Math.sin(t)));
    }
    out.set(run.id, g);
  }
  return out;
}

/** How far a lief's body can lie from its ray end, in rooms (the spacing its
 *  size is fitted on: `liefRooms`). The fit holds one side of a lief's box to
 *  its room, so the other is at most its aspect × that: 4 covers a 16:9
 *  picture on a branch at any angle and a 3:1 one with its petiole. World
 *  units, zoom-free: the culls widen by it only for liefs that can span the
 *  overscan margin, then test the body itself (deep zoom, founder 19 November
 *  2026). A body longer than this is dropped once its ray end is that far off. */
export const LIEF_REACH_ROOMS = 4;

/** A text lief's body is at most about this many times its px long (a wrapped
 *  name, its icon and petiole). */
export const TEXT_LIEF_REACH_EM = 16;

/** The share of a lief's reach a text lief takes (a picture takes it all: no
 *  maximum). A text lief holds at the text cap, then draws at deepGrowShare
 *  of its fitted size, so its body reaches that share as far; all of it only
 *  where the cap itself lets one span the margin (cap × TEXT_LIEF_REACH_EM
 *  past `marginPx`: a very small view). `fitScale`: liefRuns.fitScale, which
 *  scales the fitted size itself. */
export function textReachShare(leaf: Pick<LeafStyling, "textCapPx" | "selectedMinPx" | "deepGrowShare">, marginPx: number, fitScale = 1): number {
  if (Math.max(leaf.textCapPx, leaf.selectedMinPx) * TEXT_LIEF_REACH_EM > marginPx) return 1;
  return leaf.deepGrowShare > 0 ? Math.min(1, leaf.deepGrowShare * fitScale) : 0;
}

/** A run's same-side spacing: its pitch, × 2 when files alternate sides. */
export function runRoom(run: SpacerBlock): number {
  return ((run.runSpacerSize ?? 0) + (run.runLiefSize ?? 0)) * (run.runAlternate ? 2 : 1);
}

/** An authored lief's stand-in run id (its branch's): no block has this id. */
export function authoredRunId(branchId: string): string {
  return `authored:${branchId}`;
}

/** The fit geometry of AUTHORED liefs (real hierarchy nodes: no `countOf`),
 *  one per branch that holds any, by branch id, with the liefs it sizes
 *  (website handoff item 16, 20 November 2026). Such liefs sit among child
 *  branches in their authored order (`sort.liefsLast: false`), so they are
 *  not evenly pitched: the fit takes the LEAST distance along the branch from
 *  any of them to its nearest neighbour on the same side, lief or fork
 *  (Infinity: none has one). The cap is measured on twice the lief's slot
 *  (its spacer and itself), as for a folder of one or two files. The app's
 *  own corals hold no such liefs (its files are counted). */
export function authoredFitGeometry(plant: Plant): Map<string, { geom: RunFitGeom; liefIds: string[] }> {
  const out = new Map<string, { geom: RunFitGeom; liefIds: string[] }>();
  const branches = new Set<string>();
  for (const b of plant.blocks) if (b.kind === "lief" && b.countOf === undefined) branches.add(b.branchId);
  if (branches.size === 0) return out;
  const byId = new Map(plant.blocks.map((b) => [b.id, b]));
  for (const br of plant.branches) {
    if (!branches.has(br.id)) continue;
    // Everything that leaves the branch to a side, in branch order.
    const left: number[] = [], right: number[] = [];
    for (const id of br.blockIds) {
      const b = byId.get(id);
      if (b && (b.kind === "lief" || b.kind === "branchNode")) (b.side === "right" ? right : left).push(b.arcPosition);
    }
    left.sort((a, b) => a - b); right.sort((a, b) => a - b);
    const geom: RunFitGeom = { sidePitch: Infinity, tx: [], ty: [] };
    const liefIds: string[] = [];
    let slot = 0;
    for (let i = 0; i < br.blockIds.length; i++) {
      const b = byId.get(br.blockIds[i]!);
      if (!b || b.kind !== "lief" || b.countOf !== undefined) continue;
      liefIds.push(b.id);
      geom.tx.push(Math.abs(Math.cos(b.tangent))); geom.ty.push(Math.abs(Math.sin(b.tangent)));
      const prev = i > 0 ? byId.get(br.blockIds[i - 1]!) : undefined;
      slot = Math.max(slot, b.shortSide + (prev?.kind === "spacer" ? prev.shortSide : 0));
      for (const at of b.side === "right" ? right : left) {
        const d = Math.abs(at - b.arcPosition);
        if (d > 0 && d < geom.sidePitch) geom.sidePitch = d;
      }
    }
    if (!(slot > 0)) continue;
    geom.refPitch = 2 * slot;
    out.set(br.id, { geom, liefIds });
  }
  return out;
}

/** Each counted file lief's room by block id, in world units: its run's
 *  same-side spacing, or, in a folder of one or two files (no run), twice its
 *  branch's file slot (cascade-pass's stand-in run, `refPitch`). An authored
 *  lief (no `countOf`) has its branch's `authoredFitGeometry` room. */
export function liefRooms(plant: Plant): Map<string, number> {
  const out = new Map<string, number>();
  const roomOfBranch = new Map<string, number>();
  let counted = false;
  for (const b of plant.blocks) {
    if (b.kind === "spacer" && b.role === "liefRun") roomOfBranch.set(b.branchId, runRoom(b as SpacerBlock));
    else if (b.kind === "lief" && b.countOf !== undefined) counted = true;
  }
  // Authored liefs: the spacing their fit is taken on (as a run's), or with
  // no same-side neighbour the spacing their cap is (as a lone file's).
  for (const { geom, liefIds } of authoredFitGeometry(plant).values()) {
    const room = Number.isFinite(geom.sidePitch) ? geom.sidePitch : (geom.refPitch ?? 0);
    if (room > 0) for (const id of liefIds) out.set(id, room);
  }
  if (!counted) return out;
  let byId: Map<string, Plant["blocks"][number]> | null = null;
  let branchById: Map<string, Plant["branches"][number]> | null = null;
  const solo = new Map<string, number>();
  for (const b of plant.blocks) {
    if (b.kind !== "lief" || b.countOf === undefined) continue;
    const room = roomOfBranch.get(b.branchId);
    if (room !== undefined) { out.set(b.id, room); continue; }
    byId ??= new Map(plant.blocks.map((x) => [x.id, x]));
    branchById ??= new Map(plant.branches.map((x) => [x.id, x]));
    const ids = branchById.get(b.branchId)?.blockIds ?? [];
    const i = ids.indexOf(b.id);
    const prev = i > 0 ? byId.get(ids[i - 1]!) : undefined;
    const slot = b.shortSide + (prev?.kind === "spacer" ? prev.shortSide : 0);
    solo.set(b.branchId, Math.max(solo.get(b.branchId) ?? 0, 2 * slot));
  }
  if (solo.size > 0) {
    for (const b of plant.blocks) {
      if (b.kind !== "lief" || b.countOf === undefined) continue;
      const room = solo.get(b.branchId);
      if (room !== undefined && room > 0) out.set(b.id, room);
    }
  }
  return out;
}

/** The largest px at which liefs of box `w × h` (per px) clear their
 *  neighbours by `marginPx` at `zoom` (screen px per world unit). ≥ 0. */
export function plainFitPx(g: RunFitGeom, w: number, h: number, zoom: number, marginPx: number): number {
  const P = g.sidePitch * zoom;
  let best = Infinity;
  for (let i = 0; i < g.tx.length; i++) {
    best = Math.min(best, Math.max(fitTerm(P, g.tx[i]!, w, marginPx), fitTerm(P, g.ty[i]!, h, marginPx)));
  }
  return Math.max(0, best);
}

/** One axis's bound: (P·t − m) / size. An infinite pitch along a tangent of
 *  exactly 0 (an axis-aligned branch with no same-side neighbour, or the
 *  reference fit at 0° or 90°) is no constraint from this axis (−∞, so the
 *  other axis rules), not Infinity × 0 = NaN. */
function fitTerm(P: number, t: number, size: number, marginPx: number): number {
  if (!(size > 0)) return Infinity;
  const along = P * t;
  return along === along ? (along - marginPx) / size : -Infinity;
}

/** The fit over a box's variants (bare, with icon, with readout): the largest
 *  px some variant holds at within its own range. */
export function fitOverBoxes(g: RunFitGeom, boxes: FitBox[], zoom: number, marginPx: number): number {
  let px = 0;
  for (const b of boxes) px = Math.max(px, Math.min(plainFitPx(g, b.w, b.h, zoom, marginPx), b.maxPx));
  return px;
}

/** The size (px) at which a file's name reads: a file picked from search lands
 *  where its name is this size, a branch frame's sibling floor widens the
 *  frame only while the branch's own files stay at least this size, and the
 *  reference fit holds a run here until its own fit catches up. */
export const READING_TEXT_PX = 9;

/** The reference fit's hand-over (founder 8 December 2026; the
 *  `liefRuns.referenceFit` switch, on in the app and the page): a run's size given its own fit `own` and
 *  its fit at the reference direction `ref`, both at the same zoom, and the
 *  hold `hold` (READING_TEXT_PX):
 *    max(own, min(ref, hold))
 *  While small it is the reference fit where that is larger (a text run
 *  flatter than the reference, or pictures, near-square, on a branch either
 *  side of their diagonal, overlap their neighbours); it stops at the hold
 *  and stays there until the own fit passes it, then it is the own fit, as
 *  with the switch off. A run whose own fit is the larger keeps it. Both fits grow with
 *  zoom, so this does too: continuous, never falling. */
export function referenceFitPx(own: number, ref: number, hold: number): number {
  // A reference fit that is not a number gives no lift: the own fit stands.
  if (ref !== ref) return own;
  return Math.max(own, Math.min(ref, hold));
}

const PHI = (1 + Math.sqrt(5)) / 2;

/** A measure for contexts without one: the character-count estimate. */
export const estimateMeasure: LabelMeasure = () => (text, px) => text.length * 0.6 * px;

/** A run's lief boxes: text liefs in their variants, picture liefs (the
 *  mould, square so portraits fit too, never narrower than a text neighbour). */
export interface RunBoxes {
  text: FitBox[];
  /** The widest text box (the stagger decision's). */
  widest: FitBox;
  picture: FitBox;
  hasText: boolean;
  hasMedia: boolean;
}

/** The boxes of a run whose files are `files` (names, wrapped as the painter
 *  wraps a lief: the label basis cancels, so it is titleSize alone). Text
 *  boxes are measured with the painter's own leaf geometry at a px in each
 *  ladder range (dots, names); the readout takes no room off the lens. */
export function runFitBoxes(
  files: readonly Pick<HierarchyNode, "name" | "fileName" | "picture">[], styling: Pick<StylingConfig, "leaf" | "look" | "projection" | "pictures">,
  measure: LabelMeasure = estimateMeasure,
): RunBoxes {
  const titleSize = styling.projection.titleSize;
  const maxChars = Math.max(6, Math.floor((PHI * LABEL_MAX_WIDTH_FACTOR) / (titleSize * LABEL_CHAR_WIDTH_EM)));
  const m = measure({ kind: "lief" });
  let widestName = "", widestReal = "", widestW = -1, mostLines = "", mostReal = "", mostN = 0, hasText = false, hasMedia = false;
  for (const f of files) {
    const name = f.name ?? "";
    // A picture lief: a picture key (whatever its type) or a media file.
    // The type reads the real name; the text measured below is the title.
    const real = f.fileName ?? name;
    if (blockHasPicture({ name, ...(f.fileName !== undefined ? { fileName: f.fileName } : {}), ...(f.picture !== undefined ? { picture: f.picture } : {}) })) hasMedia = true; else hasText = true;
    const lines = wrapText(name, maxChars).filter((l) => l.trim().length > 0);
    let w = 0;
    for (const l of lines) w = Math.max(w, m(l, 1));
    if (w > widestW) { widestW = w; widestName = name; widestReal = real; }
    if (lines.length > mostN) { mostN = lines.length; mostLines = name; mostReal = real; }
  }
  const look = styling.look;
  // The two ladder ranges: the dot stage (sized by character count, no icon;
  // up to where names begin to fade in) and the name stage (icon and name).
  const dotsTop = styling.leaf.textFloorPx - Math.max(styling.leaf.turnPx, 0);
  const ranges: { at: number; maxPx: number }[] = [
    { at: Math.max(LIEF_MIN_PX, dotsTop - 0.5), maxPx: dotsTop },
    { at: styling.leaf.textFloorPx + 1, maxPx: Infinity },
  ];
  const boxAt = (name: string, real: string, px: number): { w: number; h: number } => {
    const lp: LabelLike = {
      label: name, boxLength: PHI, intrinsicFontSize: titleSize, anchorH: "left", anchorV: "middle", kind: "lief",
      fileType: fileTypeOf(real), ext: extOf(real), sizeBytes: 999.9e9, modifiedAt: "2026-12-28T00:00:00.000Z",
    };
    const pl = leafPlacement(lp, px, styling.leaf, measure, look);
    if (!pl) return { w: 0, h: 0 };
    const b = leafBounds(pl.leaf);
    return { w: (b.maxX - b.minX) / px, h: (b.maxY - b.minY) / px };
  };
  const text = ranges.map(({ at, maxPx }) => {
    const a = boxAt(widestName, widestReal, at), b = boxAt(mostLines, mostReal, at);
    return { w: Math.max(a.w, b.w), h: Math.max(a.h, b.h), maxPx };
  });
  const widest = text[text.length - 1]!;
  const em = styling.pictures.em;
  const picture = { w: Math.max(em, widest.w), h: Math.max(em, widest.h), maxPx: Infinity };
  return { text, widest, picture, hasText, hasMedia };
}
