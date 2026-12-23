// Build-time embed of node-pty for the plugin's own terminals.
//
// The store forbids installing dependencies, so node-pty's JS and the native
// files for each supported platform are carried inside main.js (base64, with a
// SHA-256 each) and written out on first use by src/pty/pty-install.ts. This
// esbuild plugin produces the virtual module `liefwork-pty-files` from the
// pinned node-pty in node_modules.
//
// Two of node-pty's Windows files are patched (MIT allows it; the notice is
// kept and the change is marked): Obsidian's renderer cannot create
// worker_threads Workers, and Obsidian ships with Electron's RunAsNode fuse
// off, so node-pty cannot fork a Node helper either. The build fails if the
// pinned source no longer matches what the patches expect.

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

export const PTY_VERSION = "1.1.0";
// Found by Node's own resolution, so a build after a root-only install (the
// directory's clean-environment check) finds the root's node-pty as well as
// this folder's. Its install script never runs (.npmrc ignore-scripts, empty
// trustedDependencies): the embed needs only the files the package ships.
const ROOT = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));

/** node-pty's own JS: only what spawn() reaches on Mac and Windows. */
const LIB = [
  "package.json",
  "LICENSE",
  "lib/index.js",
  "lib/terminal.js",
  "lib/eventEmitter2.js",
  "lib/utils.js",
  "lib/interfaces.js",
  "lib/types.js",
  "lib/unixTerminal.js",
  "lib/windowsTerminal.js",
  "lib/windowsPtyAgent.js",
  "lib/windowsConoutConnection.js",
  "lib/shared/conout.js",
];

/** Native files per platform. winpty and the .pdb debug files are never
 *  shipped. Windows runs on the system's own ConPTY (Windows 10 1809+), so it
 *  needs only conpty.node: the founder's Windows test (21 December 2026)
 *  preferred it to node-pty's bundled conpty.dll + OpenConsole.exe, which are
 *  no longer carried. */
const NATIVE = {
  "darwin-x64": ["pty.node", "spawn-helper"],
  "darwin-arm64": ["pty.node", "spawn-helper"],
  "win32-x64": ["conpty.node"],
  "win32-arm64": ["conpty.node"],
};

const MODIFIED = "// Modified for Liefwork (see pty-embed.mjs): ";

const CONOUT_MAIN_THREAD = `"use strict";
/**
 * Copyright (c) 2020, Microsoft Corporation (MIT License).
 */
${MODIFIED}node-pty drains the ConPTY output pipe on a
// worker_threads Worker; Obsidian's renderer cannot create Workers, so the
// pipe is read on the main thread. The deadlock the worker guards against
// (ClosePseudoConsole waiting for unread output) is avoided in
// WindowsPtyAgent.kill, which stops reading before it closes the console.
//
// The pipe must be opened at once, inside WindowsPtyAgent's constructor: the
// native connect() that follows there blocks this thread until the pipe's
// other end is open (ConnectNamedPipe). Opened a tick later, it never returns.
// So onReady calls its listener straight away instead of on an event.
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConoutConnection = void 0;
var ConoutConnection = /** @class */ (function () {
    function ConoutConnection(_conoutPipeName, _useConptyDll) {
        this._conoutPipeName = _conoutPipeName;
        this._useConptyDll = _useConptyDll;
        this._isDisposed = false;
    }
    Object.defineProperty(ConoutConnection.prototype, "onReady", {
        get: function () {
            return function (listener) {
                listener();
                return { dispose: function () { } };
            };
        },
        enumerable: false,
        configurable: true
    });
    ConoutConnection.prototype.dispose = function () {
        this._isDisposed = true;
    };
    ConoutConnection.prototype.connectSocket = function (socket) {
        socket.connect(this._conoutPipeName);
    };
    return ConoutConnection;
}());
exports.ConoutConnection = ConoutConnection;
`;

const KILL_BEFORE = `                this._inSocket.readable = false;
                this._outSocket.readable = false;
                this._getConsoleProcessList().then(function (consoleProcessList) {
                    consoleProcessList.forEach(function (pid) {
                        try {
                            process.kill(pid);
                        }
                        catch (e) {
                            // Ignore if process cannot be found (kill ESRCH error)
                        }
                    });
                });
                this._ptyNative.kill(this._pty, this._useConptyDll);
                this._conoutSocketWorker.dispose();`;

const KILL_AFTER = `                ${MODIFIED}no forked helper (RunAsNode is off in
                // Obsidian): end the shell's process tree with taskkill, stop
                // reading, then close the console.
                this._inSocket.readable = false;
                this._outSocket.readable = false;
                try {
                    child_process_1.spawn("taskkill", ["/pid", String(this._innerPid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", function () { });
                }
                catch (e) {
                    // taskkill missing: closing the console still ends the shell
                }
                this._outSocket.destroy();
                this._ptyNative.kill(this._pty, this._useConptyDll);
                this._conoutSocketWorker.dispose();`;

const KILL_DLL_BEFORE = `                this._inSocket.destroy();
                this._ptyNative.kill(this._pty, this._useConptyDll);`;

const KILL_DLL_AFTER = `                this._inSocket.destroy();
                ${MODIFIED}no worker drains the output here, so let go
                // of it first: closing the console can then never wait on it.
                this._outSocket.destroy();
                this._ptyNative.kill(this._pty, this._useConptyDll);`;

function patch(rel, text) {
  if (rel === "lib/windowsConoutConnection.js") {
    if (!text.includes("new worker_threads_1.Worker(")) {
      throw new Error("pty-embed: windowsConoutConnection.js changed; recheck the Liefwork patch");
    }
    return CONOUT_MAIN_THREAD;
  }
  if (rel === "lib/windowsPtyAgent.js") {
    if (!text.includes(KILL_BEFORE) || !text.includes(KILL_DLL_BEFORE)) {
      throw new Error("pty-embed: windowsPtyAgent.js kill() changed; recheck the Liefwork patch");
    }
    return text.replace(KILL_BEFORE, KILL_AFTER).replace(KILL_DLL_BEFORE, KILL_DLL_AFTER);
  }
  return text;
}

function entry(rel, bytes, exec = false) {
  return {
    rel,
    b64: bytes.toString("base64"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    exec,
  };
}

export function collectPtyFiles(root = ROOT) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (pkg.version !== PTY_VERSION) {
    throw new Error(`pty-embed: node-pty is ${pkg.version}, expected ${PTY_VERSION}`);
  }
  const common = LIB.map((rel) => {
    const raw = readFileSync(join(root, rel));
    const text = rel.endsWith(".js") ? patch(rel, raw.toString("utf8")) : null;
    return entry(rel, text === null ? raw : Buffer.from(text, "utf8"));
  });
  const platforms = {};
  for (const [key, names] of Object.entries(NATIVE)) {
    platforms[key] = names.map((n) => {
      const rel = `prebuilds/${key}/${n}`;
      return entry(rel, readFileSync(join(root, rel)), n === "spawn-helper");
    });
  }
  return { version: PTY_VERSION, common, platforms };
}

/** esbuild plugin: `import { PTY_BUNDLE } from "liefwork-pty-files"`. */
export function ptyEmbedPlugin() {
  return {
    name: "liefwork-pty-files",
    setup(build) {
      build.onResolve({ filter: /^liefwork-pty-files$/ }, () => ({
        path: "liefwork-pty-files",
        namespace: "liefwork-pty",
      }));
      build.onLoad({ filter: /.*/, namespace: "liefwork-pty" }, () => ({
        contents: `export const PTY_BUNDLE = ${JSON.stringify(collectPtyFiles())};`,
        loader: "js",
      }));
    },
  };
}
