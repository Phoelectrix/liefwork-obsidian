// One door: the plugin reaches the desktop app's engine and renderer only
// through src/app-engine.ts. A pin bump then touches vendor/ and that one file.
import { expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const PLUGIN = resolve(import.meta.dir, "..");
const BANNED = ["../../src/", "../../viewer/", "vendor/"];

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

function importSpecifiers(src: string): string[] {
  const re = /(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  const out: string[] = [];
  for (const m of src.matchAll(re)) out.push((m[1] ?? m[2])!);
  return out;
}

test("only app-engine.ts imports the app's code or the old engine", () => {
  const offenders: string[] = [];
  for (const dir of ["src", "test"]) {
    for (const f of tsFiles(join(PLUGIN, dir))) {
      const rel = relative(PLUGIN, f);
      if (rel === join("src", "app-engine.ts")) continue;
      const bad = importSpecifiers(readFileSync(f, "utf8")).filter((s) =>
        BANNED.some((b) => s.includes(b)),
      );
      if (bad.length) offenders.push(`${rel}: ${bad.join(", ")}`);
    }
  }
  expect(offenders).toEqual([]);
});

test("app-engine.ts reaches the vendored app, not the old engine", () => {
  const specs = importSpecifiers(readFileSync(join(PLUGIN, "src", "app-engine.ts"), "utf8"));
  expect(specs.length).toBeGreaterThan(0);
  for (const s of specs) expect(s.startsWith("../../vendor/liefwork-desktop/")).toBe(true);
});
