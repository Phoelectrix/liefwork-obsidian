// The cursor light's lens (spec 2026-10-23-cursor-light-lens-design.md §2–§3):
// its size rule, and a lit folder's path. The lens's layout is the light
// projection's (light-projection.ts).
import { leafLadder, type Leaf, type MeasureLine } from "./leaf.ts";
import { nameFontPx, type LeafLabel } from "./leaf-draw.ts";
import type { CursorLightStyling, StylingConfig } from "./styling.ts";
import type { Plant } from "../../src/types.ts";

/** min(ceiling, max(px × factor, floor)); a label already above the ceiling
 *  is left at its size. For a lief the floor and the ceiling are × lensLiefScale. */
export function lensPx(px: number, cl: Pick<CursorLightStyling, "lensFactor" | "lensFloorPx" | "lensCeilingPx"> & { lensLiefScale?: number }, lief = false): number {
  const p = Math.max(0, px);
  const s = lief ? cl.lensLiefScale ?? 1 : 1;
  const ceiling = cl.lensCeilingPx * s;
  if (p >= ceiling) return p;
  return Math.min(ceiling, Math.max(p * cl.lensFactor, cl.lensFloorPx * s));
}

/** The text lens's ceiling for a label of this kind. */
export function lensCeilingFor(cl: Pick<CursorLightStyling, "lensCeilingPx"> & { lensLiefScale?: number }, lief: boolean): number {
  return cl.lensCeilingPx * (lief ? cl.lensLiefScale ?? 1 : 1);
}

/** A held lens must magnify its item by at least this much to be worth it. */
export const HELD_LENS_MIN_GAIN = 1.25;

/** Whether an item drawn at `px` is already past a held lens: the lens (the
 *  ceiling) would magnify it by less than HELD_LENS_MIN_GAIN. Such an item is
 *  "big": it has no lens and no point of light, and is styled selected itself.
 *  (A folder's name, capped under the ceiling, is big at its cap.) */
export function pastHeldLens(px: number, cl: Pick<CursorLightStyling, "lensCeilingPx"> & { lensLiefScale?: number }, lief: boolean): boolean {
  return px * HELD_LENS_MIN_GAIN >= lensCeilingFor(cl, lief);
}

/** A held item's lens size: the pointer's own lens rule (lensPx: the floor for
 *  an item too small to see, × the factor as it grows, up to the ceiling;
 *  founder, 24 November 2026), or null when the item is past a held lens
 *  (pastHeldLens: it needs no lens and has no point of light). An item not
 *  drawn at all (px 0) takes the floor. */
export function heldLensPx(px: number, cl: Pick<CursorLightStyling, "lensFactor" | "lensFloorPx" | "lensCeilingPx"> & { lensLiefScale?: number }, lief: boolean): number | null {
  return pastHeldLens(px, cl, lief) ? null : lensPx(px, cl, lief);
}

/** How the selected item is shown (spec 2026-11-26-further-refinements-design.md,
 *  goal 4): by itself ("item") when drawn at `selectedLensBelowPx` or more,
 *  else ("lens", including px 0: not drawn) by its lens. Never both. */
export function selectedShownBy(px: number, cl: Pick<CursorLightStyling, "selectedLensBelowPx">): "item" | "lens" {
  return px >= cl.selectedLensBelowPx ? "item" : "lens";
}

/** What the selection rule reads of a label as it is drawn. */
export type SelectedLabel = Pick<LeafLabel, "px" | "fontPx" | "textAllowed" | "textAlpha" | "lp"> & { culled?: boolean };

/** Whether a selected label's name is drawn, so it can show itself inverted:
 *  not culled, not faded away (textAlpha 0), at or above its kind's text floor, its text
 *  allowed and not laddered away, and not a picture lief (whose name shows
 *  only in its lens). */
