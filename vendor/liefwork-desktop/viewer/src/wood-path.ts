// A band polygon's Path2D (wood-geometry.ts outlines), built on its first use
// and kept with the polygon: the wood pass batches them with one addPath each
// (a per-point lineTo is a binding call per vertex), and the cursor light's
// stem pool fills the outer one.

const bandPaths = new WeakMap<Float64Array, Path2D>();

/** The closed Path2D of `poly` (world x, y pairs), cached per polygon. */
export function bandPath(poly: Float64Array): Path2D {
  let p = bandPaths.get(poly);
  if (!p) {
    p = new Path2D();
    p.moveTo(poly[0]!, poly[1]!);
    for (let j = 2; j < poly.length; j += 2) p.lineTo(poly[j]!, poly[j + 1]!);
    p.closePath();
    bandPaths.set(poly, p);
  }
  return p;
}
