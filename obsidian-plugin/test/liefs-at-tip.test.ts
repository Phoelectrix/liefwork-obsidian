import { describe, expect, test } from "bun:test";
import { build } from "../src/app-engine.ts";
import { coralEngineConfig } from "../src/engine-config.ts";

// Item 2 (founder, 16 Dec 2026): on every branch, sub-branches first (toward
// the base), then the liefs at the tip, with the sort kept inside each group,
// "otherwise liefs get lost on big branches".
const n = (id: string, month: number, kids?: unknown[]) => ({
  id, name: id, createdAt: `2026-0${month}-01T00:00:00Z`, ...(kids ? { isBranch: true, children: kids } : {}),
});
const input = {
  root: {
    id: "root", name: "root", isBranch: true,
    children: [n("a", 1), n("F1", 2, [n("x", 1)]), n("b", 3), n("F2", 4, [n("y", 1), n("G", 2, [n("z", 1)]), n("w", 3)]), n("c", 5)],
  },
};

/** A branch's children base → tip: "branch" for a sub-branch, else the lief's id. */
function order(p: any, branchId: string, named = false): string[] {
  const br = p.branches.find((b: any) => b.id === branchId);
  return br.blockIds
    .map((id: string) => p.blocks.find((b: any) => b.id === id))
    .filter((b: any) => b.kind === "branchNode" || b.kind === "lief")
    .map((b: any) => (b.kind !== "branchNode" ? b.hierarchyId : named ? branchName(p, b.id) : "branch"));
}
/** The sub-branch a branch node starts: its tip meristem's id. */
function branchName(p: any, nodeId: string): string {
  const child = p.branches.find((b: any) => b.parentBranchNodeId === nodeId);
  return p.blocks.find((k: any) => k.kind === "meristem" && child.blockIds.includes(k.id)).hierarchyId;
}

describe("liefs at the tip of every branch", () => {
  test("the root: both sub-branches, then a, b, c by date", () => {
    for (const style of ["default", "organic"] as const) {
      const p: any = build(input as never, undefined, coralEngineConfig(style));
      expect(order(p, p.stemBranchId)).toEqual(["branch", "branch", "a", "b", "c"]);
    }
  });
  test("a sub-branch too", () => {
    const p: any = build(input as never, undefined, coralEngineConfig());
    const f2 = p.branches.find((b: any) => b.blockIds.some((id: string) => p.blocks.find((k: any) => k.id === id)?.hierarchyId === "y"));
    expect(order(p, f2.id)).toEqual(["branch", "y", "w"]);
  });
});

describe("Sort branches by (item 4)", () => {
  // Sizes: F1 has 1 child, F2 has 3 (+1 nested). Names: a b c / F1 F2.
  test("date (the default): oldest at the base, newest at the tip, liefs still last", () => {
    const p: any = build(input as never, undefined, coralEngineConfig());
    expect(order(p, p.stemBranchId, true)).toEqual(["F1", "F2", "a", "b", "c"]);
    expect(coralEngineConfig().sort.default).toBe("newest-first");
  });
  test("size: the bigger sub-branch at the base", () => {
    expect(coralEngineConfig("default", "size").sort.default).toBe("largest-at-base");
    const p: any = build(input as never, undefined, coralEngineConfig("default", "size"));
    expect(order(p, p.stemBranchId, true)).toEqual(["F2", "F1", "a", "b", "c"]);
    const d: any = build(input as never, undefined, coralEngineConfig("default", "date"));
    expect(order(d, d.stemBranchId, true)).toEqual(["F1", "F2", "a", "b", "c"]);
  });
  test("name: A at the tip", () => {
    const p: any = build(input as never, undefined, coralEngineConfig("default", "name"));
    expect(order(p, p.stemBranchId, true)).toEqual(["F2", "F1", "c", "b", "a"]);
  });
  test("an unknown saved value is date", async () => {
    const { resolveBranchSort } = await import("../src/branch-sort.ts");
    expect(resolveBranchSort(undefined)).toBe("date");
    expect(resolveBranchSort("size")).toBe("size");
    expect(resolveBranchSort("weird")).toBe("date");
  });
});
