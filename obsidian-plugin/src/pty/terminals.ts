// Registers the plugin's own terminals with Obsidian. Kept apart from main.ts
// so the terminals can move between branches as one folder.

import { FileSystemAdapter, type App, type Plugin, type WorkspaceLeaf } from "obsidian";
import { mainAreaTabLeaf } from "../terminal-integration.ts";
import { tellUser } from "../name-prompt-modal.ts";
import { explainPro } from "../pro-offer-modal.ts";
import { ptySupport } from "./pty-host.ts";
import {
  LIEFWORK_TERMINAL_VIEW,
  LiefworkTerminalView,
  type TerminalHost,
  type TerminalViewState,
} from "./terminal-view.ts";

/** Whether Liefwork's own terminals can run on this computer. */
export function builtinTerminalsSupported(): boolean {
  return ptySupport().ok;
}

/** Says why there is no built-in terminal here, if there is none. */
export function explainNoBuiltinTerminal(app: App): void {
  const support = ptySupport();
  if (support.ok) return;
  tellUser(
    app,
    "No built-in terminal here",
    support.reason === "old-windows"
      ? "Liefwork's terminals need Windows 10 version 1809 or later."
      : "Liefwork's own terminals run on Mac and Windows.",
  );
}

/** Tells a Basic install that the built-in terminals (or Call my agent) are
 *  a Pro feature: the Pro prompt, with the price and an Upgrade button. */
export function explainProTerminals(app: App, feature: "terminal" | "agent" = "terminal"): void {
  explainPro(app, feature);
}

/** Opens one of the plugin's own terminals in `leaf` (default: a new
 *  main-area tab), pinned, so a note opened from a coral never replaces it. */
export async function openLiefworkTerminal(
  app: App,
  state: TerminalViewState,
  leaf: WorkspaceLeaf = mainAreaTabLeaf(app.workspace),
): Promise<WorkspaceLeaf> {
  await leaf.setViewState({ type: LIEFWORK_TERMINAL_VIEW, active: true, state: state as unknown as Record<string, unknown> });
  leaf.setPinned(true);
  await app.workspace.revealLeaf(leaf);
  return leaf;
}

export function registerTerminals(plugin: Plugin, host: TerminalHost): void {
  plugin.registerView(LIEFWORK_TERMINAL_VIEW, (leaf) => new LiefworkTerminalView(leaf, host));
  plugin.addCommand({
    id: "open-terminal-vault-root",
    name: "Open terminal at vault root",
    callback: () => {
      const adapter = plugin.app.vault.adapter;
      if (!(adapter instanceof FileSystemAdapter)) return;
      if (!builtinTerminalsSupported()) return explainNoBuiltinTerminal(plugin.app);
      if (!host.allowed()) return explainProTerminals(plugin.app);
      void openLiefworkTerminal(plugin.app, { cwd: adapter.getBasePath(), label: "Vault" });
    },
  });
}
