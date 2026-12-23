// Pure decisions for the plugin's own terminals (unit-tested).

/** Which terminal a coral's "Open terminal here" opens. Liefwork's own
 *  terminals are the only route (founder, 23 December 2026: no dependency on
 *  the community Terminal plugin).
 *  - builtin: Liefwork's own (Mac, Windows 10 1809+), a Pro feature;
 *  - pro-needed: a Basic install where they would run: say it is Pro;
 *  - unsupported: no built-in terminal on this computer (Linux, old Windows). */
export type TerminalRoute = "builtin" | "pro-needed" | "unsupported";

export function terminalRoute(builtinSupported: boolean, isPro: boolean): TerminalRoute {
  if (!builtinSupported) return "unsupported";
  return isPro ? "builtin" : "pro-needed";
}

/** Whether closing a terminal tab should ask first: only while something is
 *  running in it. On Mac the shell reports its foreground program, so an idle
 *  prompt closes quietly and a running agent (or any program) asks. Windows
 *  reports no foreground program, so there it asks once anything has been
 *  typed into a live shell. */
export function closeNeedsWarning(s: {
  platform: string;
  exited: boolean;
  /** node-pty's foreground program name (Mac: the real one; Windows: the shell). */
  foreground: string;
  /** The shell started, as a path or a name. */
  shellFile: string;
  /** Anything typed (or started) in it yet. */
  typed: boolean;
}): boolean {
  if (s.exited) return false;
  if (s.platform === "win32") return s.typed;
  const base = (p: string) => p.split(/[\\/]/).pop()!.replace(/^-/, "").toLowerCase();
  return s.foreground !== "" && base(s.foreground) !== base(s.shellFile);
}

/** Copy and paste keys the terminal hands to the system instead of the shell.
 *  Mac: Cmd+C / Cmd+V reach xterm's own copy and paste already; nothing to do.
 *  Windows (as Windows Terminal): Ctrl+V pastes; Ctrl+C copies when text is
 *  selected and otherwise interrupts; Ctrl+Shift+C / Ctrl+Shift+V always copy
 *  and paste. */
export function clipboardKey(
  platform: string,
  e: { type: string; key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean },
  hasSelection: boolean,
): "copy" | "paste" | null {
  if (platform !== "win32" || e.type !== "keydown" || !e.ctrlKey || e.altKey || e.metaKey) return null;
  const k = e.key.toLowerCase();
  if (k === "v") return "paste";
  if (k === "c" && (e.shiftKey || hasSelection)) return "copy";
  return null;
}

/** Every process started under `root`, from `ps -A -o pid=,ppid=` output:
 *  children first found, then theirs (root itself excluded). Closing a
 *  terminal ends these too, so nothing it started outlives its tab — not even
 *  a program that ignores the hang-up signal. */
export function descendantPids(psOutput: string, root: number): number[] {
  const kids = new Map<number, number[]>();
  for (const line of psOutput.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue;
    const list = kids.get(ppid) ?? [];
    list.push(pid);
    kids.set(ppid, list);
  }
  const out: number[] = [];
  const queue = [root];
  const seen = new Set([root]);
  while (queue.length > 0) {
    for (const c of kids.get(queue.shift()!) ?? []) {
      if (seen.has(c)) continue;
      seen.add(c);
      out.push(c);
      queue.push(c);
    }
  }
  return out;
}

/** What a paste sends to the shell. Windows' PowerShell has no bracketed
 *  paste, so a copied line's own line ending would run it at once: a single
 *  line arrives without its trailing line ending and spaces, and waits for
 *  Enter (Windows Terminal trims the same way). Several lines arrive whole. */
export function pasteText(platform: string, text: string): string {
  if (platform !== "win32") return text;
  const trimmed = text.replace(/\s+$/, "");
  return /[\r\n]/.test(trimmed) ? text : trimmed;
}

export interface TerminalColors {
  background: string;
  foreground: string;
  cursor: string;
  selectionBackground: string;
  [ansi: string]: string;
}

/** The terminal's colours. On a light page the shell's own colours (yellow
 *  commands, grey hints) are made for a dark one: there the sixteen ANSI
 *  colours come from a palette made for white (as VS Code's light terminal).
 *  On a dark page xterm's own palette stands. The view also asks xterm for a
 *  minimum contrast, which lifts anything still too faint. */
export function terminalTheme(light: boolean, base: TerminalColors): TerminalColors {
  if (!light) return { ...base };
  return {
    ...base,
    black: "#000000",
    red: "#cd3131",
    green: "#107c10",
    yellow: "#8a6d00",
    blue: "#0451a5",
    magenta: "#bc05bc",
    cyan: "#0e7490",
    white: "#555555",
    brightBlack: "#666666",
    brightRed: "#b91c1c",
    brightGreen: "#15803d",
    brightYellow: "#946c00",
    brightBlue: "#0451a5",
    brightMagenta: "#a21caf",
    brightCyan: "#0e7490",
    brightWhite: "#3f3f3f",
  };
}

/** The xterm contrast floor (WCAG AA for text, as VS Code's terminal). */
export const TERMINAL_MIN_CONTRAST = 4.5;

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Obsidian's status bar floats over the bottom of the workspace, so a
 *  terminal there would hide its last line, and the cursor, under it. Returns
 *  how many pixels to leave free at the terminal's foot: the overlap plus a
 *  small gap, or 0 when the bar is absent, hidden or beside the terminal. */
export function statusBarInset(content: Box, bar: Box | null): number {
  if (!bar || bar.bottom - bar.top <= 0) return 0;
  if (bar.right <= content.left || bar.left >= content.right) return 0;
  const overlap = content.bottom - bar.top;
  return overlap > 0 ? Math.ceil(overlap) + 4 : 0;
}
