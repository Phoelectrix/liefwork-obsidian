import { describe, expect, test } from "bun:test";
import { popoutOpenTarget } from "../src/view-behavior.ts";

describe("item 9: a coral in its own window opens things beside itself", () => {
  test("alone in its window: a note or a terminal splits the window", () => {
    expect(popoutOpenTarget([], "note")).toEqual({ kind: "split" });
    expect(popoutOpenTarget([], "terminal")).toEqual({ kind: "split" });
    expect(popoutOpenTarget([], "new-tab")).toEqual({ kind: "split" });
  });
  test("a note reuses the note pane already there, not a pinned one", () => {
    const others = [{ markdown: false, pinned: true }, { markdown: true, pinned: true }, { markdown: true, pinned: false }];
    expect(popoutOpenTarget(others, "note")).toEqual({ kind: "reuse", index: 2 });
  });
  test("no unpinned note pane: a new tab beside the most recent leaf", () => {
    expect(popoutOpenTarget([{ markdown: false, pinned: true }], "note")).toEqual({ kind: "tab-beside", index: 0 });
  });
  test("a terminal never replaces anything", () => {
    expect(popoutOpenTarget([{ markdown: true, pinned: false }], "terminal")).toEqual({ kind: "tab-beside", index: 0 });
    expect(popoutOpenTarget([{ markdown: true, pinned: false }], "new-tab")).toEqual({ kind: "tab-beside", index: 0 });
  });
});
