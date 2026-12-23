import esbuild from "esbuild";
import process from "process";
import { builtinModules as builtins } from "node:module";
import { ptyEmbedPlugin } from "./pty-embed.mjs";

const prod = process.argv[2] === "production";

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", ...builtins],
  format: "cjs",
  target: "es2020",
  platform: "browser",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  // The vendored thumbnail code asks Vite for its dev flag; there is none here.
  define: { "import.meta.env": "undefined" },
  outfile: "main.js",
  plugins: [ptyEmbedPlugin()],
});

if (prod) {
  await ctx.rebuild();
  process.exit(0);
} else {
  await ctx.watch();
}
