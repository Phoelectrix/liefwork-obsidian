// Lief runs (structure-first layout, spec §4.6). A run stands in for a folder's
// interior files: it occupies exactly the arc they would, because every arc sum
// adds its sizes ONE AT A TIME (spacer, then lief, per file) — the same float
// sequence the full build produces. Never replace this loop with a product or a
// pre-summed length: that drifts (spike, 2 Oct 2026: 4.4e-11 under 1/φ sizes).
import { sampleCurve } from "../curves/sample.ts";
import { branchOrigin, liefOffset } from "./wood-offset.ts";
import type { Block, BlockId, Branch, EngineConfig, Plant, SpacerBlock, Vec2 } from "./types.ts";

/** Count-only layout (lief runs) is bit-exact only under these conditions
 *  (spike, 2 Oct 2026). `eff` is a branch's EFFECTIVE config. */
export function runsReservable(eff: EngineConfig): boolean {
  return eff.curve.curveType === "straight" && eff.sort.liefsLast === true && eff.sizing.liefTaper === 0;
}

export function isLiefRun(blk: Block): boolean {
  return blk.kind === "spacer" && blk.role === "liefRun";
}

/** With `beforeLast`, a lief run also records the cursor just before its last
 *  file (after runCount − 1 spacer+lief pairs) — the same floats, read off the
 *  same walk, so callers need not re-walk the run. */
export function advance(cursor: number, blk: Block, beforeLast?: Map<BlockId, number>): number {
  if (blk.kind === "spacer" && blk.role === "liefRun") {
    const s = blk.runSpacerSize!;
    const l = blk.runLiefSize!;
    const n = blk.runCount!;
    for (let k = 0; k < n; k++) {
      if (beforeLast !== undefined && k === n - 1) beforeLast.set(blk.id, cursor);
      cursor += s;
      cursor += l;
    }
    return cursor;
  }
  return cursor + blk.shortSide;
}

/** Side of a run's interior file k (0…runCount−1) — fillRun's rule, shared
 *  with the growth-block pass's stand-in liefs. */
export function runSideAt(run: SpacerBlock, k: number): "left" | "right" {
  if (!run.runAlternate) return "left";
  const other = run.runFirstSide === "right" ? "left" : "right";
  return k % 2 === 0 ? run.runFirstSide! : other;
}

export interface FilledBlock {
  id: BlockId;
  kind: "spacer" | "lief";
  /** Interior file index 0…runCount−1 (the folder's file index is ordinal + 1). */
  ordinal: number;
  position: Vec2;
  tangent: number;
  arcPosition: number;
  shortSide: number;
  side?: "left" | "right";
}

export interface RunIndex { branchById: Map<string, Branch>; blockById: Map<string, Block> }

export function runIndex(plant: Plant): RunIndex {
  return {
    branchById: new Map(plant.branches.map((b) => [b.id, b])),
    blockById: new Map(plant.blocks.map((b) => [b.id, b])),
  };
}

/** Interior file ordinals [k0, k1) of a run (a window of a large run). */
export interface RunRange { k0: number; k1: number }

/** Place a run's interior files exactly as the full build would (same float
 *  sequence as the place pass). Pure; ~2 µs per block. With `range`, only the
 *  files k0 ≤ k < k1 are placed: the cursor still walks every earlier file by
 *  the same two additions (spacer, then lief), so a window's blocks equal the
 *  same ids from a full fill bit for bit. */
export function fillRun(
  plant: Plant,
  run: SpacerBlock,
  index: RunIndex = runIndex(plant),
  range?: RunRange,
): FilledBlock[] {
  if (run.kind !== "spacer" || run.role !== "liefRun" || run.runStart === undefined) {
    throw new Error(`fillRun: ${run.id} is not a placed lief run`);
  }
  const notHere = (): never => { throw new Error(`fillRun: run ${run.id} does not belong to this plant`); };
  const br = index.branchById.get(run.branchId) ?? notHere();
  if (br.parentBranchId !== null && !index.blockById.get(br.parentBranchNodeId ?? "")) notHere();
  // The place pass's origin, same expression (on the parent's wood surface).
  const origin = branchOrigin(br, index.blockById, plant.anchor.position);
  const base = Number(run.id.slice("blk_".length));
  const s = run.runSpacerSize!;
  const l = run.runLiefSize!;
  const out: FilledBlock[] = [];
  let cur = run.runStart;
  const k0 = range ? Math.max(0, range.k0) : 0;
  const k1 = range ? Math.min(run.runCount!, range.k1) : run.runCount!;
  for (let k = 0; k < k0; k++) {
    cur += s;
    cur += l;
  }
  for (let k = k0; k < k1; k++) {
    for (let part = 0; part < 2; part++) {
      const size = part === 0 ? s : l;
      const c = cur + size / 2;
      const { point, tangent } = sampleCurve(br.curve, br.arcLength > 0 ? c / br.arcLength : 0);
      const fb: FilledBlock = {
        id: `blk_${base + 2 * k + part}`,
        kind: part === 0 ? "spacer" : "lief",
        ordinal: k,
        position: { x: origin.x + point.x, y: origin.y + point.y },
        tangent,
        arcPosition: c,
        shortSide: size,
      };
      if (part === 1) {
        fb.side = runSideAt(run, k);
        // Wood on: the same offset (same float expression) as the place pass.
        if (run.runWoodHalf !== undefined) {
          const o = liefOffset(tangent, fb.side, run.runWoodHalf);
          fb.position = { x: fb.position.x + o.x, y: fb.position.y + o.y };
        }
      }
      out.push(fb);
      cur += size;
    }
  }
  return out;
}
