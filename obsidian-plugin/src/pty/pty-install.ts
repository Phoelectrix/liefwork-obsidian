// Writes the embedded node-pty files for this computer to a per-user folder
// outside the vault, and checks every file's hash before each load: the folder
// is outside the plugin's control, so a changed file is rewritten, never run.
// Pure apart from the injected file system, so it is unit-tested.

export interface PtyFile {
  rel: string;
  b64: string;
  sha256: string;
  exec: boolean;
}

export interface PtyBundle {
  version: string;
  common: PtyFile[];
  platforms: Record<string, PtyFile[]>;
}

/** The slice of node's fs + crypto this needs (a seam for tests). */
export interface PtyFs {
  readFile(path: string): Uint8Array | null;
  writeFile(path: string, data: Uint8Array): void;
  mkdirp(path: string): void;
  chmodExec(path: string): void;
  rename(from: string, to: string): void;
  sha256(data: Uint8Array): string;
  join(...parts: string[]): string;
  fromBase64(b64: string): Uint8Array;
}

/** "darwin-x64" etc., or null where the plugin has no terminals of its own. */
export function platformKey(platform: string, arch: string): string | null {
  if ((platform === "darwin" || platform === "win32") && (arch === "x64" || arch === "arm64")) {
    return `${platform}-${arch}`;
  }
  return null;
}

/** The per-user folder the terminal files live in (shown in settings and the
 *  README so people can find and delete it). */
export function ptyHome(
  platform: string,
  env: Record<string, string | undefined>,
  home: string,
  join: (...p: string[]) => string,
): string | null {
  if (platform === "darwin") return join(home, "Library", "Application Support", "Liefwork", "terminals");
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Liefwork", "terminals");
  return null;
}

/** ConPTY needs Windows 10 build 17763 (1809); node-pty asks for 18309 before
 *  it uses it, so that is the floor. `release` is os.release(), e.g. "10.0.22631". */
export const MIN_WINDOWS_BUILD = 18309;
export function windowsBuild(release: string): number {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(release);
  return m ? parseInt(m[3], 10) : 0;
}

/** The files for one platform: node-pty's JS plus that platform's natives. */
export function filesFor(bundle: PtyBundle, key: string): PtyFile[] | null {
  const natives = bundle.platforms[key];
  return natives ? [...bundle.common, ...natives] : null;
}

/** A short id for a file set, so a changed set gets its own folder. */
export function setId(bundle: PtyBundle, files: PtyFile[], hash: (s: string) => string): string {
  const digest = hash(files.map((f) => `${f.rel}:${f.sha256}`).join("\n"));
  return `node-pty-${bundle.version}-${digest.slice(0, 12)}`;
}

export interface EnsureResult {
  dir: string;
  written: number;
}

/** Makes `dir` hold exactly these files' bytes; returns the folder to require.
 *  Each file already there is hashed; a missing or changed one is (re)written
 *  through a temporary name and hashed again. Throws if any still differs. */
export function ensurePtyFiles(fs: PtyFs, dir: string, files: PtyFile[]): EnsureResult {
  let written = 0;
  for (const f of files) {
    const path = fs.join(dir, ...f.rel.split("/"));
    const have = fs.readFile(path);
    if (have && fs.sha256(have) === f.sha256) continue;
    const bytes = fs.fromBase64(f.b64);
    if (fs.sha256(bytes) !== f.sha256) throw new Error(`Embedded terminal file is damaged: ${f.rel}`);
    const parent = fs.join(dir, ...f.rel.split("/").slice(0, -1));
    fs.mkdirp(parent);
    const tmp = `${path}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    fs.writeFile(tmp, bytes);
    if (f.exec) fs.chmodExec(tmp);
    fs.rename(tmp, path);
    written++;
    const check = fs.readFile(path);
    if (!check || fs.sha256(check) !== f.sha256) throw new Error(`Could not write terminal file: ${f.rel}`);
  }
  return { dir, written };
}
