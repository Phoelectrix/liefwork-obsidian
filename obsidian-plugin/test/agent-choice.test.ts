import { describe, expect, test } from "bun:test";
import { AGENTS, startCommandFrom } from "../src/agent-choice-list.ts";

describe("Call my agent", () => {
  test("offers the four agents, by name and start command, in order", () => {
    expect(AGENTS.map((a) => [a.name, a.command])).toEqual([
      ["Claude Code", "claude"],
      ["Codex", "codex"],
      ["Gemini CLI", "gemini"],
      ["OpenCode", "opencode"],
    ]);
  });
  test("Other: a typed start command is trimmed; empty is nothing", () => {
    expect(startCommandFrom("  aider --model sonnet  ")).toBe("aider --model sonnet");
    expect(startCommandFrom("   ")).toBeNull();
    expect(startCommandFrom("")).toBeNull();
  });
  test("Other: only the first line is kept, so a paste can't run a second command", () => {
    expect(startCommandFrom("goose session\nrm -rf x")).toBe("goose session");
    expect(startCommandFrom("\n\n")).toBeNull();
  });
});
