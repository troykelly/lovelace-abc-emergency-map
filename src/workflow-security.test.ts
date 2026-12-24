/**
 * Workflow supply-chain tests: pinned actions and explicit token permissions (#335).
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const workflowDir = resolve(__dirname, "..", ".github", "workflows");
const workflows = readdirSync(workflowDir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(workflowDir, name), "utf8") }));

const USES_KEY = /(?:^|[\s{,])["']?uses["']?\s*:/;
const LOCAL_ACTION = /^\s*(?:-\s+)?uses:\s+\.\/\S+\s*(?:#.*)?$/;
// The version comment is the upstream tag. Some projects (hacs/action) tag without a "v".
const PINNED_ACTION = /^\s*(?:-\s+)?uses:\s+[\w.-]+(?:\/[\w.-]+)+@[0-9a-f]{40} # v?\d+\.\d+\.\d+$/;

/** Lines with a `uses:` that is neither local nor pinned. Unrecognised forms are rejected. */
function unpinnedUses(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line) && USES_KEY.test(line))
    .filter((line) => !LOCAL_ACTION.test(line) && !PINNED_ACTION.test(line))
    .map((line) => line.trim());
}

/** True when the workflow has a top-level `permissions` key with a value. */
function hasTopLevelPermissions(text: string): boolean {
  return /^permissions:(?:[ \t]+[^\s#].*|[ \t]*(?:#.*)?\r?\n(?:[ \t]*(?:#.*)?\r?\n)*[ \t]+[\w-]+:.*)$/m.test(text);
}

describe("workflow policy checks (#335)", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";

  it.each([
    "- uses: actions/checkout@v7",
    "- uses: hacs/action@main",
    "- uses: actions/checkout@0123456 # v7.0.1",
    `- uses: actions/checkout@${sha}`,
    `- uses: actions/checkout@${sha} # v7`,
    "- uses: docker://alpine:latest",
    '- "uses": actions/checkout@v7',
    "- { uses: actions/checkout@v7 }",
  ])("rejects %s", (line) => {
    expect(unpinnedUses(`    steps:\n      ${line}\n`)).toEqual([line]);
  });

  it.each([
    `- uses: actions/checkout@${sha} # v7.0.1`,
    `uses: owner/repo/path@${sha} # 22.5.0`,
    "- uses: ./.github/actions/setup",
    "# uses: actions/checkout@v7",
  ])("accepts %s", (line) => {
    expect(unpinnedUses(`      ${line}\n`)).toEqual([]);
  });

  it("requires permissions at the top level, with a value", () => {
    expect(hasTopLevelPermissions("on: push\npermissions: {}\njobs:\n")).toBe(true);
    expect(hasTopLevelPermissions("on: push\npermissions:\n  contents: read\njobs:\n")).toBe(true);
    expect(hasTopLevelPermissions("on: push\njobs:\n  a:\n    permissions:\n      contents: read\n")).toBe(false);
    expect(hasTopLevelPermissions("on: push\npermissions:\njobs:\n  a:\n")).toBe(false);
    expect(hasTopLevelPermissions("on: push\n# permissions: {}\njobs:\n")).toBe(false);
  });
});

describe("repository workflows (#335)", () => {
  it("finds the workflow files", () => {
    expect(workflows.length).toBeGreaterThan(0);
  });

  it.each(workflows)("$name pins every action to a commit with a version comment", ({ text }) => {
    expect(unpinnedUses(text)).toEqual([]);
  });

  it.each(workflows)("$name declares top-level permissions without write access", ({ text }) => {
    expect(hasTopLevelPermissions(text)).toBe(true);
    const block = /^permissions:.*(?:\r?\n[ \t]+.*)*/m.exec(text)?.[0];
    expect(block).not.toContain("write");
  });

  it.each(workflows)("$name does not persist checkout credentials", ({ text }) => {
    const checkouts = text.match(/uses: actions\/checkout@/g) ?? [];
    const hardened = text.match(/uses: actions\/checkout@.*\r?\n\s+with:\r?\n\s+persist-credentials: false$/gm) ?? [];
    expect(hardened).toHaveLength(checkouts.length);
  });
});
