// The branch lights its folder (spec 2026-10-25-text-folders-branch-light §Goals 5,
// founder 25 Oct; refinements 2026-10-28 §3): the cursor on a branch takes that
// branch's folder name as the light's lens, and a click there selects it (a
// drawn label under the cursor still wins — the skeleton's `yields`). Pure:
// the skeleton feeds it the stems under the cursor.

/** "On the branch": within the stem's half drawn width (or the wood's edge) plus this (CSS px). */
export const STEM_HOVER_MARGIN_PX = 4;

/** Hysteresis at the reach edge: the branch already promoted keeps its folder
 *  until the cursor is this much (CSS px) beyond the plain reach. */
export const STEM_HOVER_EXIT_PX = 1;

/** A stem near the cursor: `d` is screen px to its centreline, `widthPx` its
 *  drawn width (stemScreenWidth) — or, on a plant with wood, the wood's full
 *  on-screen width at the hit point (2 · halfAt · scale), so the reach below is
 *  the wood's edge plus the margin. */
export interface StemHit { branchId: string; d: number; widthPx: number }

/** The branch whose folder the light takes (and a click selects): the stem
 *  nearest the cursor, when the cursor is on it and the branch has a folder
 *  item. Otherwise null (a farther stem never promotes).
 *  `held`, the branch promoted now, stays on STEM_HOVER_EXIT_PX farther out. */
export function branchToLight(
  stems: readonly StemHit[],
  hasFolder: (branchId: string) => boolean,
  held?: string | null,
): string | null {
  let near: StemHit | null = null;
  for (const s of stems) if (!near || s.d < near.d) near = s;
  if (!near) return null;
  const reach = near.widthPx / 2 + STEM_HOVER_MARGIN_PX + (near.branchId === held ? STEM_HOVER_EXIT_PX : 0);
  if (!(near.d <= reach)) return null;
  if (!hasFolder(near.branchId)) return null;
  return near.branchId;
}
