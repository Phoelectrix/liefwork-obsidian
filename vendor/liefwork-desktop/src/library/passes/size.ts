import type { EngineConfig } from "../types.ts";
import type { StructureOutput } from "./structure.ts";
import { PHI } from "../../constants.ts";
import { advance } from "../lief-run.ts";

function shortSideForDepth(cfg: EngineConfig, depth: number): number {
  const { baseSize, childScale, phiOrder } = cfg.sizing;
  return baseSize * Math.pow(childScale, depth * phiOrder);
}

/** Baked label size for a labelled block (lief/meristem). Text sizing rides
 *  the block's shortSide curve, reshaped by two knobs:
 *  labelSize = textScale · S · (S / baseSize)^(textContrast − 1) — i.e. an
 *  exponent on the existing size curve around the `baseSize` pivot (sizes at
 *  the pivot are contrast-invariant; >1 widens the spread across depth, <1
 *  flattens it toward uniform). At the defaults (both 1) the exponent is 0 and
 *  Math.pow(x, 0) === 1, so the result is bit-for-bit S — today's label basis. */
function labelSizeFor(cfg: EngineConfig, shortSide: number): number {
  const { baseSize, textScale = 1, textContrast = 1 } = cfg.sizing;
  return textScale * shortSide * Math.pow(shortSide / baseSize, textContrast - 1);
}

export function sizePass(s: StructureOutput, cfg: EngineConfig): StructureOutput {
  const effFor = (branchId: string): EngineConfig =>
    s.effectiveConfig.get(branchId) ?? cfg;

  const blockById = new Map(s.blocks.map((b) => [b.id, b]));
  // Share taper (sizing.compressStrength): per-branch scale σ on S. Absent
  // when off, so every size below keeps its untapered float.
  const sigma = s.compressScale;

  // Phase 1: assign shortSides.
  for (const br of s.branches) {
    const eff = effFor(br.id);
    // A pseudo-branch is sized from its real folder (depth − level), tapered
    // by the frond's own levelScale per level, then the fold step: φ^foldStep
    // (once) or φ^(foldStep·level). So sizing.childScale is the taper between
    // real branches only. 1 / plain depth size on every real branch.
    const fr = br.frond && eff.frond ? { f: eff.frond, level: br.frond.level } : undefined;
    const fold = fr
      ? Math.pow(PHI, fr.f.foldStep * (fr.f.foldMode === "perLevel" ? fr.level : 1))
      : 1;
    const sg = (sigma ? sigma.get(br.id)! : 1) * fold;
    // Depth size of this branch (k = 0) or its meristem (k = 1, one level up).
    const depthSize = (k: number): number => fr
      ? shortSideForDepth(eff, br.depth - fr.level) * Math.pow(fr.f.levelScale, (fr.level - k) * eff.sizing.phiOrder)
      : shortSideForDepth(eff, br.depth - k);
    const S = sigma || fr ? depthSize(0) * sg : depthSize(0);
    br.shortSide = S;
    const spacerSize = S * eff.sizing.spacerRatio;
    const g = eff.sizing.growthFactor ?? 1;
    let liefIndex = 0;

    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (!blk) continue;
      if (blk.kind === "spacer" && blk.role === "liefRun") {
        if (eff.sizing.liefTaper !== 0) {
          throw new Error("lief runs require sizing.liefTaper === 0 (see canReserveRuns)");
        }
        // Interior files: liefIndex ≥ 1 here (the first file is a real block),
        // so they take the shrinking-g size, never the first-lief stub floor.
        blk.runSpacerSize = spacerSize * g;
        blk.runLiefSize = S * Math.pow(PHI, eff.sizing.liefTaper * liefIndex) * g;
        blk.shortSide = 0;
        liefIndex += blk.runCount!;
      } else if (blk.kind === "spacer") {
        blk.shortSide = spacerSize * g;
      } else if (blk.kind === "lief") {
        const taper = Math.pow(PHI, eff.sizing.liefTaper * liefIndex);
        const liefG = liefIndex === 0 ? 1 : g; // first lief is the stub floor — never shrinks
        blk.shortSide = S * taper * liefG;
        blk.labelSize = labelSizeFor(eff, blk.shortSide);
        liefIndex++;
      } else if (blk.kind === "branchNode") {
        blk.shortSide = S * g;
      } else if (blk.kind === "meristem") {
        blk.shortSide = sigma || fr ? depthSize(1) * sg : depthSize(1);
        blk.labelSize = labelSizeFor(eff, blk.shortSide);
      } else if (blk.kind === "growthBlock") {
        switch (blk.subtype) {
          case "fwd-tangent":
          case "bwd-tangent":
            blk.shortSide = 0; // filled by growthBlockPass
            break;
          case "child-axis":
            blk.shortSide = S * eff.clearance.childAxisGrowthBlockFactor * g;
            break;
          case "meristem-in":
            blk.shortSide = S * eff.clearance.meristemInFactor * g;
            break;
          case "meristem-out":
            blk.shortSide = S * eff.clearance.meristemOutFactor * g;
            break;
        }
      }
    }
  }

  // The frond curve (founder's trial, 8 December 2026): pseudo-stems only, a
  // gentle curve (curves/gentle.ts) of `bendDeg`, bending back toward the
  // parent's heading (the side opposite its departure, so a frond's two
  // sides mirror). The bend is held to 0…45°: clearance models every stem as
  // straight, and a stem bent away from its parent crosses its neighbours
  // (−20° made 3 crossings, −45° 9, in review), while 0…45° toward it made
  // none. Reads the ROOT config, like the frond itself. Off: every curve below
  // is untouched.
  const fc = cfg.frond;
  const frondTurn = fc?.enabled === true && fc.curve === "gentle"
    ? (Math.min(45, Math.max(0, fc.bendDeg ?? 0)) * Math.PI) / 180 : 0;

  // Phase 2: arcLength = sum of shortSides; attach CurveSpec.
  for (const br of s.branches) {
    const eff = effFor(br.id);
    let arc = 0;
    for (const blockId of br.blockIds) {
      const blk = blockById.get(blockId);
      if (blk) arc = advance(arc, blk);
    }
    br.arcLength = arc;
    if (frondTurn !== 0 && br.frond) {
      br.curve = { type: "gentle", arcLength: arc, originAngle: 0, gentle: { turn: -Math.sign(br.departureAngle) * frondTurn } };
      continue;
    }
    br.curve = {
      type: eff.curve.curveType,
      arcLength: arc,
      originAngle: 0,
      ...(eff.curve.curveType === "bough" ? { bough: eff.curve.boughParams } : {}),
    };
  }

  return s;
}
