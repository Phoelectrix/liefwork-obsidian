/**
 * World-space width of a branch's stem ribbon.
 *
 * Two factors:
 *  1. **Subtree size** (`subtreeNorm` ∈ [0,1], shaped by `subtreeExp`) maps the
 *     width across `[minWidth, maxWidth]` — thick trunks, thin twigs.
 *  2. **Relative size** — the result is multiplied by the branch's actual
 *     engine size relative to the root, `branch.shortSide / rootShortSide`
 *     (the same ratio the rays use). That ratio carries the depth taper
 *     (`childScale^(depth·phiOrder)`) AND the share taper σ, so a compressed
 *     giant gets a proportionally thinner stem. It also keeps deep ribbons
 *     proportional to their shrunk geometry instead of pinning the flat
 *     world-unit `minWidth` floor and overlapping neighbours. With the library
 *     default (childScale 1/φ, no σ) the ratio is φ^(-depth), the old
 *     fixed-per-level factor.
 *
 * The renderer still floors the *screen* width (`MIN_STEM_SCREEN_PX / scale`) so
 * thin deep ribbons stay visible when zoomed out; this only governs the
 * world-space contribution.
 */
export function stemWidthWorld(
  subtreeNorm: number,
  relativeSize: number,
  v2Stem: { minWidth: number; maxWidth: number; subtreeExp: number },
): number {
  const t = v2Stem.subtreeExp === 1
    ? subtreeNorm
    : Math.pow(subtreeNorm, v2Stem.subtreeExp);
  const base = v2Stem.minWidth + t * (v2Stem.maxWidth - v2Stem.minWidth);
  return base * relativeSize;
}
