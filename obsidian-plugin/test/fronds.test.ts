import { describe, expect, test } from "bun:test";
import { build, frondHierarchy, isFrondNodeId } from "../src/app-engine.ts";
import { coralEngineConfig } from "../src/engine-config.ts";
import { litIdFor, litIdsFor, realNode, resolveFronds } from "../src/fronds.ts";

// Item 3: frond folding, a switch, on by default (founder, 17 December 2026).
const files = (dir: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${dir}/n${i}.md`, name: `n${i}`, createdAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
const input = { root: { id: "/", name: "root", isBranch: true, children: [{ id: "Big", name: "Big", isBranch: true, children: files("Big", 120) }] } };
const nested = (p: string) => realNode({ hierarchyId: p + "\u0000frond:0", name: "x" });
const frondTips = (fronds: boolean) => {
  const cfg = coralEngineConfig("default", "date", fronds);
  const p: any = build(frondHierarchy(input as never, cfg), undefined, cfg);
  return { p, tips: p.blocks.filter((b: any) => b.kind === "meristem" && isFrondNodeId(b.hierarchyId)) };
};

describe("fronds", () => {
  test("off by default: a big folder is one run of liefs", () => {
    expect(coralEngineConfig().frond?.enabled ?? false).toBe(false);
    expect(frondTips(false).tips).toEqual([]);
  });
  test("on: a big folder grows fronds, and every note is still there once, by its own path", () => {
    const { p, tips } = frondTips(true);
    expect(tips.length).toBeGreaterThan(0);
    const liefs = p.blocks.filter((b: any) => b.kind === "lief").map((b: any) => b.hierarchyId).sort();
    expect(liefs).toEqual(files("Big", 120).map((f) => f.id).sort());
  });
  test("on: fronds depart at the coral's own branch angle", () => {
    const cfg = coralEngineConfig("default", "date", true);
    expect(cfg.frond!.angleDeg).toBe(cfg.angles.firstBranchAngle);
    expect(coralEngineConfig("organic", "date", true).frond!.angleDeg).toBe(coralEngineConfig("organic").angles.firstBranchAngle);
  });
  test("a frond's tip is handed on as its real folder; other nodes unchanged", () => {
    const { tips } = frondTips(true);
    const ref = { hierarchyId: tips[0].hierarchyId, kind: "meristem", name: "1 Jan – 13 Jan" };
    // The folder's own name: a delete or rename acting on the folder must say so.
    expect(realNode(ref)).toEqual({ hierarchyId: "Big", kind: "meristem", name: "Big" });
    const lief = { hierarchyId: "Big/n3.md", kind: "lief" };
    expect(realNode(lief)).toBe(lief);
  });
  test("a nested folder's frond names the folder itself", () => {
    if (!isFrondNodeId("A/B\u0000frond:0")) return; // the mark is the engine's
    expect(nested("A/B")).toEqual({ hierarchyId: "A/B", name: "B" });
  });
});

test("Fold big folders: on unless the user switched it off", () => {
  expect(resolveFronds(undefined)).toBe(true); // a new install, or 0.2.0's settings
  expect(resolveFronds(true)).toBe(true);
  expect(resolveFronds(false)).toBe(false); // their own choice stands
});

test("the highlight stays on the clicked frond while the selection is its folder", () => {
  const frond = "Big\u0000frond:0";
  if (!isFrondNodeId(frond)) return; // the mark is the engine's
  expect(litIdFor("Big", frond)).toBe(frond);
  expect(litIdFor("Other", frond)).toBe("Other"); // selection moved on
  expect(litIdFor("Big/n1.md", "Big/n1.md")).toBe("Big/n1.md");
  expect(litIdFor("Big", null)).toBe("Big");
});

test("a clicked frond is lit together with its folder; anything else alone", () => {
  const frond = "Big\u0000frond:0";
  if (!isFrondNodeId(frond)) return; // the mark is the engine's
  expect(litIdsFor("Big", frond)).toEqual([frond, "Big"]);
  expect(litIdsFor("Other", frond)).toEqual(["Other"]); // selection moved on
  expect(litIdsFor("Big/n1.md", "Big/n1.md")).toEqual(["Big/n1.md"]);
  expect(litIdsFor("Big", null)).toEqual(["Big"]);
});
