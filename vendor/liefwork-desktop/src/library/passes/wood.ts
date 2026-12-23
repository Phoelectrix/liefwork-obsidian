import type { EngineConfig } from "../types.ts";
import type { StructureOutput } from "./structure.ts";

/** The wood width pass (woodblocks spec 2026-10-26): Leonardo's rule with a
 *  per-level fade. Opt-in — a no-op (returns `s` untouched) unless
 *  `cfg.wood.enabled === true`. Reads the ROOT config only, like `frond`.
 *
 *  Walking each branch from its tip to its base, the width starts at the
 *  branch's tip width (tipRatio · S) and grows at every real branch node:
 *  w^Δ = w^Δ + (fade · childBaseFull)^Δ. A term below minContribution · tip is
 *  dropped. A frond pseudo-branch adds × frondWeight (0 = nothing upward).
 *  Sets `woodHalf` (half-width) on every block, `tipWoodHalf`/`baseWoodHalf`
 *  on every branch, and `runWoodHalf` on lief-run spacers (fillRun's offset).
 *  Branches are in DFS preorder, so reverse order visits
 *  children before parents. */
export function woodPass(s: StructureOutput, cfg: EngineConfig): StructureOutput {
  const wood = cfg.wood;
  if (wood?.enabled !== true) return s;
  const { tipRatio, exponent: delta, fade, minContribution } = wood;
  const countTwigs = wood.countTwigs === true;
  const frondWeight = wood.frondWeight ?? 0;
  const frondTipShare = wood.frondTipShare ?? 1;
  const frondMaxShare = wood.frondMaxShare ?? 1;
  /** Each branch's twig count (u), read by its parent; a frond's may be < 1. */
  const units = new Map<string, number>();

  const blockById = new Map(s.blocks.map((b) => [b.id, b]));
  const branchById = new Map(s.branches.map((b) => [b.id, b]));

  for (let bi = s.branches.length - 1; bi >= 0; bi--) {
    const br = s.branches[bi]!;
    const tip = br.shortSide * tipRatio;
    // countTwigs: the pipe model in twig units — every folder is one twig, so a
    // branch's cross-section (u^Δ) is the number of twigs it carries, faded per
    // level; its width is its own tip width × u. Otherwise widths add directly.
    // A frond pseudo-branch is frondWeight of a twig (its own share only, so
    // weights never compound down a frond and a stem is never thinner than
    // the branches it carries).
    const isFrond = br.frond !== undefined;
    let u = isFrond ? frondWeight : 1;
    let w = tip;
    br.tipWoodHalf = tip / 2;
    // A pseudo-branch is drawn thinner than any real branch: frondTipShare of
    // a tip, growing with its twig count, never past frondMaxShare.
    const frondDrawn = (): number => tip * Math.min(frondMaxShare, frondTipShare * Math.max(1, u));
    if (isFrond) { w = frondDrawn(); br.tipWoodHalf = w / 2; }
    for (let i = br.blockIds.length - 1; i >= 0; i--) {
      const blk = blockById.get(br.blockIds[i]!);
      if (!blk) continue;
      if (blk.kind === "branchNode") {
        const child = branchById.get(blk.childBranchId);
        const childFrond = child?.frond !== undefined;
        const weight = childFrond ? frondWeight : 1;
        if (child && weight > 0 && child.baseWoodHalf !== undefined) {
          if (countTwigs) {
            const term = fade * (childFrond ? (units.get(child.id) ?? 0) : child.baseWoodHalf / child.tipWoodHalf!);
            if (term >= minContribution) {
              u = Math.pow(Math.pow(u, delta) + Math.pow(term, delta), 1 / delta);
              w = isFrond ? frondDrawn() : tip * Math.max(1, u);
            }
          } else {
            const term = fade * weight * (child.baseWoodHalf * 2);
            if (term >= minContribution * tip) {
              w = Math.pow(Math.pow(w, delta) + Math.pow(term, delta), 1 / delta);
            }
          }
        }
      }
      blk.woodHalf = w / 2;
      if (blk.kind === "spacer" && blk.role === "liefRun") blk.runWoodHalf = blk.woodHalf;
    }
    br.baseWoodHalf = w / 2;
    units.set(br.id, u);
  }
  return s;
}
