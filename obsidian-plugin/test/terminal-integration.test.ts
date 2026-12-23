import { test, expect } from "bun:test";
import {
  vaultBranchFromCwd,
  branchPillLabel,
  mainAreaTabLeaf,
} from "../src/terminal-integration.ts";

const VAULT = "/Users/pav/Vault";

test("vaultBranchFromCwd: nested folder → vault-relative path", () => {
  expect(vaultBranchFromCwd(`${VAULT}/Projects/Alpha`, VAULT)).toBe("Projects/Alpha");
});

test("vaultBranchFromCwd: vault root → empty string", () => {
  expect(vaultBranchFromCwd(VAULT, VAULT)).toBe("");
  expect(vaultBranchFromCwd(`${VAULT}/`, VAULT)).toBe("");
});

test("vaultBranchFromCwd: outside the vault → null", () => {
  expect(vaultBranchFromCwd("/tmp/elsewhere", VAULT)).toBeNull();
});

test("vaultBranchFromCwd: tolerates a trailing slash on the base", () => {
  expect(vaultBranchFromCwd(`${VAULT}/A/B`, `${VAULT}/`)).toBe("A/B");
});

test("branchPillLabel: last segment, or Vault for root", () => {
  expect(branchPillLabel("Projects/Alpha")).toBe("Alpha");
  expect(branchPillLabel("")).toBe("Vault");
  expect(branchPillLabel("/")).toBe("Vault");
});

// ── Main-area routing: a terminal opened from a sidebar coral opens as a NEW
//    TAB in the MAIN editor area (never a sidebar dock, never a pane split) —
//    each agent is one more pinned tab (founder call, 20 July). ──

/** A minimal fake Workspace recording how a leaf was obtained. `mainLeaf` is what
 *  getMostRecentLeaf(rootSplit) returns (null → main area empty). Records
 *  `setActiveLeaf` too, so the re-anchor-before-getLeaf ordering is assertable
 *  (mainAreaTabLeaf's whole fix is that ORDER). */
function fakeWorkspace(mainLeaf?: unknown) {
  const calls: string[] = [];
  const ROOT = { id: "root" };
  const ws = {
    rootSplit: ROOT,
    calls,
    getMostRecentLeaf(root: unknown) {
      calls.push(`getMostRecentLeaf(${root === ROOT ? "rootSplit" : "?"})`);
      return mainLeaf;
    },
    setActiveLeaf(leaf: unknown) {
      calls.push(`setActiveLeaf(${leaf === mainLeaf ? "main" : "?"})`);
    },
    createLeafBySplit(leaf: unknown, dir: string) {
      calls.push(`createLeafBySplit(${leaf === mainLeaf ? "main" : "?"},${dir})`);
      return { id: "split-of-main" };
    },
    getLeaf(kind: string, dir?: string) {
      calls.push(`getLeaf(${kind},${dir})`);
      return { id: "tab-leaf" };
    },
    revealLeaf() {},
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ws as any;
}

test("mainAreaTabLeaf: re-anchors to the main window's most-recent main-area leaf BEFORE getLeaf('tab'), never a pane split", () => {
  const ws = fakeWorkspace({ id: "main" });
  const leaf = mainAreaTabLeaf(ws);
  expect(leaf).toEqual({ id: "tab-leaf" });
  // Re-anchor happens: getMostRecentLeaf(rootSplit) → setActiveLeaf(main) →
  // THEN getLeaf('tab') — the exact sequence that makes getLeaf resolve in the
  // main window's main area instead of wherever the app-global active leaf is.
  expect(ws.calls).toEqual(["getMostRecentLeaf(rootSplit)", "setActiveLeaf(main)", "getLeaf(tab,undefined)"]);
  expect(ws.calls.some((c: string) => c.startsWith("createLeafBySplit"))).toBe(false);
});

test("mainAreaTabLeaf: main area empty → skips setActiveLeaf, still falls back to getLeaf('tab')", () => {
  const ws = fakeWorkspace(undefined);
  const leaf = mainAreaTabLeaf(ws);
  expect(leaf).toEqual({ id: "tab-leaf" });
  expect(ws.calls).toEqual(["getMostRecentLeaf(rootSplit)", "getLeaf(tab,undefined)"]);
  expect(ws.calls.some((c: string) => c.startsWith("setActiveLeaf"))).toBe(false);
});
