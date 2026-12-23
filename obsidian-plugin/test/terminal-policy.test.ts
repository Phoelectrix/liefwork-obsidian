import { describe, expect, test } from "bun:test";
import {
  clipboardKey,
  closeNeedsWarning,
  descendantPids,
  pasteText,
  statusBarInset,
  terminalRoute,
  terminalTheme,
} from "../src/pty/terminal-policy.ts";

describe("which terminal opens", () => {
  test("Liefwork's own, for Pro where it runs", () => {
    expect(terminalRoute(true, true)).toBe("builtin");
  });
  test("Basic where it runs: told it is Pro", () => {
    expect(terminalRoute(true, false)).toBe("pro-needed");
  });
  test("no built-in terminal here (Linux, old Windows): unsupported, Pro or not", () => {
    expect(terminalRoute(false, true)).toBe("unsupported");
    expect(terminalRoute(false, false)).toBe("unsupported");
  });
});

describe("the warning before closing", () => {
  const mac = { platform: "darwin", exited: false, shellFile: "/bin/zsh", typed: true };
  test("Mac: an idle prompt closes quietly; a running program asks", () => {
    expect(closeNeedsWarning({ ...mac, foreground: "zsh" })).toBe(false);
    expect(closeNeedsWarning({ ...mac, foreground: "-zsh" })).toBe(false);
    expect(closeNeedsWarning({ ...mac, foreground: "claude" })).toBe(true);
    expect(closeNeedsWarning({ ...mac, foreground: "node" })).toBe(true);
  });
  test("an ended shell never asks", () => {
    expect(closeNeedsWarning({ ...mac, foreground: "claude", exited: true })).toBe(false);
  });
  test("Windows: asks once something was typed into a live shell", () => {
    const win = { platform: "win32", exited: false, shellFile: "powershell.exe", foreground: "powershell.exe" };
    expect(closeNeedsWarning({ ...win, typed: false })).toBe(false);
    expect(closeNeedsWarning({ ...win, typed: true })).toBe(true);
  });
});

describe("copy and paste keys", () => {
  const k = (key: string, o: Partial<{ ctrlKey: boolean; shiftKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    ({ type: "keydown", key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });
  test("Mac: left to xterm", () => {
    expect(clipboardKey("darwin", k("v", { metaKey: true }), false)).toBe(null);
    expect(clipboardKey("darwin", k("c", { ctrlKey: true }), true)).toBe(null);
  });
  test("Windows: Ctrl+V pastes; Ctrl+C copies a selection, else interrupts; Ctrl+Shift always", () => {
    expect(clipboardKey("win32", k("v", { ctrlKey: true }), false)).toBe("paste");
    expect(clipboardKey("win32", k("c", { ctrlKey: true }), true)).toBe("copy");
    expect(clipboardKey("win32", k("c", { ctrlKey: true }), false)).toBe(null);
    expect(clipboardKey("win32", k("C", { ctrlKey: true, shiftKey: true }), false)).toBe("copy");
    expect(clipboardKey("win32", k("V", { ctrlKey: true, shiftKey: true }), false)).toBe("paste");
    expect(clipboardKey("win32", { ...k("v", { ctrlKey: true }), type: "keyup" }, false)).toBe(null);
  });
});

describe("the processes a terminal started", () => {
  test("children and grandchildren, not the shell, not strangers", () => {
    const ps = ["  1     0", " 100     1", " 101   100", " 102   101", " 103   101", " 200     1", " 201   200", ""].join("\n");
    expect(descendantPids(ps, 100).sort()).toEqual([101, 102, 103]);
    expect(descendantPids(ps, 999)).toEqual([]);
  });
});

describe("what a paste sends", () => {
  test("Windows: one copied line arrives without its line ending, so it waits for Enter", () => {
    expect(pasteText("win32", "Get-ChildItem\r\n")).toBe("Get-ChildItem");
    expect(pasteText("win32", "café Ελληνικά  \n")).toBe("café Ελληνικά");
  });
  test("Windows: several lines arrive whole (each runs, as in Windows Terminal)", () => {
    const three = "echo one\r\necho two\r\necho three\r\n";
    expect(pasteText("win32", three)).toBe(three);
  });
  test("Mac: unchanged (the shell's own paste handling keeps it from running)", () => {
    expect(pasteText("darwin", "ls\n")).toBe("ls\n");
  });
});

describe("the terminal's colours", () => {
  const base = { background: "#ffffff", foreground: "#222222", cursor: "#a78bfa", selectionBackground: "#ccd" };
  test("light: a palette made for a light page; dark: xterm's own", () => {
    const light = terminalTheme(true, base);
    expect(light.background).toBe("#ffffff");
    expect(light.yellow).toBeDefined();
    expect(light.brightYellow).not.toBe("#ffff55");
    expect(terminalTheme(false, base).yellow).toBeUndefined();
  });
});

describe("room for Obsidian's status bar", () => {
  const content = { top: 40, bottom: 800, left: 300, right: 1200 };
  test("a status bar over the terminal's bottom edge: the overlap, plus a little", () => {
    expect(statusBarInset(content, { top: 776, bottom: 800, left: 900, right: 1200 })).toBe(28);
  });
  test("no status bar, a hidden one, or one beside the terminal: nothing", () => {
    expect(statusBarInset(content, null)).toBe(0);
    expect(statusBarInset(content, { top: 0, bottom: 0, left: 0, right: 0 })).toBe(0);
    expect(statusBarInset(content, { top: 776, bottom: 800, left: 0, right: 280 })).toBe(0);
    expect(statusBarInset({ ...content, bottom: 700 }, { top: 776, bottom: 800, left: 900, right: 1200 })).toBe(0);
  });
});
