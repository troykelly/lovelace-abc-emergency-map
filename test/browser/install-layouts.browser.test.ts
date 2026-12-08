/**
 * Installed-layout browser test for #137.
 *
 * Serves both installed layouts under non-root URL prefixes and loads them in
 * headless Chrome:
 * - legacy: dist/abc-emergency-map-card.js (single file, editor inlined);
 * - zip: dist/zip/ (entry plus lazy editor chunk, as in the Marketplace ZIP).
 *
 * Each layout must render the card and open the editor through
 * getConfigElement(). The zip layout must not fetch the editor chunk until the
 * editor is opened.
 *
 * Chrome: set CHROME_PATH. The suite fails when the binary is missing and never skips.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIST = join(ROOT, "dist");
const ZIP_DIR = join(DIST, "zip");
/** Directory the zip route serves. The update test swaps it to a copy with new chunk names. */
let activeZipDir = ZIP_DIR;
const LEAFLET_JS = join(ROOT, "node_modules/leaflet/dist/leaflet.js");
const LEAFLET_CSS = join(ROOT, "node_modules/leaflet/dist/leaflet.css");

/** Non-root prefixes, as a Marketplace or HACS install serves them. */
const LEGACY_PREFIX = "/hacs/abc-map/legacy";
const ZIP_PREFIX = "/hacs/abc-map/zip";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const STATE_TIME = "2026-01-01T00:00:00+00:00";
const STATES = {
  "geo_location.fire_a": {
    entity_id: "geo_location.fire_a",
    state: "12",
    attributes: {
      friendly_name: "Fire A",
      latitude: -33.5,
      longitude: 150.5,
      source: "Local fixture",
      alert_level: "extreme",
    },
    last_changed: STATE_TIME,
    last_updated: STATE_TIME,
    context: { id: "fixture", parent_id: null, user_id: null },
  },
};

