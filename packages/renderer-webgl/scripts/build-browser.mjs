import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(__dirname, "../dist/browser-bundle.js");
mkdirSync(dirname(outFile), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(__dirname, "../src/browser-entry.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  outfile: outFile,
});

console.log(`Built browser bundle -> ${outFile}`);
