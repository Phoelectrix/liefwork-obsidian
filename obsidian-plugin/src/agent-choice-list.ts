// "Call my agent": the agents the coral offers by name, and the start command
// typed under "Other…" (founder, 21 December 2026). Pure, so it is unit-tested;
// the picker itself is agent-choice.ts.

export interface AgentChoice {
  /** As shown in the list and on the colour dialog. */
  name: string;
  /** Typed into the branch's new terminal once its shell starts. */
  command: string;
}

export const AGENTS: readonly AgentChoice[] = [
  { name: "Claude Code", command: "claude" },
  { name: "Codex", command: "codex" },
  { name: "Gemini CLI", command: "gemini" },
  { name: "OpenCode", command: "opencode" },
];

/** A start command typed under "Other…": its first line, trimmed (a pasted
 *  second line would otherwise run as a command of its own); null if empty. */
export function startCommandFrom(raw: string): string | null {
  const first = raw.trim().split(/\r?\n/)[0]?.trim() ?? "";
  return first === "" ? null : first;
}