export function selectedNameShown(it: SelectedLabel, leaf: Leaf | null, styling: StylingConfig): boolean {
  if (it.culled === true || leaf?.shape === "picture" || !((it.textAlpha ?? 1) > 0)) return false;
  const floorPx = it.lp.kind === "meristem" ? styling.leaf.meristemTextFloorPx : styling.leaf.textFloorPx;
  return it.fontPx >= floorPx && it.textAllowed && leafLadder(it.px, styling.leaf, it.lp.kind).text > 0;
}

/** THE rule for how the selected item is shown (spec
 *  2026-11-26-further-refinements-design.md, goal 4), read by the light
 *  overlay (no lens when true) and by the main canvas (styled selected when
 *  true), so the two never drift: true — by itself — when drawn
 *  (`undrawn` false) with its name drawn at selectedLensBelowPx or more
 *  (selectedShownBy of its drawn font px, nameFontPx) and shown
 *  (selectedNameShown); else by its lens. A picture lief keeps the held
 *  lens's older rule (coordinator's ruling, 26 November 2026): by itself
 *  only once drawn and past a held lens (pastHeldLens). */
export function selectedShowsItself(it: SelectedLabel, leaf: Leaf | null, undrawn: boolean, styling: StylingConfig): boolean {
  if (undrawn) return false;
  const cl = styling.cursorLight;
  if (leaf?.shape === "picture") return pastHeldLens(it.px, cl, it.lp.kind === "lief");
  return selectedShownBy(nameFontPx(it, leaf !== null), cl) === "item" && selectedNameShown(it, leaf, styling);
}

/** Folder path lookup for one plant: a folder's ancestor names down to its
 *  own, the root's omitted unless includeRoot. [] for anything else. */
export function folderPathIndex(plant: Plant, includeRoot: boolean): (blockId: string) => string[] {
  const branchById = new Map(plant.branches.map((b) => [b.id, b]));
  const nameByBranch = new Map<string, string>();
  const branchOfMeristem = new Map<string, string>();
  for (const b of plant.blocks) {
    if (b.kind !== "meristem") continue;
    nameByBranch.set(b.branchId, (b as { name?: string }).name ?? "");
    branchOfMeristem.set(b.id, b.branchId);
  }
  const memo = new Map<string, string[]>();
  return (blockId) => {
    const hit = memo.get(blockId);
    if (hit) return hit;
    const out: string[] = [];
    let br = branchById.get(branchOfMeristem.get(blockId) ?? "");
    while (br) {
      const parent = br.parentBranchId === null ? undefined : branchById.get(br.parentBranchId);
      if (parent || includeRoot) out.unshift(nameByBranch.get(br.id) ?? "");
      br = parent;
    }
    memo.set(blockId, out);
    return out;
  };
}

/** The path joined with " / ", cut from the left ("… / ") until it fits
 *  maxWidthPx, measured by `measure` (the path's face, from the measure cache). */
export function fitPath(names: readonly string[], maxWidthPx: number, fontPx: number, measure: MeasureLine): string {
  const width = (s: string): number => measure(s, fontPx);
  const full = names.join(" / ");
  if (names.length <= 1 || width(full) <= maxWidthPx) return full;
  for (let i = 1; i < names.length; i++) {
    const s = "… / " + names.slice(i).join(" / ");
    if (width(s) <= maxWidthPx) return s;
  }
  return "… / " + names[names.length - 1];
}

/** One line of text within `maxWidthPx`: whole when it fits, else its longest
 *  prefix that fits with a trailing "…" (the caption's clamp, as fitPath's). */
export function fitLine(text: string, maxWidthPx: number, fontPx: number, measure: MeasureLine): string {
  if (measure(text, fontPx) <= maxWidthPx) return text;
  let lo = 0, hi = text.length; // the longest prefix length whose "prefix…" fits, by bisection
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + "…", fontPx) <= maxWidthPx) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + "…";
}

/** Path text size for a lens: 0.6 × the lens, at least 9 px. */
export function pathPx(lensPxValue: number): number {
  return Math.max(9, Math.round(0.6 * lensPxValue));
}
