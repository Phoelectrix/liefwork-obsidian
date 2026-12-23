/**
 * Bundled coral scaffold templates (the plugin can't read docs/templates/ at
 * runtime, so the canonical text is inlined here). Charter-centric: the
 * canonical growth rules live in the open Growth Charter; the vendor files
 * (CLAUDE.md / AGENTS.md / GEMINI.md) are generated disposable pointers to it.
 *
 * Placeholders: {{Root}} {{Project}} {{Description}} {{date}} {{createdAt}}.
 */

/** Substitute {{key}} → vars[key]; an unknown key is left intact (so a stray
 *  placeholder is visible rather than silently blanked). */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : `{{${key}}}`,
  );
}

/** The root meristem (folder-note) — roll-up index; areas grow as branches. */
export const ROOT_MERISTEM_TEMPLATE = `---
title: {{Root}}
created: {{createdAt}}
---

# {{Root}}

*{{Description}}. The root meristem: the roll-up of everything below. Working rules: this folder's \`Growth Charter.md\`.*

## Where it stands ({{date}})

Just seeded — growth starts from the founding prompt.

## Areas (branches), oldest to newest

*(Areas grow into the coral discipline — meristem roll-ups + per-turn liefs — as they're worked; not retrofitted up front.)*
`;

/** The coral marker file — its presence classifies a folder as a seeded root
 *  coral. The canonical, self-contained growth instructions any agent reads. */
export const GROWTH_CHARTER_BASENAME = "Growth Charter.md";

/** The generated vendor pointer files (v1 set, verified July 2026): AGENTS.md
 *  covers Codex/Copilot/Cursor/Windsurf/Zed; Gemini CLI reads GEMINI.md;
 *  CLAUDE.md is Claude Code's native file. Disposable — the Charter is canon. */
export const AGENT_POINTER_BASENAMES: readonly string[] = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"];

/** Canonical Growth Charter — the open, self-contained instruction set for
 *  reading and growing this coral. Standard: a zero-context agent reading only
 *  the Charter (+ the roll-ups it points to) is fully oriented. */
