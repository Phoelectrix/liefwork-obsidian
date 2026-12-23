// Count-only build path shared by the spike page and the mount benchmark:
// folders keep their structure, files become counted lief runs (spec §4.6),
// and the run-file index gives filled files their real identity at render time.
import { build } from "../../src/library/index.ts";
import { assertValidHierarchy } from "../../src/library/build.ts";
import { folderToHierarchy } from "../../src/ingest/folder-to-hierarchy.ts";
import { frondHierarchy } from "../../src/ingest/frond-hierarchy.ts";
import { canReserveRuns, countOnlyHierarchy } from "../../src/ingest/count-hierarchy.ts";
import { runFileIndex, hydrateCountedLiefs, type RunFileIndex } from "../../src/library/run-files.ts";
import type { FolderNode } from "../../src/ingest/folder-node.ts";
import type { EngineConfig } from "../../src/library/types.ts";
import type { HierarchyInput, Plant } from "../../src/types.ts";

export interface CountPlant { plant: Plant; runFiles: RunFileIndex }

/** Pass `runFiles` as `mountOpts.runFiles` when mounting `plant`. A config
 *  that cannot reserve runs (not a straight curve with liefs last and no lief
 *  taper — `canReserveRuns`) gets the full build and an empty index: no runs,
 *  so the renderer does no side-car work. Known limitation: a per-folder
 *  `_engine` override that makes one folder unreservable still makes the
 *  structure pass throw; only hand-made hierarchies can carry `_engine`. */
export function buildCountPlant(folder: FolderNode, cfg: EngineConfig): CountPlant {
  // The frond (spec 2026-10-13) regroups big folders' files before anything
  // else; off (cfg.frond absent — the app today) returns the hierarchy as is.
  return buildCountPlantFromHierarchy(frondHierarchy(folderToHierarchy(folder), cfg), cfg);
}

/** The count-plant path from a ready HierarchyInput (hosts that build their
 *  own hierarchy, e.g. a website). Validates the FULL hierarchy first and
 *  throws like build() on failure — the count-only transform drops file nodes
 *  before build() sees them, and the run-file index carries those files'
 *  fields onto blocks — then runs the count-only transform, build,
 *  runFileIndex and hydrateCountedLiefs. `buildCountPlant` delegates here. */
export function buildCountPlantFromHierarchy(hierarchy: HierarchyInput, cfg: EngineConfig): CountPlant {
  assertValidHierarchy(hierarchy);
  if (!canReserveRuns(cfg)) return { plant: build(hierarchy, undefined, cfg) as unknown as Plant, runFiles: new Map() };
  const plant = build(countOnlyHierarchy(hierarchy), undefined, cfg) as unknown as Plant;
  const runFiles = runFileIndex(hierarchy, cfg);
  hydrateCountedLiefs(plant as never, runFiles);
  return { plant, runFiles };
}
