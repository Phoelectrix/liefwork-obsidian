import { test, expect, describe } from "bun:test";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
  ensurePtyFiles,
  filesFor,
  platformKey,
  ptyHome,
  setId,
  windowsBuild,
  MIN_WINDOWS_BUILD,
  type PtyBundle,
  type PtyFile,
  type PtyFs,
} from "../src/pty/pty-install.ts";
import { defaultShell, terminalEnv } from "../src/pty/shell.ts";
import { collectPtyFiles } from "../pty-embed.mjs";

const sha = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const file = (rel: string, text: string, exec = false): PtyFile => {
  const b = Buffer.from(text);
  return { rel, b64: b.toString("base64"), sha256: sha(b), exec };
};

function memFs() {
  const files = new Map<string, Uint8Array>();
  const execs = new Set<string>();
  const fs: PtyFs = {
    readFile: (p) => files.get(p) ?? null,
    writeFile: (p, d) => void files.set(p, d),
    mkdirp: () => {},
    chmodExec: (p) => void execs.add(p),
    rename: (a, b) => {
      files.set(b, files.get(a)!);
      files.delete(a);
      if (execs.delete(a)) execs.add(b);
    },
    sha256: sha,
    join: (...p) => posix.join(...p),
    fromBase64: (b) => new Uint8Array(Buffer.from(b, "base64")),
  };
  return { fs, files, execs };
}

describe("platforms", () => {
  test("Mac and Windows on x64 and arm64 only", () => {
    expect(platformKey("darwin", "arm64")).toBe("darwin-arm64");
    expect(platformKey("win32", "x64")).toBe("win32-x64");
    expect(platformKey("linux", "x64")).toBeNull();
    expect(platformKey("win32", "ia32")).toBeNull();
  });
  test("the folder is per user and outside the vault", () => {
    const j = (...p: string[]) => posix.join(...p);
    expect(ptyHome("darwin", {}, "/Users/a", j)).toBe("/Users/a/Library/Application Support/Liefwork/terminals");
    expect(ptyHome("win32", { APPDATA: "/C/Users/a/AppData/Roaming" }, "/C/Users/a", j)).toBe(
      "/C/Users/a/AppData/Roaming/Liefwork/terminals",
    );
    expect(ptyHome("linux", {}, "/home/a", j)).toBeNull();
  });
  test("Windows build floor", () => {
    expect(windowsBuild("10.0.22631")).toBe(22631);
    expect(windowsBuild("10.0.17134") < MIN_WINDOWS_BUILD).toBe(true);
    expect(windowsBuild("garbage")).toBe(0);
  });
});

describe("ensurePtyFiles", () => {
  const files = [file("lib/index.js", "index"), file("prebuilds/darwin-x64/spawn-helper", "helper", true)];

  test("writes every file, marks the helper executable", () => {
    const m = memFs();
    expect(ensurePtyFiles(m.fs, "/d", files).written).toBe(2);
    expect(Buffer.from(m.files.get("/d/lib/index.js")!).toString()).toBe("index");
    expect(m.execs.has("/d/prebuilds/darwin-x64/spawn-helper")).toBe(true);
    expect([...m.files.keys()].some((k) => k.includes(".tmp-"))).toBe(false);
  });
  test("leaves intact files alone and rewrites a changed one before load", () => {
    const m = memFs();
    ensurePtyFiles(m.fs, "/d", files);
    m.files.set("/d/lib/index.js", new Uint8Array(Buffer.from("tampered")));
    expect(ensurePtyFiles(m.fs, "/d", files).written).toBe(1);
    expect(Buffer.from(m.files.get("/d/lib/index.js")!).toString()).toBe("index");
  });
  test("refuses a damaged embedded file", () => {
    const bad = { ...files[0], sha256: "0".repeat(64) };
    expect(() => ensurePtyFiles(memFs().fs, "/d", [bad])).toThrow(/damaged/);
  });
  test("throws if the written bytes do not read back", () => {
    const m = memFs();
    m.fs.rename = () => {};
    expect(() => ensurePtyFiles(m.fs, "/d", files)).toThrow(/Could not write/);
  });
});

describe("the embedded bundle", () => {
  const bundle = collectPtyFiles() as PtyBundle;
  test("ships no .pdb, winpty, .exe or .dll (Windows uses its own console); the Mac helper is executable", () => {
    const all = [...bundle.common, ...Object.values(bundle.platforms).flat()];
    expect(all.some((f) => /\.pdb$|winpty/.test(f.rel))).toBe(false);
    expect(all.some((f) => /\.(exe|dll)$/.test(f.rel))).toBe(false);
    for (const k of ["win32-x64", "win32-arm64"]) {
      expect(bundle.platforms[k].map((f) => f.rel)).toEqual([`prebuilds/${k}/conpty.node`]);
    }
    for (const k of ["darwin-x64", "darwin-arm64"]) {
      expect(bundle.platforms[k].find((f) => f.rel.endsWith("spawn-helper"))?.exec).toBe(true);
    }
    expect(bundle.common.some((f) => f.rel === "LICENSE")).toBe(true);
  });
  test("the Windows files are patched: no Worker, no fork", () => {
    const text = (rel: string) => Buffer.from(bundle.common.find((f) => f.rel === rel)!.b64, "base64").toString();
    expect(text("lib/windowsConoutConnection.js")).not.toContain(`require("worker_threads")`);
    const agent = text("lib/windowsPtyAgent.js");
    expect(agent).toContain("taskkill");
    expect(agent).not.toContain("this._getConsoleProcessList().then");
  });
  test("a changed file set gets a new folder", () => {
    const h = (s: string) => createHash("sha256").update(s).digest("hex");
    const mac = filesFor(bundle, "darwin-x64")!;
    const win = filesFor(bundle, "win32-x64")!;
    expect(setId(bundle, mac, h)).not.toBe(setId(bundle, win, h));
    expect(setId(bundle, mac, h)).toMatch(/^node-pty-1\.1\.0-[0-9a-f]{12}$/);
    expect(filesFor(bundle, "linux-x64")).toBeNull();
  });
});

describe("shell", () => {
  test("login shell on Mac, PowerShell on Windows", () => {
    expect(defaultShell("darwin", { SHELL: "/bin/bash" })).toEqual({ file: "/bin/bash", args: ["-l"] });
    expect(defaultShell("darwin", {})).toEqual({ file: "/bin/zsh", args: ["-l"] });
    expect(defaultShell("win32", {}).file).toBe("powershell.exe");
  });
  test("Electron's switches are not passed on", () => {
    const env = terminalEnv({ PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "x", LANG: "el_GR.UTF-8" });
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.TERM).toBe("xterm-256color");
    expect(env.LANG).toBe("el_GR.UTF-8");
  });
});
