import { describe, expect, test } from "bun:test";
import { coralEngineConfig } from "../src/engine-config.ts";
import { buildCountPlantFromHierarchy, canReserveRuns, frondHierarchy } from "../src/app-engine.ts";
import { hierarchyPaths } from "../src/view-behavior.ts";

// The plugin builds as the app does (count-only): each folder's files are one
// run, which is what draws their envelope and a frond's hull. A setting that
// could not reserve runs would fall back to the full build and silently lose
// the envelopes, so every combination is pinned here.
const files = (dir: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${dir}/n${i}.md`, name: `n${i}.md`, isBranch: false, createdAt: new Date(1_700_000_000_000 + i * 86_400_000).toISOString() }));
const input = () => ({
  root: { id: "/", name: "root", isBranch: true, children: [
    { id: "Big", name: "Big", isBranch: true, children: files("Big", 120) },
    { id: "Small", name: "Small", isBranch: true, children: files("Small", 4) },
  ] },
});

describe("the count-only build", () => {
  for (const style of ["default", "organic"] as const)
    for (const sort of ["date", "size", "name"] as const)
      for (const fronds of [false, true])
        test(`${style}, sorted by ${sort}, fronds ${fronds ? "on" : "off"}: runs are reserved`, () => {
          const cfg = coralEngineConfig(style, sort, fronds);
          expect(canReserveRuns(cfg)).toBe(true);
          const { plant, runFiles } = buildCountPlantFromHierarchy(frondHierarchy(input() as never, cfg), cfg);
          expect(runFiles.size).toBeGreaterThan(0);
          // Interior files are a run, not blocks: far fewer file blocks than files.
          const liefs = (plant as { blocks: { kind: string }[] }).blocks.filter((b) => b.kind === "lief").length;
          expect(liefs).toBeLessThan(124 / 2);
        });
});

test("hierarchyPaths: every folder and file, runs or not", () => {
  const p = hierarchyPaths(input().root);
  expect(p.has("Big/n57.md")).toBe(true);
  expect(p.has("Small")).toBe(true);
  expect(p.size).toBe(1 + 2 + 124);
});
