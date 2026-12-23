import type { Bounds, EngineConfig, Plant, SpacerBlock, Vec2 } from "../types.ts";
import type { GrowthBlockOutput } from "./growth-block.ts";
import { sampleCurve } from "../../curves/sample.ts";
import { advance, fillRun, type RunIndex } from "../lief-run.ts";
import { branchOrigin, liefOffset } from "../wood-offset.ts";
export interface PlaceOutput extends GrowthBlockOutput { bounds: Bounds; }

export function placePass(g: GrowthBlockOutput, _cfg: EngineConfig): PlaceOutput {
  const minBounds: Vec2 = { x: Infinity, y: Infinity };
  const maxBounds: Vec2 = { x: -Infinity, y: -Infinity };
  const track = (p: Vec2): void => {
    if (p.x < minBounds.x) minBounds.x = p.x;
    if (p.y < minBounds.y) minBounds.y = p.y;
    if (p.x > maxBounds.x) maxBounds.x = p.x;
    if (p.y > maxBounds.y) maxBounds.y = p.y;
  };

  const blockById = new Map(g.blocks.map((b) => [b.id, b]));
  // For fillRun on wood-on runs (below): the branch and block maps it reads.
  const runIdx: RunIndex = { branchById: new Map(g.branches.map((b) => [b.id, b])), blockById };

  const byDepthAsc = [...g.branches].sort((a, b) => a.depth - b.depth);

  for (const br of byDepthAsc) {
    let origin: Vec2;
    let originAngle: number;
    if (br.parentBranchId === null) {
      origin = g.anchor.position;
      originAngle = g.anchor.orientationAngle + br.departureAngle;
    } else {
      const bn = blockById.get(br.parentBranchNodeId!)!;
      // Wood on: on the parent's surface, not its centreline (branchOrigin).
      origin = branchOrigin(br, blockById, g.anchor.position);
      originAngle = bn.tangent + br.departureAngle;
    }
    br.curve.originAngle = originAngle;

    const minB: Vec2 = { x: Infinity, y: Infinity };
    const maxB: Vec2 = { x: -Infinity, y: -Infinity };
    const trackBranch = (p: Vec2, halfExtent: number): void => {
      if (p.x - halfExtent < minB.x) minB.x = p.x - halfExtent;
      if (p.y - halfExtent < minB.y) minB.y = p.y - halfExtent;
      if (p.x + halfExtent > maxB.x) maxB.x = p.x + halfExtent;
      if (p.y + halfExtent > maxB.y) maxB.y = p.y + halfExtent;
    };

    let cursor = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId)!;
      if (blk.kind === "spacer" && blk.role === "liefRun") {
        // Reserved interior files: record where they start; fillRun places them
        // on demand. Their boxes lie between the real first/last files' boxes on
        // a straight branch, so with wood off the branch and plant bounds are already exact
        // (a curved one tracks them all, below).
        blk.runStart = cursor;
        cursor = advance(cursor, blk);
        // Wood on: interior files alternate sides, so the run's own extreme
        // liefs can reach past the endpoints' boxes (by 2·woodHalf across).
        // Each side's files lie on a straight line, monotone in arc, so the
        // first and last interior files bound them all: track those, placed
        // by fillRun itself — the same floats as the full build.
        if (br.curve.type !== "straight") {
          // A curved stem (the frond curve) bows its files off the line
          // between the endpoints: track every file and spacer, placed by
          // fillRun, exactly as the full build tracks its blocks.
          const run = blk as SpacerBlock;
          for (const fb of fillRun(g as unknown as Plant, run, runIdx)) {
            track(fb.position);
            trackBranch(fb.position, fb.kind === "lief" && run.runWoodHalf !== undefined ? Math.max(fb.shortSide, run.runWoodHalf) : fb.shortSide);
          }
        } else if (blk.runWoodHalf !== undefined) {
          const run = blk as SpacerBlock;
          const n = run.runCount!;
          const ends = [...fillRun(g as unknown as Plant, run, runIdx, { k0: 0, k1: 1 }),
            ...fillRun(g as unknown as Plant, run, runIdx, { k0: n - 1, k1: n })];
          for (const fb of ends) {
            if (fb.kind !== "lief") continue;
            track(fb.position);
            trackBranch(fb.position, Math.max(fb.shortSide, run.runWoodHalf!));
          }
        }
        continue;
      }
      const centerArc = cursor + blk.shortSide / 2;
      const t = br.arcLength > 0 ? centerArc / br.arcLength : 0;
      const { point, tangent } = sampleCurve(br.curve, t);
      const worldPoint: Vec2 = { x: origin.x + point.x, y: origin.y + point.y };
      // Wood on: a lief clears its wood — woodHalf out along its own side's
      // normal (liefOffset; fillRun and the growth-block pass use the same
      // expression). Wood off: untouched, bit-identical.
      let position = worldPoint;
      if (blk.kind === "lief" && blk.woodHalf !== undefined) {
        const o = liefOffset(tangent, blk.side, blk.woodHalf);
        position = { x: worldPoint.x + o.x, y: worldPoint.y + o.y };
      }
      blk.position = position;
      blk.arcPosition = centerArc;
      blk.tangent = tangent;
      blk.rotation = tangent;
      track(position);
      trackBranch(position, blk.woodHalf === undefined ? blk.shortSide : Math.max(blk.shortSide, blk.woodHalf));
      cursor = advance(cursor, blk);
    }

    br.bounds = {
      min: Number.isFinite(minB.x) ? minB : { x: origin.x, y: origin.y },
      max: Number.isFinite(maxB.x) ? maxB : { x: origin.x, y: origin.y },
    };
    // Capture the LOCAL box (this branch's own blocks only) as a deep copy
    // BEFORE the depth-descending union pass below overwrites br.bounds with
    // the subtree AABB. Copy (not alias) so the union can't mutate localBounds.
    br.localBounds = {
      min: { x: br.bounds.min.x, y: br.bounds.min.y },
      max: { x: br.bounds.max.x, y: br.bounds.max.y },
    };
  }

  // Propagate descendants' bounds up parent chains.
  const childrenOf = new Map<string | null, typeof g.branches[number][]>();
  for (const b of g.branches) {
    const arr = childrenOf.get(b.parentBranchId) ?? [];
    arr.push(b);
    childrenOf.set(b.parentBranchId, arr);
  }
  const byDepthDesc = [...g.branches].sort((a, b) => b.depth - a.depth);
  for (const br of byDepthDesc) {
    const kids = childrenOf.get(br.id);
    if (!kids) continue;
    for (const k of kids) {
      if (k.bounds.min.x < br.bounds.min.x) br.bounds.min.x = k.bounds.min.x;
      if (k.bounds.min.y < br.bounds.min.y) br.bounds.min.y = k.bounds.min.y;
      if (k.bounds.max.x > br.bounds.max.x) br.bounds.max.x = k.bounds.max.x;
      if (k.bounds.max.y > br.bounds.max.y) br.bounds.max.y = k.bounds.max.y;
    }
  }

  const bounds: Bounds = {
    min: Number.isFinite(minBounds.x) ? minBounds : { x: 0, y: 0 },
    max: Number.isFinite(maxBounds.x) ? maxBounds : { x: 0, y: 0 },
  };

  return { ...g, bounds };
}
