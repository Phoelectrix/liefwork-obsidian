// The patched Windows half of node-pty, run against a stand-in console.
//
// Windows' ConPTY connect step (conpty.cc PtyConnect → ConnectNamedPipe) stops
// the calling thread until something has opened the console's output pipe.
// node-pty opens it from a worker; Obsidian has no workers, so our patch must
// open it on the main thread BEFORE that step. Opening it a tick later froze
// Obsidian for good (the founder's Windows test, 21 December 2026).

import { describe, expect, test } from "bun:test";
import { collectPtyFiles } from "../pty-embed.mjs";

type Mod = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function harness() {
  const log: string[] = [];
  class FakeSocket {
    readable = true;
    fd: number | undefined;
    constructor(o?: { fd?: number }) { this.fd = o?.fd; }
    setEncoding() {}
    on() { return this; }
    emit() { return true; }
    write() { return true; }
    connect(name: string) { log.push(`open output ${name}`); }
    destroy() { log.push(this.fd === undefined ? "close output" : "close input"); }
  }
  const native = {
    startProcess: () => ({ fd: -1, pty: 7, conin: "IN", conout: "OUT" }),
    connect: () => {
      // The real one never returns here if nobody has opened the output pipe.
      if (!log.includes("open output OUT")) throw new Error("deadlock: output pipe not open");
      log.push("connect");
      return { pid: 42 };
    },
    kill: () => { log.push("close console"); },
  };
  const text = new Map(
    (collectPtyFiles() as { common: { rel: string; b64: string }[] }).common.map((f) => [f.rel, Buffer.from(f.b64, "base64").toString("utf8")]),
  );
  const fakes: Mod = {
    fs: { openSync: () => 9 },
    os: { release: () => "10.0.22631" },
    path: { resolve: (p: string) => p, join: (...p: string[]) => p.join("/") },
    net: { Socket: FakeSocket },
    child_process: { spawn: () => ({ on: () => {} }), fork: () => { throw new Error("must not fork"); } },
    "./utils": { loadNativeModule: () => ({ module: native }) },
  };
  const load = (rel: string): Mod => {
    const exports: Mod = {};
    const req = (id: string): Mod => {
      if (id in fakes) return fakes[id];
      const file = `lib/${id.replace("./", "")}.js`;
      if (!text.has(file)) throw new Error(`unexpected require: ${id}`);
      return load(file);
    };
    new Function("exports", "require", "__dirname", text.get(rel)!)(exports, req, "/lib");
    return exports;
  };
  const { WindowsPtyAgent } = load("lib/windowsPtyAgent.js");
  const open = (bundled: boolean) =>
    new WindowsPtyAgent("powershell.exe", ["-NoLogo"], [], "C:\\x", 80, 24, false, undefined, bundled);
  return { log, open };
}

for (const [name, bundled] of [["Standard", false], ["Bundled", true]] as const) {
  describe(`Windows console: ${name}`, () => {
    test("opens the output pipe before the step that waits for it, and only once", async () => {
      const { log, open } = harness();
      open(bundled);
      expect(log).toEqual(["open output OUT", "connect"]);
      await new Promise((r) => setTimeout(r, 5));
      expect(log).toEqual(["open output OUT", "connect"]);
    });

    test("lets go of the output before closing the console, so closing can't wait on it", () => {
      const { log, open } = harness();
      open(bundled).kill();
      expect(log.indexOf("close output")).toBeGreaterThan(-1);
      expect(log.indexOf("close output")).toBeLessThan(log.indexOf("close console"));
    });
  });
}
