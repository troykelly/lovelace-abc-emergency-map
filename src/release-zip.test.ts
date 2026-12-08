/**
 * Release packaging tests: the Marketplace ZIP contents and the release workflow wiring.
 */

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(__dirname, "..");
const script = join(repoRoot, "scripts", "package-release-zip.mjs");
const workflow = join(repoRoot, ".github", "workflows", "release.yml");

function makeFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "release-zip-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "abc-emergency-map-card.js"), "/* card */");
  writeFileSync(join(root, "dist", "abc-emergency-map-card.js.map"), "{}");
  writeFileSync(join(root, "README.md"), "# readme");
  writeFileSync(join(root, "LICENSE"), "MIT");
  return root;
}

describe("release ZIP packaging", () => {
  it("packages exactly the card JS, its map, README and LICENSE at the ZIP root", () => {
    const fixture = makeFixture();
    const out = join(fixture, "abc-emergency-map-card.zip");

    execFileSync("node", [script, "--root", fixture, "--out", out], { stdio: "pipe" });

    expect(existsSync(out)).toBe(true);
    const listing = execFileSync("unzip", ["-Z1", out], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .sort();
    expect(listing).toEqual([
      "LICENSE",
      "README.md",
      "abc-emergency-map-card.js",
      "abc-emergency-map-card.js.map",
    ]);
  });

  it("packages the lazy editor chunk next to the card entry (#137)", () => {
    const fixture = makeFixture();
    mkdirSync(join(fixture, "dist", "zip"), { recursive: true });
    writeFileSync(join(fixture, "dist", "zip", "abc-emergency-map-card.js"), "import './editor-abc.js';");
    writeFileSync(join(fixture, "dist", "zip", "abc-emergency-map-card.js.map"), "{}");
    writeFileSync(join(fixture, "dist", "zip", "editor-abc.js"), "/* editor */");
    const out = join(fixture, "lazy.zip");

    execFileSync("node", [script, "--root", fixture, "--js-dir", "dist/zip", "--out", out], { stdio: "pipe" });

    const listing = execFileSync("unzip", ["-Z1", out], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .sort();
    expect(listing).toEqual([
      "LICENSE",
      "README.md",
      "abc-emergency-map-card.js",
      "abc-emergency-map-card.js.map",
      "editor-abc.js",
    ]);
  });

  it("fails when a required file is missing", () => {
    const fixture = makeFixture();
    execFileSync("rm", [join(fixture, "LICENSE")]);
    expect(() =>
      execFileSync("node", [script, "--root", fixture, "--out", join(fixture, "x.zip")], {
        stdio: "pipe",
      }),
    ).toThrow();
  });
});

describe("release workflow", () => {
  const text = readFileSync(workflow, "utf8");

  it("builds the ZIP with the packaging script before creating the release", () => {
    expect(text).toContain("node scripts/package-release-zip.mjs");
    const packagingStep = text.indexOf("node scripts/package-release-zip.mjs");
    const releaseAction = text.indexOf("uses: softprops/action-gh-release@");
    expect(packagingStep).toBeGreaterThanOrEqual(0);
    expect(releaseAction).toBeGreaterThanOrEqual(0);
    expect(packagingStep).toBeLessThan(releaseAction);
  });

  it("packages the ZIP from the lazy build output (dist/zip) (#137)", () => {
    expect(text).toContain("node scripts/package-release-zip.mjs --js-dir dist/zip");
  });

  it("publishes the ZIP and keeps the legacy single-file assets", () => {
    const filesBlock = text.slice(text.indexOf("files: |"));
    expect(filesBlock).toContain("dist/abc-emergency-map-card.zip");
    expect(filesBlock).toContain("dist/abc-emergency-map-card.js\n");
    expect(filesBlock).toContain("dist/abc-emergency-map-card.js.map");
  });

  it("does not use continue-on-error", () => {
    expect(text).not.toContain("continue-on-error");
  });
});
