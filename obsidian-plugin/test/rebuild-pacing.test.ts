import { describe, expect, test } from "bun:test";
import { rebuildAt, type PacingState } from "../src/rebuild-pacing.ts";

const s = (o: Partial<PacingState>): PacingState => ({
  firstChangeAt: 0, lastChangeAt: 0, lastKeyAt: -Infinity, lastRebuildMs: 0, ownAction: false, ...o,
});

describe("rebuild pacing", () => {
  test("a small coral rebuilds 300 ms after the last change, as before", () => {
    expect(rebuildAt(s({ lastRebuildMs: 40, lastChangeAt: 1000, firstChangeAt: 900 }))).toBe(1300);
  });
  test("a slow coral waits for a pause twice its rebuild time, at most 4 s", () => {
    expect(rebuildAt(s({ lastRebuildMs: 1800, lastChangeAt: 1000, firstChangeAt: 1000 }))).toBe(1000 + 3600);
    expect(rebuildAt(s({ lastRebuildMs: 2700, lastChangeAt: 1000, firstChangeAt: 1000 }))).toBe(1000 + 4000);
  });
  test("a stream of files still shows: no later than 8 s after the first (or 5 × the rebuild)", () => {
    // A file every second for a minute: the pause never comes.
    expect(rebuildAt(s({ lastRebuildMs: 1200, firstChangeAt: 0, lastChangeAt: 7500 }))).toBe(8000);
    expect(rebuildAt(s({ lastRebuildMs: 2700, firstChangeAt: 0, lastChangeAt: 20000 }))).toBe(13500);
  });
  test("not within 1.5 s of a key press, short of the longest wait", () => {
    expect(rebuildAt(s({ lastRebuildMs: 40, lastChangeAt: 1000, firstChangeAt: 1000, lastKeyAt: 1200 }))).toBe(2700);
    expect(rebuildAt(s({ lastRebuildMs: 40, lastChangeAt: 1000, firstChangeAt: 0, lastKeyAt: 7900 }))).toBe(8000);
  });
  test("his own action in the coral rebuilds after 300 ms whatever else", () => {
    expect(rebuildAt(s({ ownAction: true, lastRebuildMs: 2700, lastChangeAt: 1000, firstChangeAt: 0, lastKeyAt: 990 }))).toBe(1300);
  });
});
