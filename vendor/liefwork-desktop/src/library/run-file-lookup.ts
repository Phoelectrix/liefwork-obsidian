// File identity lookup for lief runs (structure-first, §4.6): pure, no layout
// pass in its import graph, so the renderer's side-car (viewer lief-runs.ts)
// can name filled files without pulling the structure pass in. The index is
// built by `runFileIndex` (run-files.ts), which does import the structure pass.
import type { HierarchyNode } from "../types.ts";

/** Run files keyed by folder hierarchy id (file index i ↔ element i). */
export type RunFileIndex = Map<string, HierarchyNode[]>;

/** The real file behind a filled interior lief (file index `ordinal + 1`). */
export function fileForFilled(index: RunFileIndex, folderId: string, ordinal: number): HierarchyNode | undefined {
  return index.get(folderId)?.[ordinal + 1];
}
