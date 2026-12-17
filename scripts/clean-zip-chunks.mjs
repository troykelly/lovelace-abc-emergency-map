import { lstat, readdir, realpath, unlink } from "node:fs/promises";
import { resolve } from "node:path";

// Rollup's [hash] defaults to eight base64url characters. The stable entry,
// other chunks, and hand-maintained files are not owned by this cleanup.
const GENERATED_CHUNK = /^(?:editor|abc-emergency-map-card)-[A-Za-z0-9_-]{8}\.js(?:\.map)?$/;

async function isDirectDirectory(path) {
  const stat = await lstat(path);
  return stat.isDirectory() && (await realpath(path)) === path;
}

export function cleanZipChunks(projectRoot) {
  const dist = resolve(projectRoot, "dist");
  const zip = resolve(dist, "zip");
  return {
    name: "clean-stale-zip-chunks",
    writeBundle: {
      order: "post",
      sequential: true,
      async handler({ dir }, bundle) {
        if (this.meta.watchMode || !dir || resolve(dir) !== zip) return;
        if (!(await isDirectDirectory(dist)) || !(await isDirectDirectory(zip))) return;

        const current = new Set();
        for (const [name, output] of Object.entries(bundle)) {
          current.add(name);
          if (output.type === "chunk" && output.map) current.add(output.sourcemapFileName ?? `${name}.map`);
        }
        for (const entry of await readdir(zip, { withFileTypes: true })) {
          if (!entry.isFile() || !GENERATED_CHUNK.test(entry.name) || current.has(entry.name)) continue;
          const stale = resolve(zip, entry.name);
          // Check the directory and entry again before deleting. Do not follow
          // symlinks or remove directories, even if their names match.
          if (!(await isDirectDirectory(dist)) || !(await isDirectDirectory(zip))) return;
          try {
            if ((await lstat(stale)).isFile()) await unlink(stale);
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
      },
    },
  };
}
