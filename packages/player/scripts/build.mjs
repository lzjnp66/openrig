import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, "../dist");
mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: {
    index: resolve(__dirname, "../src/index.ts"),
    drivers: resolve(__dirname, "../src/drivers.ts"),
  },
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  treeShaking: true,
  sourcemap: true,
  outdir: outDir,
});

console.log(`Built @openrig/player ESM bundles -> ${outDir}`);
