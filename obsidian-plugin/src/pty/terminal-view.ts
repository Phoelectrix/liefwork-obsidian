/// <reference types="node" />
// The plugin's own terminal: xterm.js in an Obsidian tab, node-pty behind it.
// One shell per tab, started in the tab's folder; closing the tab ends it.

import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { loadNodePty, stopPty, trackPty, type Pty } from "./pty-host.ts";
import { defaultShell, terminalEnv } from "./shell.ts";
import {
  clipboardKey,
  closeNeedsWarning,
  pasteText,
  statusBarInset,
  TERMINAL_MIN_CONTRAST,
  terminalTheme,
  type TerminalColors,
} from "./terminal-policy.ts";

export const LIEFWORK_TERMINAL_VIEW = "liefwork-terminal";

export interface TerminalViewState {
  cwd: string;
  label: string;
  /** The coral branch it belongs to (vault-relative; "" = the vault). Absent:
   *  a plain terminal, tied to no branch. */
  branchPath?: string;
  /** The branch's agent colour, kept so a restored terminal keeps it. */
  color?: string;
  /** Typed into the shell once it starts (e.g. "claude"). Not saved: a
   *  terminal restored after a restart opens at its prompt. */
  startCommand?: string;
}

/** What the plugin provides to each terminal. */
export interface TerminalHost {
  /** Whether built-in terminals may run here (Pro). */
  allowed(): boolean;
  /** A terminal tied to a branch started (also after a restart): bind it. */
  started(leaf: WorkspaceLeaf, branchPath: string, color: string): void;
  /** Ask before closing a running terminal; resolves true to close. */
  confirmClose(label: string): Promise<boolean>;
  /** The plugin is unloading: close without asking. */
  unloading(): boolean;
}

