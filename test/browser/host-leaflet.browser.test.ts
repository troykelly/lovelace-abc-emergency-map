/**
 * Host Leaflet global browser test for #314.
 *
 * The bundled Leaflet assigns window.L while it is evaluated. A page that
 * already holds a compatible Leaflet must keep exactly that object, and a page
 * without one must still start from the bundled copy with no public network.
 * Both installed layouts run: the legacy single file and the Marketplace ZIP.
 *
 * Chrome: set CHROME_PATH. The suite fails when the binary is missing and never skips.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIST = join(ROOT, "dist");
const LEAFLET_JS = join(ROOT, "node_modules/leaflet/dist/leaflet.js");

const LAYOUTS = [
  ["legacy single file", "legacy", DIST],
  ["marketplace zip", "zip", join(DIST, "zip")],
] as const;

/** What the page holds in window.L before the card module is imported. */
type Host = "compatible" | "older" | "none";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const HOST_SCRIPTS: Record<Host, string> = {
  compatible: `<script src="/vendor/leaflet.js"></script><script>window.__host = window.L;</script>`,
  older: `<script>window.__host = window.L = { version: "0.7.7" };</script>`,
  none: "",
};

function page(layout: string, host: Host): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ABC card host Leaflet</title>
  ${HOST_SCRIPTS[host]}
  <script type="module" src="/${layout}/abc-emergency-map-card.js"></script>
</head>
<body></body>
</html>`;
}

let server: Server;
let baseUrl: string;
let browser: Browser;

function send(res: ServerResponse, body: Buffer | string, type: string): void {
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function route(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://fixture");
  const path = url.pathname;
  if (path === "/vendor/leaflet.js") return send(res, readFileSync(LEAFLET_JS), "text/javascript");
  if (path.startsWith("/tiles/")) return send(res, PNG, "image/png");
  for (const [, layout, dir] of LAYOUTS) {
    if (path === `/${layout}/index.html`) {
      return send(res, page(layout, url.searchParams.get("host") as Host), "text/html; charset=utf-8");
    }
    if (path.startsWith(`/${layout}/`)) {
      const name = path.slice(layout.length + 2);
      const file = join(dir, name);
      if (!name.includes("/") && name.endsWith(".js") && existsSync(file)) {
        return send(res, readFileSync(file), "text/javascript");
      }
    }
  }
  // Includes /static/images/leaflet/: no Home Assistant assets on this host.
  res.writeHead(404);
  res.end();
}

/** Opens a layout with every off-host request aborted, and records them. */
async function open(layout: string, host: Host): Promise<{ p: Page; external: string[] }> {
  const p = await browser.newPage();
  const external: string[] = [];
  await p.setRequestInterception(true);
  p.on("request", (request) => {
    if (request.url().startsWith(baseUrl)) return void request.continue();
    external.push(request.url());
    return void request.abort();
  });
  const response = await p.goto(`${baseUrl}/${layout}/index.html?host=${host}`, { waitUntil: "load" });
  expect(response?.status()).toBe(200);
  await p.waitForFunction(() => customElements.get("abc-emergency-map-card") !== undefined, { timeout: 15000 });
  return { p, external };
}

/** Adds two cards and waits for a drawn marker in each. */
async function renderTwoCards(p: Page): Promise<void> {
  await p.evaluate(() => {
    const time = "2026-01-01T00:00:00+00:00";
    const hass = {
      states: {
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
          last_changed: time,
          last_updated: time,
          context: { id: "fixture", parent_id: null, user_id: null },
        },
      },
      language: "en",
      locale: { language: "en" },
      localize: (k: string) => k,
      connection: {
        subscribeEvents: () => Promise.resolve(() => {}),
        subscribeMessage: () => Promise.resolve(() => {}),
      },
    };
    for (let i = 0; i < 2; i++) {
      const card = document.createElement("abc-emergency-map-card") as HTMLElement & {
        setConfig: (c: unknown) => void;
        hass: unknown;
      };
      card.setConfig({
        type: "custom:abc-emergency-map-card",
        title: `Host ${i}`,
        entities: ["geo_location.fire_a"],
        tile_provider: "custom",
        tile_attribution: "Local fixture tiles",
        tile_url: "/tiles/{z}/{x}/{y}.png",
        default_zoom: 10,
      });
      document.body.appendChild(card);
      card.hass = hass;
    }
  });
  await p.waitForFunction(
    () => {
      const cards = Array.from(document.querySelectorAll("abc-emergency-map-card"));
      return cards.length === 2 && cards.every((c) => c.shadowRoot?.querySelectorAll(".leaflet-marker-icon").length === 1);
    },
    { timeout: 15000 },
  );
}

describe("host Leaflet global (#314)", () => {
  beforeAll(async () => {
    const chromePath = process.env.CHROME_PATH;
    if (!chromePath || !existsSync(chromePath)) {
      throw new Error(`CHROME_PATH must point to a Chrome binary (got "${chromePath ?? ""}"). This suite does not skip.`);
    }
    if (!existsSync(join(DIST, "zip", "abc-emergency-map-card.js"))) {
      throw new Error(`Missing ${join(DIST, "zip")}. Run "pnpm run build" first.`);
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

  for (const [label, layout] of LAYOUTS) {
    it(`keeps the exact compatible host global and draws with it (${label})`, async () => {
      const { p } = await open(layout, "compatible");
      try {
        const same = () => p.evaluate(() => {
          const w = window as unknown as { L: unknown; __host: unknown };
          return w.L === w.__host;
        });
        expect(await same()).toBe(true);

        // Both maps must come from the host object.
        await p.evaluate(() => {
          const w = window as unknown as { __maps: number; __host: { map: (...a: unknown[]) => unknown } };
          const map = w.__host.map;
          w.__maps = 0;
          w.__host.map = (...args: unknown[]) => {
            w.__maps++;
            return map(...args);
          };
        });
        await renderTwoCards(p);
        expect(await p.evaluate(() => (window as unknown as { __maps: number }).__maps)).toBe(2);
        expect(await same()).toBe(true);
      } finally {
        await p.close();
      }
    });

    it(`cold starts two cards from the bundled copy with no public network (${label})`, async () => {
      const { p, external } = await open(layout, "none");
      try {
        await renderTwoCards(p);
        expect(await p.evaluate(() => (window as unknown as { L?: { version?: string } }).L?.version)).toBe("1.9.4");
        expect(external).toEqual([]);
      } finally {
        await p.close();
      }
    });

    it(`still draws from the bundled copy over an older host Leaflet (${label})`, async () => {
      const { p } = await open(layout, "older");
      try {
        await renderTwoCards(p);
        expect(await p.evaluate(() => (window as unknown as { L: { version: string } }).L.version)).toBe("1.9.4");
      } finally {
        await p.close();
      }
    });
  }
});
