// Structure-first layout (spec §4.6): keep the folder structure, replace each
// folder's files with a count. The engine reserves the files' run exactly from
// the count (see src/library/lief-run.ts); positions are filled in on demand.
import type { HierarchyInput, HierarchyNode } from "../types.ts";
import type { EngineConfig } from "../library/types.ts";
import { runsReservable } from "../library/lief-run.ts";
import { isBranchNode } from "../library/run-files.ts";

/** Count-only layout is bit-exact only under these conditions (spike, 2 Oct 2026). */
export function canReserveRuns(cfg: EngineConfig): boolean {
  return runsReservable(cfg);
}

export function countOnlyHierarchy(input: HierarchyInput): HierarchyInput {
  return { root: toCountNode(input.root) };
}

function toCountNode(node: HierarchyNode): HierarchyNode {
  const { children, ...rest } = node;
  const out: HierarchyNode = { ...rest };
  const kept: HierarchyNode[] = [];
  let files = 0;
  for (const c of children ?? []) {
    if (isBranchNode(c)) kept.push(toCountNode(c));
    else if (c.sortPin === "base") kept.push(c); // sorts to the branch base, outside the run
    else files++;
  }
  if (kept.length > 0) out.children = kept;
  if (files > 0) {
    out.liefCount = files;
    out.isBranch = true;
  }
  return out;
}