function cssVar(el: HTMLElement, name: string, fallback: string): string {
  const v = el.win.getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

export class LiefworkTerminalView extends ItemView {
  private state: TerminalViewState = { cwd: "", label: "Terminal" };
  private term: Terminal | null = null;
  private fit: FitAddon | null = null;
  private pty: Pty | null = null;
  private shellFile = "";
  private resizeObs: ResizeObserver | null = null;
  private host: HTMLElement | null = null;
  private exited = false;
  private typed = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: TerminalHost,
  ) {
    super(leaf);
    this.guardClose();
  }

  getViewType(): string {
    return LIEFWORK_TERMINAL_VIEW;
  }
  getDisplayText(): string {
    return this.state.label;
  }
  getIcon(): string {
    return "terminal-square";
  }

  /** Whether closing it now should ask first (terminal-policy.ts). */
  needsCloseWarning(): boolean {
    if (!this.pty) return false;
    let foreground = "";
    try {
      foreground = (this.pty as Pty & { process?: string }).process ?? "";
    } catch {
      // the pty is gone
    }
    return closeNeedsWarning({
      platform: process.platform,
      exited: this.exited,
      foreground,
      shellFile: this.shellFile,
      typed: this.typed,
    });
  }

  getState(): Record<string, unknown> {
    const { startCommand: _once, ...kept } = this.state;
    return { ...kept };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s = state as Partial<TerminalViewState> | null;
    if (s?.cwd && !this.pty && !this.host) {
      this.state = {
        cwd: s.cwd,
        label: s.label ?? "Terminal",
        ...(s.branchPath !== undefined ? { branchPath: s.branchPath } : {}),
        ...(s.color ? { color: s.color } : {}),
        ...(s.startCommand ? { startCommand: s.startCommand } : {}),
      };
      this.start();
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("liefwork-terminal-view");
  }

  /** The tab's close button, Cmd/Ctrl+W and "Close tab" all end in
   *  leaf.detach(); while something runs in the terminal, ask first. Patched on
   *  this leaf only, and only while this view is the leaf's view. */
  private guardClose(): void {
    const leaf = this.leaf as WorkspaceLeaf & { detach: () => void };
    const original = leaf.detach.bind(leaf);
    let asking = false;
    leaf.detach = () => {
      // No question when the plugin unloads, or when the tab's window is
      // closing (the pop-out going away takes its terminals with it).
      const win = this.contentEl.win as Window & { closed?: boolean };
      if (leaf.view !== this || this.plugin.unloading() || win.closed === true || !this.needsCloseWarning()) {
        original();
        return;
      }
      if (asking) return;
      asking = true;
      void this.plugin.confirmClose(this.state.label).then((ok) => {
        asking = false;
        if (ok) original();
      });
    };
  }

  private start(): void {
    const el = this.contentEl;
    const color = this.state.color;
    if (color) {
      el.addClass("liefwork-terminal-agent");
      el.style.setProperty("--liefwork-agent-color", color);
    }
    const host = el.createDiv({ cls: "liefwork-terminal-host" });
    this.host = host;
    if (!this.plugin.allowed()) {
      host.addClass("liefwork-terminal-locked");
      host.setText("Liefwork's built-in terminals come with Liefwork Pro. See Settings → Liefwork, then reopen this tab.");
      return;
    }
    const term = new Terminal({
      fontFamily: cssVar(el, "--font-monospace", "Menlo, Consolas, monospace"),
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: false,
      scrollback: 5000,
      minimumContrastRatio: TERMINAL_MIN_CONTRAST,
      theme: this.theme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // A clicked link goes to the system browser, and only a web address does.
    term.loadAddon(
      new WebLinksAddon((_e, uri) => {
        if (/^https?:\/\//i.test(uri)) window.open(uri);
      }),
    );
    // Windows copy and paste (terminal-policy.ts); Mac's Cmd keys reach xterm.
    term.attachCustomKeyEventHandler((e) => {
      const action = clipboardKey(process.platform, e, term.hasSelection());
      if (action === "copy") {
        void navigator.clipboard.writeText(term.getSelection());
        term.clearSelection();
        e.preventDefault();
        return false;
      }
      if (action === "paste") {
        void navigator.clipboard.readText().then((t) => term.paste(pasteText(process.platform, t)));
        e.preventDefault();
        return false;
      }
      return true;
    });
    term.open(host);
    this.term = term;
    // Light or dark mode changed while it is open: follow it.
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        if (this.term) this.term.options.theme = this.theme();
      }),
    );
    this.fit = fit;
    this.safeFit();

    let pty: Pty;
    try {
      const shell = defaultShell(process.platform, process.env);
      this.shellFile = shell.file;
      pty = loadNodePty().spawn(shell.file, shell.args, {
        name: "xterm-256color",
        cols: Math.max(term.cols, 2),
        rows: Math.max(term.rows, 1),
        cwd: this.state.cwd,
        env: terminalEnv(process.env),
      });
    } catch (err) {
      term.write(`\r\nCould not start the terminal: ${err instanceof Error ? err.message : String(err)}\r\n`);
      console.error("Liefwork terminal", err);
      return;
    }
    this.pty = pty;
    trackPty(pty);
    // Its window closing ends it: a terminal in a pop-out must not outlive
    // the window, whatever the close guard is waiting on.
    this.registerDomEvent(el.win, "unload", () => this.stop());
    pty.onData((d) => term.write(d));
    pty.onExit(({ exitCode }) => {
      this.exited = true;
      term.write(`\r\n[Process ended${exitCode ? ` with code ${exitCode}` : ""}]\r\n`);
    });
    term.onData((d) => {
      if (this.exited) return;
      this.typed = true;
      pty.write(d);
    });
    term.onResize(({ cols, rows }) => {
      if (!this.exited) pty.resize(Math.max(cols, 2), Math.max(rows, 1));
    });
    if (this.state.startCommand) {
      // The shell reads it once its startup files have run.
      this.typed = true;
      pty.write(`${this.state.startCommand}\r`);
    }
    if (this.state.branchPath !== undefined && color) {
      this.plugin.started(this.leaf, this.state.branchPath, color);
    }

    this.resizeObs = new ResizeObserver(() => this.safeFit());
    this.resizeObs.observe(host);
    this.register(() => this.resizeObs?.disconnect());
    term.focus();
  }

  /** Its colours, from Obsidian's current theme (terminal-policy.ts). */
  private theme(): TerminalColors {
    const el = this.contentEl;
    return terminalTheme(el.doc.body.hasClass("theme-light"), {
      background: cssVar(el, "--background-primary", "#1e1e1e"),
      foreground: cssVar(el, "--text-normal", "#dcddde"),
      cursor: this.state.color ?? cssVar(el, "--text-accent", "#a78bfa"),
      selectionBackground: cssVar(el, "--text-selection", "#3a3a5a"),
    });
  }

  /** Keeps the terminal's foot clear of Obsidian's status bar. */
  private clearStatusBar(host: HTMLElement): void {
    // A hidden bar measures zero and is ignored; a pop-out window has none.
    const bar = this.contentEl.doc.querySelector<HTMLElement>(".status-bar");
    const inset = statusBarInset(this.contentEl.getBoundingClientRect(), bar?.getBoundingClientRect() ?? null);
    const height = inset > 0 ? `calc(100% - ${inset}px)` : "";
    if (host.style.height !== height) host.style.height = height;
  }

  /** Fits the terminal to its tab; a hidden tab (zero size) is left alone. */
  private safeFit(): void {
    const host = this.host;
    if (!host || host.clientWidth === 0 || host.clientHeight === 0) return;
    this.clearStatusBar(host);
    try {
      this.fit?.fit();
    } catch {
      // xterm not yet laid out
    }
  }

  onResize(): void {
    this.safeFit();
  }

  /** Ends the shell and releases the terminal (pty-host stopPty). */
  private stop(): void {
    if (this.pty) stopPty(this.pty, this.exited);
    this.pty = null;
  }

  async onClose(): Promise<void> {
    this.resizeObs?.disconnect();
    this.stop();
    this.term?.dispose();
    this.term = null;
  }
}
