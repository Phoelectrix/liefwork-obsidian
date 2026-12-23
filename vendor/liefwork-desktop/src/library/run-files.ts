// File identity for lief runs (structure-first, §4.6): a count-only plant knows
// only how many files a folder has. These helpers map a file index back to the
// real file, with the same ordering the structure pass uses — exact by
// construction (sortChildren with the folder's effective config).
import { sortChildren, resolveEffectiveConfig } from "./passes/structure.ts";
import type { RunFileIndex } from "./run-file-lookup.ts";
import type { HierarchyInput, HierarchyNode } from "../types.ts";
import type { EngineConfig, Plant } from "./types.ts";

// The pure lookup lives apart (no pass imports); re-exported for builders' callers.
export { fileForFilled, type RunFileIndex } from "./run-file-lookup.ts";

export const isBranchNode = (n: HierarchyNode): boolean =>
  (n.children?.length ?? 0) > 0 || n.isBranch === true;

/** The folder's files in run order (file index i ↔ element i): sorted exactly
 *  as the structure pass sorts the folder's children, then files only. Pinned
 *  files sit at the base outside the run. */
export function orderedRunFiles(folder: HierarchyNode, eff: EngineConfig): HierarchyNode[] {
  return sortChildren(folder.children ?? [], eff.sort.default, eff.sort.liefsLast ?? false, eff.sort.files)
    .filter((c) => !isBranchNode(c) && c.sortPin !== "base");
}

/** One walk over the full hierarchy; each folder's effective config is resolved
 *  as `structurePass` does (parent's effective config → overrides → `_engine`). */
export function runFileIndex(input: HierarchyInput, cfg: EngineConfig): RunFileIndex {
  const out: RunFileIndex = new Map();
  const walk = (node: HierarchyNode, parentConfig: EngineConfig): void => {
    const eff = resolveEffectiveConfig(parentConfig, node);
    const files = orderedRunFiles(node, eff);
    if (files.length > 0) out.set(node.id, files);
    for (const c of node.children ?? []) if (isBranchNode(c)) walk(c, eff);
  };
  walk(input.root, cfg);
  return out;
}

/** Give each counted endpoint lief its real file's identity (keeps countOf/fileIndex). */
export function hydrateCountedLiefs(plant: Plant, index: RunFileIndex): void {
  for (const b of plant.blocks) {
    if (b.kind !== "lief" || b.countOf === undefined || b.fileIndex === undefined) continue;
    const file = index.get(b.countOf)?.[b.fileIndex];
    if (!file) continue;
    b.name = file.name;
    b.hierarchyId = file.id;
    if (file.nonMd !== undefined) b.nonMd = file.nonMd;
    if (file.size !== undefined) b.size = file.size;
    if (file.modifiedAt !== undefined) b.modifiedAt = file.modifiedAt;
    if (file.takenAt !== undefined) b.takenAt = file.takenAt;
    if (file.summary !== undefined) b.summary = file.summary;
    if (file.picture !== undefined) b.picture = file.picture;
    if (file.fileName !== undefined) b.fileName = file.fileName;
  }
}
