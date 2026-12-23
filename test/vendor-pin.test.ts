// The desktop app's engine and renderer, vendored at a pin
// (scripts/sync-app-engine.sh). The plugin never edits vendor/ by hand:
// these checks catch a hand edit, a missing file, or a stray test file.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const VENDOR = join(ROOT, "vendor", "liefwork-desktop");
const PIN_FILE = join(VENDOR, "PIN");
const KEY_FILES = [
  "src/library/index.ts",
  "src/types.ts",
  "viewer/src/styling.ts",
  "viewer/src/mount-plant.ts",
];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

describe("vendored app engine", () => {
  test("PIN is one full sha", () => {
    expect(existsSync(PIN_FILE)).toBe(true);
    expect(readFileSync(PIN_FILE, "utf8")).toMatch(/^[0-9a-f]{40}\n?$/);
  });

  test("the key files are present", () => {
    for (const f of KEY_FILES) expect(existsSync(join(VENDOR, f))).toBe(true);
  });

  test("no test files are vendored", () => {
    expect(walk(VENDOR).filter((p) => p.endsWith(".test.ts"))).toEqual([]);
  });

  const desktop = resolve(ROOT, process.env.LIEF_DESKTOP ?? "../liefwork-desktop");
  const pin = existsSync(PIN_FILE) ? readFileSync(PIN_FILE, "utf8").trim() : "";
  const hasRepo =
    pin !== "" &&
    spawnSync("git", ["-C", desktop, "cat-file", "-e", `${pin}^{commit}`]).status === 0;

  // Skipped where the app's repo is absent (the public cut).
  test.skipIf(!hasRepo)("the key files match the app at the pin, byte for byte", () => {
    for (const f of KEY_FILES) {
      const atPin = spawnSync("git", ["-C", desktop, "show", `${pin}:${f}`], {
        maxBuffer: 64 * 1024 * 1024,
      });
      expect(atPin.status).toBe(0);
      expect(readFileSync(join(VENDOR, f)).equals(atPin.stdout)).toBe(true);
    }
  });
});
