// One id → block lookup per plant, shared by every pass that needs it. A big
// folder's plant has hundreds of thousands of blocks, and a mount used to
// build this same map five times over (stems, wood, fan info, cascade,
// compound leaves). A plant is never changed in place (a changed plant is a
// new object), so the map is kept with the plant and never written to.
import type { Block, Plant } from "../../src/types.ts";

const blocks = new WeakMap<Plant, ReadonlyMap<string, Block>>();

/** The plant's blocks by id. Read-only: it is shared. */
export function blockByIdOf(plant: Plant): ReadonlyMap<string, Block> {
  let m = blocks.get(plant);
  if (!m) {
    const map = new Map<string, Block>();
    for (const b of plant.blocks) map.set(b.id, b);
    blocks.set(plant, (m = map));
  }
  return m;
}

const byHierarchy = new WeakMap<Plant, ReadonlyMap<string, Block>>();

/** The plant's blocks by hierarchy id: the first block with each id (the
 *  order a scan of plant.blocks finds them). Read-only: it is shared. */
export function blockByHierarchyIdOf(plant: Plant): ReadonlyMap<string, Block> {
  let m = byHierarchy.get(plant);
  if (!m) {
    const map = new Map<string, Block>();
    for (const b of plant.blocks) {
      const h = (b as { hierarchyId?: string }).hierarchyId;
      if (h !== undefined && !map.has(h)) map.set(h, b);
    }
    byHierarchy.set(plant, (m = map));
  }
  return m;
}
