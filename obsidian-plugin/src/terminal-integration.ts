// Small terminal helpers. Liefwork no longer opens the community Terminal
// plugin (founder, 23 December 2026): its own terminals are the only route.

/** The vault-relative branch path for a terminal's absolute cwd, or null if the
 *  cwd is outside the vault. Vault root → "". */
export function vaultBranchFromCwd(cwd: string, vaultBasePath: string): string | null {
  const base = vaultBasePath.replace(/\/+$/, "");
  const dir = cwd.replace(/\/+$/, "");
  if (dir === base) return "";
  const prefix = `${base}/`;
  if (!dir.startsWith(prefix)) return null;
  return dir.slice(prefix.length);
}

/** Display label for the tab pill: the branch's own folder name, or "Vault". */
export function branchPillLabel(branchPath: string): string {
  if (branchPath === "" || branchPath === "/") return "Vault";
  const segs = branchPath.split("/");
  return segs[segs.length - 1];
}

// ── Obsidian-touching helper ──────────────────────────────────────────────

import { type Workspace, type WorkspaceLeaf } from "obsidian";

/** A NEW TAB in the MAIN editor area's most-recent tab group — never a sidebar
 *  dock, never a pane split, and never the wrong WINDOW. `getLeaf("tab")`
 *  resolves against the app-GLOBAL active leaf, not the root split — from a
 *  sidebar coral that can wedge the tab into the sidebar itself, and with a
 *  pop-out window focused it opens in that other window entirely (the same
 *  two failure modes `plant-view.ts`'s `openNoteInNewTab` re-anchors against,
 *  and the 16-July pop-out bug notes). Re-anchor first, exactly like
 *  `openNoteInNewTab`: find the MAIN window's most-recent main-area leaf via
 *  `rootSplit` (this is what makes the anchor pop-out-safe — `rootSplit` is
 *  always the main window's root split) and activate it so `getLeaf("tab")`
 *  then resolves there, giving each agent terminal one more (pinned) tab
 *  beside the user's notes instead of carving the pane down (founder call, 20
 *  July — the old horizontal split stacked the main area once per agent). */
export function mainAreaTabLeaf(ws: Workspace): WorkspaceLeaf {
  const main = ws.getMostRecentLeaf(ws.rootSplit);
  if (main) ws.setActiveLeaf(main, { focus: false });
  return ws.getLeaf("tab");
}
