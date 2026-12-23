/// <reference types="node" />
// Loads node-pty for this computer: writes the embedded files to the per-user
// folder (checking every hash first) and requires it from there. Desktop only;
// live-verified rather than unit-tested (it touches node and the disk).

import { PTY_BUNDLE } from "liefwork-pty-files";
import {
  ensurePtyFiles,
  filesFor,
  MIN_WINDOWS_BUILD,
  platformKey,
  ptyHome,
  setId,
  windowsBuild,
  type PtyBundle,
  type PtyFs,
} from "./pty-install.ts";
import { descendantPids } from "./terminal-policy.ts";

/** The part of node-pty's API the terminals use. */
export interface Pty {
  readonly pid: number;
  onData(cb: (data: string) => void): { dispose(): void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose(): void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  /** Releases the terminal itself (Mac: closes Obsidian's end, so the system
   *  hangs up everything still attached to it). */
  destroy?(): void;
}

/** Every terminal still open, so none outlives its tab, its window or the
 *  plugin (stopAllPtys). */
const live = new Set<Pty>();

/** Ends a terminal for good, whatever state it is in: kill() ends the shell
 *  (on Windows, after it exited, it also releases the console), destroy()
 *  releases Obsidian's end. Each step may throw on a terminal already gone. */
export function stopPty(p: Pty, exited: boolean): void {
  live.delete(p);
  // Mac: everything the shell started, found before the shell goes (their
  // parent links break once it does). Windows ends the tree in kill()
  // (taskkill /T, pty-embed.mjs).
  const tree = process.platform !== "win32" && !exited ? processTree(p.pid) : [];
  if (!exited || process.platform === "win32") {
    try {
      p.kill();
    } catch {
      // already gone
    }
  }
  if (process.platform !== "win32") {
    try {
      p.destroy?.();
    } catch {
      // already released
    }
  }
  // Ask the rest to stop, then force any still there a second later: a
  // program that ignores the hang-up (measured: `trap "" HUP; sleep`)
  // otherwise outlives the closed tab until Obsidian quits.
  if (tree.length > 0) {
    signalAll(tree, "SIGTERM");
    window.setTimeout(() => signalAll(tree, "SIGKILL"), 1000);
  }
}

/** The shell's descendants now (terminal-policy.ts descendantPids). */
function processTree(pid: number): number[] {
  try {
    const cp = nodeRequire()("child_process") as typeof import("child_process");
    const out = cp.execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 2000 });
    return descendantPids(out, pid);
  } catch {
    return [];
  }
}

function signalAll(pids: number[], sig: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, sig);
    } catch {
      // already ended
    }
  }
}

export function trackPty(p: Pty): void {
  live.add(p);
}

/** Stops every terminal still open: the plugin unloading, Obsidian reloading
 *  or quitting. */
export function stopAllPtys(): void {
  for (const p of [...live]) stopPty(p, false);
}
export interface NodePty {
  spawn(
    file: string,
    args: string[],
    opts: {
      name: string;
      cols: number;
      rows: number;
      cwd: string;
      env: Record<string, string>;
    },
  ): Pty;
}

type NodeRequire = (id: string) => unknown;
export function nodeRequire(): NodeRequire {
  const r = (window as unknown as { require?: NodeRequire }).require;
  if (!r) throw new Error("Terminals need the desktop app.");
  return r;
}

export type PtySupport =
  | { ok: true; key: string; home: string }
  | { ok: false; reason: "platform" | "old-windows" };

/** Whether this computer can run the plugin's own terminals, and where their
 *  files go. Cheap: no disk access. */
export function ptySupport(): PtySupport {
  const req = nodeRequire();
  const os = req("os") as { homedir(): string; release(): string };
  const path = req("path") as { join(...p: string[]): string };
  const key = platformKey(process.platform, process.arch);
  const home = ptyHome(process.platform, process.env, os.homedir(), (...p) => path.join(...p));
  if (!key || !home) return { ok: false, reason: "platform" };
  if (process.platform === "win32" && windowsBuild(os.release()) < MIN_WINDOWS_BUILD) {
    return { ok: false, reason: "old-windows" };
  }
  return { ok: true, key, home };
}

/** A Buffer viewed as a plain Uint8Array (no copy). */
const u8 = (b: Buffer): Uint8Array => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

function nodeFs(): PtyFs {
  const req = nodeRequire();
  const fs = req("fs") as typeof import("fs");
  const crypto = req("crypto") as typeof import("crypto");
  const path = req("path") as typeof import("path");
  return {
    readFile: (p) => {
      try {
        return u8(fs.readFileSync(p));
      } catch {
        return null;
      }
    },
    writeFile: (p, d) => fs.writeFileSync(p, d),
    mkdirp: (p) => fs.mkdirSync(p, { recursive: true }),
    chmodExec: (p) => fs.chmodSync(p, 0o755),
    rename: (a, b) => fs.renameSync(a, b),
    sha256: (d) => crypto.createHash("sha256").update(d).digest("hex"),
    join: (...p) => path.join(...p),
    fromBase64: (b) => u8(Buffer.from(b, "base64")),
  };
}

let loaded: NodePty | null = null;

/** node-pty, written out and verified on every first use in a session. */
export function loadNodePty(): NodePty {
  if (loaded) return loaded;
  const support = ptySupport();
  if (!support.ok) throw new Error(`Terminals are not available here (${support.reason}).`);
  const bundle = PTY_BUNDLE as PtyBundle;
  const files = filesFor(bundle, support.key);
  if (!files) throw new Error(`No terminal files for ${support.key}.`);
  const fs = nodeFs();
  const dir = fs.join(support.home, setId(bundle, files, (s) => fs.sha256(new TextEncoder().encode(s))));
  ensurePtyFiles(fs, dir, files);
  // node-pty looks for its native file in build/ before prebuilds/: only the
  // checked prebuilds/ may load, so anything under build/ stops it here.
  const nodeFsMod = nodeRequire()("fs") as typeof import("fs");
  if (nodeFsMod.existsSync(fs.join(dir, "build"))) {
    throw new Error(`Unexpected files in ${fs.join(dir, "build")}: delete that folder and try again.`);
  }
  loaded = nodeRequire()(dir) as NodePty;
  return loaded;
}
