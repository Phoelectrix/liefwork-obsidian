// Agent pips: a row of filled dots just past a folder's name, one per terminal
// bound to the folder, in tab order (spec 2026-11-18 "The colour link"). Pure
// layout and hit test, in screen px; the label painter draws them
// (leaf-draw.ts) and the mount hit-tests them (mount-plant.ts).

export interface Pip { cx: number; cy: number; r: number; color: string; index: number }

/** Where a name ends, for the marks past it. */
export interface NameEnd { endX: number; midY: number; textHeight: number; dir: 1 | -1 }

/** The pips past a name whose end is at `endX` (in its reading direction
 *  `dir`), centred on its mid-height `midY`: radius a quarter of the text
 *  height (1.5 px at least), the first centre two radii past the end, each next
 *  one 2.6 radii further. `startSlot` slots are left free first (the seed
 *  badge takes the first, and sits SEED_BADGE_EXTRA_R radii further out, so
 *  pips after it move out by as much). */
export function layoutPips(label: NameEnd, colors: readonly string[], startSlot = 0): Pip[] {
  const r = Math.max(1.5, label.textHeight * 0.25);
  const x0 = label.endX + label.dir * (r * 2 + (startSlot > 0 ? r * SEED_BADGE_EXTRA_R : 0));
  return colors.map((color, index) => ({ cx: x0 + label.dir * (startSlot + index) * (r * 2.6), cy: label.midY, r, color, index }));
}

/** How much further out than a pip the seed badge's ring sits, in radii. A
 *  ring two radii past the name's advance touched the last letter of a name
 *  that ends flush, as capitals do ("…CHECK"); one radius more parts it from
 *  any letter (founder's recheck, 17 December). */
export const SEED_BADGE_EXTRA_R = 1;

/** The seed badge (a seeded coral root, the Obsidian plugin's setSeedBadges):
 *  a ring past the name, a pip's size, SEED_BADGE_EXTRA_R radii further out
 *  than a first pip. */
export function layoutSeedBadge(label: NameEnd): { cx: number; cy: number; r: number } {
  const r = Math.max(1.5, label.textHeight * 0.25);
  return { cx: label.endX + label.dir * (r * (2 + SEED_BADGE_EXTRA_R)), cy: label.midY, r };
}

/** The pip nearest (x, y) whose centre is within max(r, minHitPx / 2) of it:
 *  a pointer target of at least minHitPx across, whatever the pip's size. */
export function pipAt(pips: readonly Pip[], x: number, y: number, minHitPx = 14): Pip | null {
  let best: Pip | null = null;
  let bestD = Infinity;
  for (const p of pips) {
    const d = Math.hypot(x - p.cx, y - p.cy);
    if (d <= Math.max(p.r, minHitPx / 2) && d < bestD) { best = p; bestD = d; }
  }
  return best;
}
