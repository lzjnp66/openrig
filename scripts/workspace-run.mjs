import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const mode = process.argv[2];

if (mode !== "typecheck" && mode !== "build") {
  console.error("Usage: node ./scripts/workspace-run.mjs <typecheck|build>");
  process.exit(1);
}

const tscBin = resolve(rootDir, "node_modules/typescript/bin/tsc");
const packages = [
  "spec",
  "core",
  "modifiers",
  "importers",
  "renderer-webgl",
  "player",
  "editor",
  "cli",
  "mcp",
];

function runNode(args, cwd) {
  const res = spawnSync(process.execPath, args, {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

for (const pkg of packages) {
  const pkgDir = resolve(rootDir, "packages", pkg);
  console.log(`\n==> [${mode}] @openrig/${pkg}`);
  if (mode === "typecheck") {
    runNode([tscBin, "-p", "tsconfig.json", "--noEmit"], pkgDir);
  } else if (pkg === "player") {
    runNode([tscBin, "-p", "tsconfig.json", "--emitDeclarationOnly"], pkgDir);
    runNode([resolve(pkgDir, "scripts/build.mjs")], pkgDir);
  } else if (pkg === "editor") {
    const viteBin = resolve(pkgDir, "node_modules/vite/bin/vite.js");
    runNode([viteBin, "build"], pkgDir);
  } else {
    runNode([tscBin, "-p", "tsconfig.json"], pkgDir);
    if (pkg === "renderer-webgl") {
      runNode([resolve(pkgDir, "scripts/build-browser.mjs")], pkgDir);
    }
  }
}

console.log(`\nAll ${packages.length} packages finished ${mode} successfully.`);