function page(prefix: string, scriptPath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ABC card layout ${prefix}</title>
  <link rel="stylesheet" href="/vendor/leaflet.css">
  <script src="/vendor/leaflet.js"></script>
  <script type="module" src="${prefix}/${scriptPath}"></script>
</head>
<body></body>
</html>`;
}

let server: Server;
let baseUrl: string;
let browser: Browser;
/** Chunk files the server answered for the zip layout, in request order. */
const zipRequests: string[] = [];

function send(res: ServerResponse, body: Buffer | string, type: string): void {
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function route(req: IncomingMessage, res: ServerResponse): void {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path === "/vendor/leaflet.js") return send(res, readFileSync(LEAFLET_JS), "text/javascript");
  if (path === "/vendor/leaflet.css") return send(res, readFileSync(LEAFLET_CSS), "text/css");
  if (path === `${LEGACY_PREFIX}/index.html`) {
    return send(res, page(LEGACY_PREFIX, "abc-emergency-map-card.js"), "text/html; charset=utf-8");
  }
  if (path === `${LEGACY_PREFIX}/abc-emergency-map-card.js`) {
    return send(res, readFileSync(join(DIST, "abc-emergency-map-card.js")), "text/javascript");
  }
  if (path === `${ZIP_PREFIX}/index.html`) {
    return send(res, page(ZIP_PREFIX, "abc-emergency-map-card.js"), "text/html; charset=utf-8");
  }
  if (path.startsWith(`${ZIP_PREFIX}/`)) {
    const name = path.slice(ZIP_PREFIX.length + 1);
    if (name.includes("/") || !name.endsWith(".js")) {
      res.writeHead(404);
      return res.end();
    }
    zipRequests.push(name);
    const file = join(activeZipDir, name);
    if (!existsSync(file)) {
      res.writeHead(404);
      return res.end();
    }
    return send(res, readFileSync(file), "text/javascript");
  }
  if (path.startsWith("/tiles/") || path.startsWith("/camera/")) return send(res, PNG, "image/png");
  res.writeHead(404);
  res.end();
}

/** Polls a node-side condition until it holds, or fails after the timeout. */
async function eventually(check: () => boolean, what: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function openLayout(prefix: string): Promise<Page> {
  const p = await browser.newPage();
  const response = await p.goto(`${baseUrl}${prefix}/index.html`, { waitUntil: "load" });
  expect(response?.status()).toBe(200);
  return p;
}

describe("installed layouts at a non-root URL (#137)", () => {
  beforeAll(async () => {
    const chromePath = process.env.CHROME_PATH;
    if (!chromePath || !existsSync(chromePath)) {
      throw new Error(
        `CHROME_PATH must point to a Chrome binary (got "${chromePath ?? ""}"). The layout suite does not skip.`,
      );
    }
    if (!existsSync(join(ZIP_DIR, "abc-emergency-map-card.js"))) {
      throw new Error(`Missing ${ZIP_DIR}. Run "pnpm run build" first.`);
    }
    server = createServer(route);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    browser = await launch({
      executablePath: chromePath,
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
    });
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  });

  for (const [label, prefix] of [
    ["legacy single file", LEGACY_PREFIX],
    ["marketplace zip", ZIP_PREFIX],
  ] as const) {
    it(`renders the card and opens the editor from the ${label} layout`, async () => {
      zipRequests.length = 0;
      const p = await openLayout(prefix);
      try {
        await p.evaluate(
          (states: Record<string, unknown>) => {
            const hass = {
              states,
              language: "en",
              locale: { language: "en" },
              localize: (k: string) => k,
              connection: {
                subscribeEvents: () => Promise.resolve(() => {}),
                subscribeMessage: () => Promise.resolve(() => {}),
              },
            };
            const card = document.createElement("abc-emergency-map-card") as HTMLElement & {
              setConfig: (c: unknown) => void;
              hass: unknown;
            };
            card.setConfig({
              type: "custom:abc-emergency-map-card",
              title: "Layout",
              entities: ["geo_location.fire_a"],
              tile_provider: "custom",
              tile_attribution: "Local fixture tiles",
              tile_url: "/tiles/{z}/{x}/{y}.png",
              default_zoom: 10,
            });
            document.body.appendChild(card);
            card.hass = hass;
          },
          STATES,
        );
        await p.waitForFunction(
          () => document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelectorAll(".leaflet-marker-icon").length === 1,
          { timeout: 15000 },
        );

        // Open the editor the way Home Assistant does: getConfigElement, then hass and setConfig.
        await p.evaluate((states: Record<string, unknown>) => {
          const ctor = customElements.get("abc-emergency-map-card") as unknown as {
            getConfigElement: () => HTMLElement & { hass?: unknown; setConfig?: (c: unknown) => void };
          };
          const editor = ctor.getConfigElement();
          editor.hass = { states, language: "en", locale: { language: "en" }, localize: (k: string) => k };
          editor.setConfig?.({ type: "custom:abc-emergency-map-card", title: "Layout" });
          document.body.appendChild(editor);
        }, STATES);
        await p.waitForFunction(() => !!document.querySelector("abc-emergency-map-card-editor"), { timeout: 15000 });

        if (prefix === ZIP_PREFIX) {
          await eventually(
            () => zipRequests.some((name) => name.startsWith("editor-")),
            "lazy editor chunk fetched after the editor opened",
          );
        }
      } finally {
        await p.close();
      }
    });
  }

  it("does not fetch the editor chunk until the editor is opened in the zip layout", async () => {
    zipRequests.length = 0;
    const p = await openLayout(ZIP_PREFIX);
    try {
      await p.waitForFunction(() => customElements.get("abc-emergency-map-card") !== undefined, { timeout: 15000 });
      expect(zipRequests.filter((name) => name.startsWith("editor-"))).toEqual([]);
      expect(zipRequests).toContain("abc-emergency-map-card.js");
      const chunks = readdirSync(ZIP_DIR).filter((name) => name.startsWith("editor-") && name.endsWith(".js"));
      expect(chunks.length).toBe(1);
    } finally {
      await p.close();
    }
  });

  it("loads a new version with new chunk names and opens the editor (chunk-name update)", async () => {
    const work = mkdtempSync(join(tmpdir(), "abc-zip-v2-"));
    const v2 = join(work, "zip");
    try {
      cpSync(ZIP_DIR, v2, { recursive: true });
      // Rename the lazy chunks to new hashes and rewrite every reference to them.
      const renames: Array<[string, string]> = [];
      for (const name of readdirSync(v2)) {
        const m = /^(abc-emergency-map-card|editor)-[A-Za-z0-9_-]+\.js$/.exec(name);
        if (m) renames.push([name, `${m[1]}-v2chunk.js`]);
      }
      for (const [from, to] of renames) renameSync(join(v2, from), join(v2, to));
      for (const name of readdirSync(v2)) {
        if (!name.endsWith(".js")) continue;
        let text = readFileSync(join(v2, name), "utf8");
        for (const [from, to] of renames) text = text.split(from).join(to);
        writeFileSync(join(v2, name), text);
      }
      const newNames = renames.map(([, to]) => to);
      expect(newNames.some((n) => n.startsWith("editor-"))).toBe(true);

      const oldNames = renames.map(([from]) => from);
      activeZipDir = v2;
      zipRequests.length = 0;
      const p = await openLayout(ZIP_PREFIX);
      try {
        await p.waitForFunction(() => customElements.get("abc-emergency-map-card") !== undefined, { timeout: 15000 });
        await p.evaluate(() => {
          const ctor = customElements.get("abc-emergency-map-card") as unknown as {
            getConfigElement: () => HTMLElement & { hass?: unknown; setConfig?: (c: unknown) => void };
          };
          const editor = ctor.getConfigElement();
          editor.hass = { states: {}, language: "en", locale: { language: "en" }, localize: (k: string) => k };
          editor.setConfig?.({ type: "custom:abc-emergency-map-card", title: "Layout" });
          document.body.appendChild(editor);
        });
        await p.waitForFunction(() => !!document.querySelector("abc-emergency-map-card-editor"), { timeout: 15000 });
        await eventually(
          () => zipRequests.some((name) => newNames.includes(name)),
          "new editor chunk fetched after the editor opened",
        );
        expect(zipRequests.filter((name) => oldNames.includes(name))).toEqual([]);
      } finally {
        await p.close();
      }
    } finally {
      activeZipDir = ZIP_DIR;
      rmSync(work, { recursive: true, force: true });
    }
  });
});
