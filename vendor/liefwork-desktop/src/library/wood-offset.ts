import type { Vec2 } from "./types.ts";

/** A lief's outward offset off its branch's centreline (woodblocks spec
 *  2026-10-26, "Liefs never overlap the wood"): `woodHalf` along the normal
 *  `tangent − π/2` for "left" (and undefined) or `tangent + π/2` for "right" —
 *  the `liefSunAzimuth` convention at `liefRelativeAngle = π/2`.
 *
 *  The SINGLE expression for the offset: the place pass, `fillRun` and the
 *  growth-block pass (with its BN-local `alpha` as the tangent) all call this,
 *  so a count-only build and the full build add the same floats. */
export function liefOffset(tangent: number, side: "left" | "right" | undefined, woodHalf: number): Vec2 {
  const a = side === "right" ? tangent + Math.PI / 2 : tangent - Math.PI / 2;
  return { x: woodHalf * Math.cos(a), y: woodHalf * Math.sin(a) };
}

/** Where a child branch sits on its parent's wood (woodblocks, "branches on
 *  the surface"): `parentWoodHalf` out from the parent branch node's centre,
 *  square to the parent's tangent, on the side the child departs toward (the
 *  sign of sin(departureAngle)). So as the parent thickens its children move
 *  out with its surface, as the liefs do. Zero with wood off (undefined half)
 *  and for a child leaving straight along the parent. */
export function seatOffset(parentTangent: number, departureAngle: number, parentWoodHalf: number | undefined): Vec2 {
  const side = Math.sign(Math.sin(departureAngle));
  if (parentWoodHalf === undefined || parentWoodHalf === 0 || side === 0) return { x: 0, y: 0 };
  const a = parentTangent + side * (Math.PI / 2);
  return { x: parentWoodHalf * Math.cos(a), y: parentWoodHalf * Math.sin(a) };
}

/** A branch's world origin (where its curve's relative points are added): the
 *  plant anchor for the stem, else its parent branch node's centre moved out
 *  to the parent's wood surface (`seatOffset`). The SINGLE expression: the
 *  place pass, fillRun and the viewer all call this, so they add the same floats. */
export function branchOrigin(
  br: { parentBranchId: string | null; parentBranchNodeId?: string | null; departureAngle: number },
  blockById: { get(id: string): { position: Vec2; tangent?: number; woodHalf?: number } | undefined },
  anchor: Vec2,
): Vec2 {
  if (br.parentBranchId === null || !br.parentBranchNodeId) return anchor;
  const bn = blockById.get(br.parentBranchNodeId);
  if (!bn) return anchor;
  if (bn.woodHalf === undefined || bn.tangent === undefined) return bn.position;
  const o = seatOffset(bn.tangent, br.departureAngle, bn.woodHalf);
  if (o.x === 0 && o.y === 0) return bn.position;
  return { x: bn.position.x + o.x, y: bn.position.y + o.y };
}
