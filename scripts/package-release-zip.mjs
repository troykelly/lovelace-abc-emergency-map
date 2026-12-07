#!/usr/bin/env node
/**
 * Build the Marketplace release ZIP.
 *
 * The ZIP holds the single-file card, its source map, README.md and LICENSE
 * at the archive root. Missing inputs fail the script; nothing is skipped.
 *
 * Usage: node scripts/package-release-zip.mjs [--root <dir>] [--out <zip>]
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(scriptDir, "..");

function parseArgs(argv) {
  const args = { root: defaultRoot, out: null };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) {
      throw new Error(`missing value for ${flag}`);
    }
    if (flag === "--root") args.root = resolve(value);
    else if (flag === "--out") args.out = resolve(value);
    else throw new Error(`unknown flag ${flag}`);
  }
  args.out ??= join(args.root, "dist", "abc-emergency-map-card.zip");
  return args;
}

// Paths are relative to the root. They are stored flat in the ZIP.
const REQUIRED_FILES = [
  "dist/abc-emergency-map-card.js",
  "dist/abc-emergency-map-card.js.map",
  "README.md",
  "LICENSE",
];

function main() {
  const { root, out } = parseArgs(process.argv.slice(2));

  const missing = REQUIRED_FILES.filter((rel) => !existsSync(join(root, rel)));
  if (missing.length > 0) {
    throw new Error(`missing release input(s): ${missing.join(", ")}`);
  }

  mkdirSync(dirname(out), { recursive: true });
  rmSync(out, { force: true });

  // -j stores each file at the archive root, without its dist/ directory.
  execFileSync("zip", ["-j", "-q", out, ...REQUIRED_FILES.map((rel) => join(root, rel))], {
    stdio: "inherit",
  });
  console.log(`wrote ${out}`);
}

try {
  main();
} catch (error) {
  console.error(`package-release-zip: ${error.message}`);
  process.exit(1);
}
