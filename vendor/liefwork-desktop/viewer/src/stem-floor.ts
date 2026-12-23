// The stem floor (refinements spec 2026-10-28, §4): while a branch's folder
// name shows, its wood is never narrower on screen than `wood.floorPx`. The
// floor fades with the name's text alpha; a branch whose name is hidden is
// unchanged (it thins and culls to a speck as before).

/** The floor's alpha for a branch: the name's text alpha, 0 when the floor is
 *  off or the name is hidden (a culled name already has alpha 0). */
export function stemFloorAlpha(nameTextAlpha: number, floorPx: number): number {
  if (!(floorPx > 0) || !(nameTextAlpha > 0)) return 0;
  return Math.min(1, nameTextAlpha);
}
