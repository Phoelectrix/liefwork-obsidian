/**
 * Pure un-merge of the retired Coral Logging Keeper's UserPromptSubmit hook
 * from an arbitrary `.claude/settings.json` object. Seeding no longer writes the
 * hook (0.3.0); plugin versions up to 0.2.x merged it into a user's existing
 * settings, and De-seed still takes it out of corals they seeded. Identifies
 * our entry solely by the keeper script name, so it never touches unrelated
 * hooks or top-level keys.
 */

/** The hook command 0.2.x registered (kept to describe what old corals hold). Anchored to `$CLAUDE_PROJECT_DIR` — the
 *  directory Claude Code was started in, which is the same directory this
 *  `settings.json` was loaded from, i.e. the coral root.
 *
 *  It must NOT be cwd-relative. A hook runs in the SESSION's current working
 *  directory, and that moves as the work moves: on 5 Aug a session launched at a
 *  coral root walked down into a branch folder, and `node
 *  .claude/hooks/coral-log-keeper.mjs` then resolved against the branch —
 *  MODULE_NOT_FOUND, thrown on every prompt for the rest of the session.
 *  Quoted, because coral paths have spaces in them ("Main Vault").
 *
 *  Identification of our entry (see `isKeeperGroup`) is by SCRIPT NAME, not by
 *  this exact string, so corals seeded with the old relative command are still
 *  recognised and De-seed still un-merges them. */
export const KEEPER_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/coral-log-keeper.mjs"';

export interface HookEntry { type?: string; command?: string }
export interface HookGroup { hooks?: HookEntry[] }
interface HooksMap extends Record<string, unknown> { UserPromptSubmit?: HookGroup[] }
export type Settings = Record<string, unknown> & { hooks?: HooksMap };

function isKeeperGroup(group: HookGroup): boolean {
  return Array.isArray(group?.hooks) &&
    group.hooks.some((h) => String(h?.command).includes("coral-log-keeper.mjs"));
}

export function unmergeKeeperHook(existing: unknown): Settings {
  const s: Settings = existing && typeof existing === "object" ? { ...(existing as Settings) } : {};
  if (!s.hooks || !Array.isArray(s.hooks.UserPromptSubmit)) return s;
  const hooks: HooksMap = { ...s.hooks };
  const ups = (hooks.UserPromptSubmit ?? []).filter((g) => !isKeeperGroup(g));
  if (ups.length === 0) {
    delete hooks.UserPromptSubmit;
  } else {
    hooks.UserPromptSubmit = ups;
  }
  if (Object.keys(hooks).length === 0) {
    delete s.hooks;
  } else {
    s.hooks = hooks;
  }
  return s;
}

/** What De-seed does with a coral's `.claude/settings.json`:
 *  - `leave` — it holds no hook entry of ours (or isn't ours to judge): untouched;
 *  - `write` — take our entry out in place, keeping everything else the user has;
 *  - `archive` — Liefwork created the file and nothing but our entry was in it;
 *  - `unparseable` — it names the hook but can't be read: untouched, tell the user. */
export type SettingsDeseedAction =
  | { action: "leave" }
  | { action: "write"; content: string }
  | { action: "archive" }
  | { action: "unparseable" };

export function settingsAfterDeseed(text: string, createdByUs: boolean): SettingsDeseedAction {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text.includes("coral-log-keeper.mjs") ? { action: "unparseable" } : { action: "leave" };
  }
  const out = unmergeKeeperHook(parsed);
  if (JSON.stringify(out) === JSON.stringify(parsed)) return { action: "leave" };
  if (createdByUs && Object.keys(out).length === 0) return { action: "archive" };
  return { action: "write", content: JSON.stringify(out, null, 2) };
}
