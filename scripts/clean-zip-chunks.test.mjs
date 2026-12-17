import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanZipChunks } from "./clean-zip-chunks.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "abc-map-zip-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const zip = join(dist, "zip");
  const run = (bundle = {}, { dir = zip, watchMode = false } = {}) =>
    cleanZipChunks(root).writeBundle.handler.call({ meta: { watchMode } }, { dir }, bundle);
  return { root, dist, zip, run };
}

async function files(directory, ...names) {
  await Promise.all(names.map((name) => writeFile(join(directory, name), "fixture")));
}

test("removes only stale generated ZIP chunks after a successful production write", async (t) => {
  const { dist, zip, run } = await fixture(t);
  await mkdir(zip, { recursive: true });
  const oldChunks = ["editor-HIKxMSb4.js", "abc-emergency-map-card-DzLwNThN.js"];
  const currentChunks = ["editor-Abc_123-.js", "abc-emergency-map-card-CdC1KLdo.js"];
  const keep = ["abc-emergency-map-card.js", "abc-emergency-map-card.js.map", "theme-CdC1KLdo.js", "editor-readme.js", "editor-NOT_MATCHING.js.map", "notes.txt"];
  await files(dist, "editor-HIKxMSb4.js");
  await files(zip, ...keep, ...[...oldChunks, ...currentChunks].flatMap((name) => [name, `${name}.map`]), "editor-ZYXw4321.js.map");
  await mkdir(join(zip, "editor-N7vYqGo0.js"));
  await symlink(join(dist, "editor-HIKxMSb4.js"), join(zip, "editor-Yo6cJ5Au.js"));

  const bundle = Object.fromEntries(currentChunks.map((name) => [name, { type: "chunk", map: {} }]));
  // No cleanup when a write never reaches this production-only hook.
  assert.ok((await readdir(zip)).includes(oldChunks[0]));
  await run(bundle, { watchMode: true });
  await run(bundle, { dir: dist });
  assert.ok((await readdir(zip)).includes(oldChunks[0]));
  await run(bundle);
  assert.deepEqual((await readdir(zip)).sort(), [
    ...keep, ...currentChunks.flatMap((name) => [name, `${name}.map`]),
    "editor-N7vYqGo0.js", "editor-Yo6cJ5Au.js",
  ].sort());
  assert.ok((await readdir(dist)).includes("editor-HIKxMSb4.js"));
});

for (const component of ["dist", "zip"]) {
  test(`does not prune through a symlink at ${component}`, async (t) => {
    const { root, dist, run } = await fixture(t);
    const external = join(root, "protected");
    const target = component === "dist" ? join(external, "zip") : external;
    await mkdir(target, { recursive: true });
    if (component === "zip") await mkdir(dist);
    await symlink(external, component === "dist" ? dist : join(dist, "zip"), "dir");
    await files(target, "editor-HIKxMSb4.js");
    await run({ "editor-Abc_123-.js": { type: "chunk", map: {} } });
    assert.deepEqual(await readdir(target), ["editor-HIKxMSb4.js"]);
  });
}
