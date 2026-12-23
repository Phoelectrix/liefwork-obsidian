// Span labels fit their gaps (spec 2026-10-24 §2): a fronded folder's
// pseudo-branches depart its stem at spaced intervals; each carries a span
// label ("3–5 Nov", or "3 Nov" for one day). Spans departing one stem form a group; the
// group's median gap caps its labels' size and, below the legibility floor,
// thins them evenly (every 2nd, 4th, ...). A group of one is left alone.
import type { Plant } from "../../src/types.ts";

export interface SpanGroup {
  parentBranchId: string;
  spans: { branchId: string; arc: number }[];
}

export interface SpanLabelPlan { capPx: number; thinned: boolean }

/** Every frond pseudo-branch grouped by the stem it departs from; spans sorted by arc. */
export function spanGroupsFor(plant: Plant): SpanGroup[] {
  // Only the departure nodes' arcs are needed: index those, not every block
  // (a 150k-block plant spent ~0.15 s on the full map per rebuild).
  const want = new Set<string>();
  for (const b of plant.branches) if (b.frond && b.parentBranchId && b.parentBranchNodeId) want.add(b.parentBranchNodeId);
  const arcOf = new Map<string, number>();
  if (want.size > 0) for (const k of plant.blocks) if (want.has(k.id)) arcOf.set(k.id, k.arcPosition);
  const groups = new Map<string, SpanGroup>();
  for (const b of plant.branches) {
    if (!b.frond || !b.parentBranchId || !b.parentBranchNodeId) continue;
    const arc = arcOf.get(b.parentBranchNodeId);
    if (arc === undefined) continue;
    let g = groups.get(b.parentBranchId);
    if (!g) groups.set(b.parentBranchId, (g = { parentBranchId: b.parentBranchId, spans: [] }));
    g.spans.push({ branchId: b.id, arc });
  }
  const out = [...groups.values()];
  for (const g of out) g.spans.sort((a, b) => a.arc - b.arc);
  return out;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Per pseudo-branch id: the size cap and whether its label is thinned out.
 *  A group of fewer than two spans has no entries. */
export function spanLabelPlan(
  groups: SpanGroup[], scale: number, share: number, floorPx: number,
): Map<string, SpanLabelPlan> {
  const out = new Map<string, SpanLabelPlan>();
  for (const g of groups) {
    const n = g.spans.length;
    if (n < 2) continue;
    const diffs: number[] = [];
    for (let i = 1; i < n; i++) diffs.push(g.spans[i]!.arc - g.spans[i - 1]!.arc);
    const gap = median(diffs);
    const unit = share * gap * scale;
    let k = 1;
    while (unit * k < floorPx && k < n) k *= 2;
    const capPx = unit * k;
    g.spans.forEach((s, i) => out.set(s.branchId, { capPx, thinned: i % k !== 0 }));
  }
  return out;
}
