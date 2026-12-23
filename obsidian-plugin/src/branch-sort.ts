import type { EngineConfig } from "./app-engine.ts";

/** How a coral orders each branch's children (item 4, the founder, 16 Dec 2026:
 *  "sort branches by size or date or alphabetically (default by date)").
 *  Sub-branches still come before the liefs (item 2); the order applies inside
 *  each group. Base → tip:
 *  - date: oldest at the base, newest at the tip (where a coral grows);
 *  - size: the biggest sub-branch at the base; liefs, all one size, by date;
 *  - name: A at the tip, read from the tip down. */
export type BranchSort = "date" | "size" | "name";

export const BRANCH_SORT_KEYS: Record<BranchSort, EngineConfig["sort"]["default"]> = {
  date: "newest-first",
  size: "largest-at-base",
  name: "alphabetical",
};

/** Persisted value → sort. Anything unrecognised (every existing data.json) is date. */
export function resolveBranchSort(raw: unknown): BranchSort {
  return raw === "size" || raw === "name" ? raw : "date";
}
