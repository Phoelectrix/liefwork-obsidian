import type { EngineConfig, GrowthEvent, HierarchyInput, Plant, PlantMetadata } from "./types.ts";
import { LIBRARY_ENGINE_VERSION } from "./constants.ts";
import { SCHEMA_VERSION } from "../constants.ts";
import { validateHierarchy } from "./validation.ts";
import { structurePass } from "./passes/structure.ts";
import { anglePass } from "./passes/angle.ts";
import { sizePass } from "./passes/size.ts";
// spiralLayoutPass is shelved for v1 (archive feature tabled) — kept dormant.
import { growthBlockPass } from "./passes/growth-block.ts";
import { woodPass } from "./passes/wood.ts";
import { placePass } from "./passes/place.ts";
import { tagPass } from "./passes/tag.ts";

function stableStringify(x: unknown): string {
  return JSON.stringify(x, (_: string, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v).sort().reduce((o: Record<string, unknown>, k) => {
          o[k] = (v as Record<string, unknown>)[k]; return o;
        }, {})
      : v,
  );
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/** Throw as build() does when `hierarchy` has validation errors. For builders
 *  that transform the hierarchy before build() (the count-plant path drops
 *  file nodes), so the full input is still checked. */
export function assertValidHierarchy(hierarchy: HierarchyInput): void {
  const validation = validateHierarchy(hierarchy);
  if (validation.errors.length) {
    throw new Error(
      "HierarchyInput validation failed:\n" +
        validation.errors.map((e) => `  - ${e.hierarchyId ?? "?"}: ${e.message}`).join("\n"),
    );
  }
}

export function build(
  hierarchy: HierarchyInput,
  eventLog: GrowthEvent[] | undefined,
  config: EngineConfig,
): Plant {
  assertValidHierarchy(hierarchy);

  const s = structurePass(hierarchy, config);
  anglePass(s, config);
  const sized = woodPass(sizePass(s, config), config);
  // spiralLayoutPass is SHELVED for the v1 launch (archive feature tabled) — not
  // applied, so no `kind: archive` folder renders as a spiral. The pass + its
  // tests are kept dormant for a future re-enable. See [[Archiving]].
  // Any pass inserted before growthBlockPass (incl. the spiral pass if re-enabled)
  // must preserve growth-block's documented invariants (block `index` = position in
  // `blockIds`; bwd GB at BN index − 1; BNs on a chain in ascending index; child
  // depth = parent depth + 1) — see the invariants block in growth-block.ts.
  const g = growthBlockPass(sized, config, hierarchy, eventLog);
  const p = placePass(g, config);
  tagPass(p.blocks, undefined); // importance map plumbed in a future milestone

  const metadata: PlantMetadata = {
    builtAt: new Date().toISOString(),
    engineVersion: LIBRARY_ENGINE_VERSION,
    configHash: hash(stableStringify(config)),
    hierarchyHash: hash(stableStringify(hierarchy)),
    counts: {
      events: p.events.length,
      blocks: p.blocks.length,
      branches: p.branches.length,
    },
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    id: `plant_${metadata.hierarchyHash}_${metadata.configHash}`,
    metadata,
    config,
    events: p.events,
    anchor: p.anchor,
    stemBranchId: p.stemBranchId,
    branches: p.branches,
    blocks: p.blocks,
    bounds: p.bounds,
    // no rings field
  };
}
