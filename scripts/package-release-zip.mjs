#!/usr/bin/env node
/**
 * Build the Marketplace release ZIP.
 *
 * The ZIP holds the single-file card, its source map, README.md and LICENSE
 * at the archive root. Missing inputs fail the script; nothing is skipped.
 *
 * --js-dir <dir> also packages every other .js and .js.map file in that
 * directory (lazy chunks), relative to --root. Default: dist.
 *
 * Usage: node scripts/package-release-zip.mjs [--root <dir>] [--out <zip>] [--js-dir <dir>]
 */

import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(scriptDir, "..");

function parseArgs(argv) {
  const args = { root: defaultRoot, out: null, jsDir: "dist" };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) {
      throw new Error(`missing value for ${flag}`);
    }
    if (flag === "--root") args.root = resolve(value);
    else if (flag === "--out") args.out = resolve(value);
    else if (flag === "--js-dir") args.jsDir = value;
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
  const { root, out, jsDir } = parseArgs(process.argv.slice(2));

  const required = REQUIRED_FILES.map((rel) => (rel.startsWith("dist/") ? `${jsDir}/${rel.slice(5)}` : rel));
  const missing = required.filter((rel) => !existsSync(join(root, rel)));
  if (missing.length > 0) {
    throw new Error(`missing release input(s): ${missing.join(", ")}`);
  }

  // Lazy chunks: every other .js and .js.map file in the JS directory.
  const chunks = readdirSync(join(root, jsDir))
    .filter((name) => /\.js(\.map)?$/.test(name))
    .map((name) => `${jsDir}/${name}`)
    .filter((rel) => !required.includes(rel));
  const inputs = [...new Set([...required, ...chunks])];

  // Normalize copies only. Previously timestamps and local permissions changed
  // the digest, and a failed zip command destroyed the previous archive.
  const base = realpathSync(root);
  const files = inputs.sort().map((rel) => {
    const source = resolve(base, rel);
    if (!source.startsWith(base + sep) || realpathSync(source) !== source || !lstatSync(source).isFile()) {
      throw new Error(`expected a regular release input inside the project: ${rel}`);
    }
    return source;
  });
  if (new Set(files.map((file) => basename(file))).size !== files.length) {
    throw new Error("duplicate release filenames");
  }
  mkdirSync(dirname(out), { recursive: true });
  const target = join(realpathSync(dirname(out)), basename(out));
  if (files.includes(target)) throw new Error("output would overwrite a release input");
  const stage = mkdtempSync(join(dirname(target), ".release-"));
  try {
    const copies = files.map((file) => {
      const copy = join(stage, basename(file));
      copyFileSync(file, copy);
      chmodSync(copy, 0o644);
      const epoch = new Date("2000-01-01T00:00:00Z");
      utimesSync(copy, epoch, epoch);
      return copy;
    });
    const archive = join(stage, "release.zip");
    execFileSync("zip", ["-X", "-j", "-q", archive, ...copies], {
      stdio: "inherit",
      env: { ...process.env, TZ: "UTC", ZIPOPT: "" },
    });
    renameSync(archive, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log(`wrote ${out}`);
}

try {
  main();
} catch (error) {
  console.error(`package-release-zip: ${error.message}`);
  process.exit(1);
}