export const GROWTH_CHARTER_TEMPLATE = `# {{Project}} — Growth Charter (canonical)

*Liefwork AI Memory System (LMS), version 1.1. More at [liefwork.com](https://liefwork.com).*

*This folder is a **Liefwork coral** — living project memory any AI agent can inhabit and grow. This Charter is the canonical, self-contained instruction set for reading and growing it. The vendor files (\`CLAUDE.md\`, \`AGENTS.md\`, \`GEMINI.md\`) are generated pointers to this document and are disposable — delete them all and the coral still explains itself.*

**{{Project}}** — {{Description}}.

## The whole project is a coral

This folder **is** the project's living memory, organised as a coral. The root meristem is **[[{{Root}}]]**; each area is a branch. Each branch has its own meristem note, named after its folder, summarising everything beneath it. The coral holds the memory and narrative; engineering detail lives in the repo + git, not here.

## Session start ritual

1. Read **[[{{Root}}]]** (root roll-up).
2. Read the relevant area + topic branch(es).
3. **Confirm the recording preference for this session** — *default* (one \`prompt\` lief + one summarised \`response\` lief at each episode boundary, live as we go) **or** *ad-hoc* ("I'll tell you when to record a lief"). This also reminds you to **log + branch** as the work unfolds.
4. **First session in a freshly-seeded, already-populated folder only:** ask the user **what of the existing material to read / skim**, then **propose a structure of growing meristems** before working. (Afterwards, orient via this ritual + the roll-ups — no re-interview.)
5. Then proceed.

## The memory rules of this coral

1. **Organised by topic, not date.** Each thread of work is a living branch (under its area, under [[{{Root}}]]), grown whenever worked on — across any number of days. No date-named session folders. **At each episode boundary, before moving on, record the episode** as a \`prompt\` lief (the ask, verbatim) + a summarised \`response\` lief in the active branch. Name the response after its outcome (\`response — drip irrigation chosen\`), so a link to it reads as a summary. A multi-turn skill (e.g. brainstorming) is one episode, logged when it concludes. At each new prompt, continue the topic or branch/switch by content.
2. **Roll up the meristem chain.** Liefs roll into topic meristems; topics into area meristems; areas into [[{{Root}}]]. Each is the truthful distillation of everything below it — newest state first. **Distil by subtraction — prune as you roll up** (rolling up is append *and* prune, or it accretes into a changelog): walk the existing summary and, for each entry no longer current-state, apply the lightest move that loses nothing — **drop** it (a lief below already records it), **abridge to a stub** (one present-tense line of the irreducible decision + outcome), or, only for prose that was never a discrete lief, **demote** it verbatim under a \`## Superseded\` heading. Never remove a line unless a stub remains, a lief carries it, or it is demoted — nothing is lost. On demand, an agent may also run a deeper pass: *scan a branch and propose a drop/stub/demote diff for approval.* **A meristem runs:** its title; *Waiting on you*, if anything waits (rule 8); one line on what the branch is for; *Where it stands* (with the date); the liefs and branches beneath it, oldest to newest; *Superseded*, if anything has been demoted.
3. **Structure follows growth.** New strands start new branches; topics that grow sub-strands gain children. Don't pre-create empty structure; let topics emerge.
4. **Engineering detail lives in the repo + git, not here.** The coral is the working memory and narrative, not a code mirror.
5. **Time is an attribute, not a container.** Every note carries its date and time in its frontmatter, written when the note is made: \`created: 2026-06-10T14:32:05Z\` (ISO, to the second, **in UTC, with the \`Z\`**, so notes from different agents and tools keep their true order). Within a branch, notes run in that order, oldest at the base and newest at the tip. Don't rely on a file's own creation date: copying, syncing or cloning from git resets it. In text, write dates as "10 June 2026".
6. **Co-editing hygiene.** Announce the branch you're growing; reference liefs by \`[[link]]\`, never by position; don't add to a branch someone else is actively on.
7. **Link by file name.** Write \`[[Note]]\`, not full paths. \`[[Note]]\` means the file \`Note.md\` somewhere in this coral: find it by searching for its name. Moving a note to another folder breaks nothing, because the link names the file, not its place. So that every link leads to one note:
   - **Before creating a note, check that no other note in the coral has its name**; if one does, choose a more specific name. (If two ever share a name, a link means the one nearest the note that links to it.)
   - **When you rename a note, update every \`[[link]]\` to it**: search the coral for the old name. Obsidian does this for renames made inside it, never for renames made directly on the files.
   - (In Obsidian, set *Settings → Files and links → New link format* to *Shortest path when possible*.)
8. **Waiting on you.** When something waits on the person, the meristem it belongs to carries a \`## Waiting on you\` heading directly under its title, before anything else: one short line per thing, each with a link to the exact note and a date if there is one. Put it on the area's meristem too, so it can be found from either. Take a line out as soon as it is done, and the heading with the last line: no heading means nothing waits.
9. **Say who decided.** Write a decision with who made it and when. A suggestion stays a suggestion, written as one, until the person agrees. Say what was not checked.
10. **No passwords or keys.** A coral is plain files that get synced and shared. Keep out anything that opens an account (passwords, access keys, card numbers), even from a verbatim \`prompt\` lief: write \`[redacted]\`, and note where it is kept instead. Names, contact details and other ordinary working information belong in the coral like anything else.

## Who keeps these rules

**This document is the mechanism.** There is no enforcement underneath it: a coral is worth exactly what the recording and pruning put into it, by the agent and by the person working with it. The two moments that matter are the **start of a session** (settle the recording preference — ritual step 3) and the **end of a piece of work** (write the \`prompt\` + \`response\` pair and re-summarise the branches above them, before moving on).

**Roll up to the root from any folder.** An agent started in a folder beneath this one works to this Charter and still rolls its work up to [[{{Root}}]], asking the person's approval to write above its own folder if its tool requires it.

**A folder seeded inside this coral** gets its own Charter and is its own root, governing that folder and everything beneath it. An agent started anywhere deeper in the tree still reads this Charter, since instructions are inherited down the tree; where two Charters differ, the nearer one wins.
`;

/** A vendor pointer file — a generated breadcrumb redirecting any agent's
 *  native auto-load to the canonical Charter. Same content for every vendor. */
export const VENDOR_POINTER_TEMPLATE = `# {{Project}} — a Liefwork coral

This folder is a **Liefwork coral** — living project memory. Before working here, read **\`Growth Charter.md\`** (in the same folder as this file) and follow it as you work. The Charter is the canonical instruction set; this file is only a generated pointer to it — each agent's auto-load finds the Charter through its own pointer file, and re-seeding regenerates them.
`;

/** Pointer texts earlier versions wrote. De-seed still has to know them as
 *  generated: a coral seeded before the wording changed holds this text, and
 *  its pointers were never edited by anyone. Add the outgoing text here
 *  whenever VENDOR_POINTER_TEMPLATE changes. */
export const PREVIOUS_POINTER_TEMPLATES: readonly string[] = [
  // Up to 0.2.0.
  `# {{Project}} — a Liefwork coral

This folder is a **Liefwork coral** — living project memory. Before working here, read **\`Growth Charter.md\`** (in this folder) and follow it as you work. The Charter is the canonical instruction set; this file is only a generated pointer to it — each agent's auto-load finds the Charter through its own pointer file, and re-seeding regenerates them.
`,
];

