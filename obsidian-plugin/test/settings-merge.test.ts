import { test, expect } from "bun:test";
import { unmergeKeeperHook, settingsAfterDeseed, KEEPER_COMMAND } from "../src/settings-merge.ts";

// Seeding no longer writes the logging hook (retired 17 December). These tests
// cover the one thing still needed: De-seed taking the hook entry back out of a
// settings.json that an earlier version merged it into.

const keeperEntry = (s: any) =>
  (s.hooks?.UserPromptSubmit ?? []).some((g: any) =>
    (g.hooks ?? []).some((h: any) => String(h.command).includes("coral-log-keeper.mjs")),
  );
const ours = { hooks: [{ type: "command", command: KEEPER_COMMAND }] };
const theirs = { hooks: [{ type: "command", command: "echo hi" }] };

test("unmergeKeeperHook: removes our entry, keeps the unrelated one and other keys", () => {
  const out = unmergeKeeperHook({
    hooks: { UserPromptSubmit: [theirs, ours] },
    permissions: { allow: ["Bash"] },
  });
  expect(keeperEntry(out)).toBe(false);
  const cmds = out.hooks!.UserPromptSubmit!.flatMap((g: any) => g.hooks.map((h: any) => h.command));
  expect(cmds).toEqual(["echo hi"]);
  expect(out.permissions).toEqual({ allow: ["Bash"] });
});

test("unmergeKeeperHook: prunes empty containers when ours was the only hook", () => {
  expect(unmergeKeeperHook({ hooks: { UserPromptSubmit: [ours] } }).hooks).toBeUndefined();
});

test("unmergeKeeperHook: recognises the OLD relative command too (corals from before 5 Aug)", () => {
  const legacy = {
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: "command", command: "node .claude/hooks/coral-log-keeper.mjs" }] }],
    },
  };
  expect(unmergeKeeperHook(legacy).hooks).toBeUndefined();
});

test("unmergeKeeperHook: tolerates settings with no hooks, and non-object input", () => {
  expect(unmergeKeeperHook({ model: "x" })).toEqual({ model: "x" });
  expect(unmergeKeeperHook(null)).toEqual({});
  expect(unmergeKeeperHook("string")).toEqual({});
});

// ── settingsAfterDeseed: what De-seed does with a coral's settings.json ──

const j = (o: unknown) => JSON.stringify(o, null, 2);

test("settingsAfterDeseed: a file Liefwork created holding only our hook is archived", () => {
  expect(settingsAfterDeseed(j({ hooks: { UserPromptSubmit: [ours] } }), true)).toEqual({ action: "archive" });
});

test("settingsAfterDeseed: a file Liefwork created that the user added to keeps their additions", () => {
  const next = settingsAfterDeseed(j({ hooks: { UserPromptSubmit: [ours] }, permissions: { allow: ["Bash"] } }), true);
  expect(next.action).toBe("write");
  if (next.action === "write") expect(JSON.parse(next.content)).toEqual({ permissions: { allow: ["Bash"] } });
});

test("settingsAfterDeseed: the user's own file loses only our entry, never archived", () => {
  const next = settingsAfterDeseed(j({ hooks: { UserPromptSubmit: [ours] } }), false);
  expect(next).toEqual({ action: "write", content: "{}" });
});

test("settingsAfterDeseed: a file without our entry is left untouched (e.g. a coral seeded with the hook off)", () => {
  expect(settingsAfterDeseed(j({ hooks: { UserPromptSubmit: [theirs] } }), true)).toEqual({ action: "leave" });
  expect(settingsAfterDeseed(j({ permissions: {} }), false)).toEqual({ action: "leave" });
});

test("settingsAfterDeseed: unreadable JSON is never touched; the user is told only if it names the hook", () => {
  expect(settingsAfterDeseed("{ bad, coral-log-keeper.mjs", true)).toEqual({ action: "unparseable" });
  expect(settingsAfterDeseed("{ bad", true)).toEqual({ action: "leave" });
});
