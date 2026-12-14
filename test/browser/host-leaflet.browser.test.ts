/**
 * Host Leaflet global browser test for #314.
 *
 * The bundled Leaflet assigns window.L while it is evaluated. A page that
 * already holds a window.L, compatible or not, must keep exactly that value and
 * its icon defaults. The card draws with its own bundled copy, and a page
 * without a host Leaflet must still start with no public network.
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
const HOST_SCRIPTS = {
  // A real host Leaflet with its own icon defaults and a counter on the map factory.
  real: `<script src="/vendor/leaflet.js"></script><script>
    L.Icon.Default.imagePath = "/sentinel/images/";
    L.Icon.Default.mergeOptions({ iconUrl: "sentinel.png" });
    const map = L.map;
    window.__maps = 0;
    L.map = (...args) => { window.__maps++; return map(...args); };
    window.__host = L;
  </script>`,
  // Claims the bundled version, but has no map, Icon or any other factory.
  stub: `<script>window.__host = window.L = { version: "1.9.4" };</script>`,
  incompatible: `<script>window.__host = window.L = { version: "0.7.7" };</script>`,
  "not Leaflet": `<script>window.__host = window.L = "en-AU";</script>`,
  // A window.L that no script can write. A write attempt throws.
  nonwritable: `<script>
    window.__host = { version: "1.9.4" };
    Object.defineProperty(window, "L", { value: window.__host, writable: false, enumerable: true, configurable: false });
  </script>`,
  // An accessor that counts every read and write.
  accessor: `<script>
    window.__host = { version: "1.9.4" };
    window.__gets = 0;
    window.__sets = 0;
    Object.defineProperty(window, "L", {
      get() { window.__gets++; return window.__host; },
      set() { window.__sets++; },
      enumerable: true,
      configurable: false,
    });
  </script>`,
  none: "",
} as const;

type Host = keyof typeof HOST_SCRIPTS;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function page(layout: string, host: Host): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ABC card host Leaflet</title>
  ${HOST_SCRIPTS[host]}
  <script>window.__descriptor = Object.getOwnPropertyDescriptor(window, "L");</script>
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

type Opened = { p: Page; external: string[]; errors: string[] };

/** Opens a layout with every off-host request aborted, and records them and page errors. */
async function open(layout: string, host: Host): Promise<Opened> {
  const p = await browser.newPage();
  const external: string[] = [];
  const errors: string[] = [];
  p.on("pageerror", (error) => errors.push(String(error)));
  p.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("ABC Emergency Map")) errors.push(message.text());
  });
  await p.setRequestInterception(true);
  p.on("request", (request) => {
    if (request.url().startsWith(baseUrl)) return void request.continue();
    external.push(request.url());
    return void request.abort();
  });
  const response = await p.goto(`${baseUrl}/${layout}/index.html?host=${encodeURIComponent(host)}`, { waitUntil: "load" });
  expect(response?.status()).toBe(200);
  await p.waitForFunction(() => customElements.get("abc-emergency-map-card") !== undefined, { timeout: 15000 });
  return { p, external, errors };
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
    for (const host of ["real", "stub", "incompatible", "not Leaflet", "nonwritable", "accessor"] as const) {
      it(`keeps the exact host window.L (${host}) and draws two cards (${label})`, async () => {
        const { p, external, errors } = await open(layout, host);
        try {
          // Compares property descriptors, so an accessor is never read here.
          const same = () => p.evaluate(() => {
            const before = (window as unknown as { __descriptor: PropertyDescriptor }).__descriptor;
            const after = Object.getOwnPropertyDescriptor(window, "L");
            const keys = ["value", "get", "set", "writable", "enumerable", "configurable"] as const;
            return !!before && !!after && keys.every((key) => before[key] === after[key]);
          });
          expect(await same()).toBe(true);
          await renderTwoCards(p);
          expect(await same()).toBe(true);
          expect(external).toEqual([]);
          expect(errors).toEqual([]);
          if (host === "accessor") {
            expect(
              await p.evaluate(() => {
                const w = window as unknown as { __gets: number; __sets: number };
                return { gets: w.__gets, sets: w.__sets };
              }),
            ).toEqual({ gets: 0, sets: 0 });
          }
          if (host !== "real") return;
          expect(
            await p.evaluate(() => {
              const w = window as unknown as {
                __maps: number;
                L: { Icon: { Default: { imagePath?: string; prototype: { options: { iconUrl?: string } } } } };
              };
              const icon = w.L.Icon.Default;
              return { maps: w.__maps, imagePath: icon.imagePath, iconUrl: icon.prototype.options.iconUrl };
            }),
          ).toEqual({ maps: 0, imagePath: "/sentinel/images/", iconUrl: "sentinel.png" });
        } finally {
          await p.close();
        }
      });
    }

    it(`draws after a later script replaces window.L, and leaves that value (${label})`, async () => {
      const { p, errors } = await open(layout, "none");
      try {
        await p.evaluate(() => {
          (window as unknown as { L: unknown }).L = { version: "1.9.4" };
        });
        await renderTwoCards(p);
        expect(await p.evaluate(() => Object.keys((window as unknown as { L: object }).L))).toEqual(["version"]);
        expect(errors).toEqual([]);
      } finally {
        await p.close();
      }
    });

    it(`cold starts two cards from the bundled copy with no public network (${label})`, async () => {
      const { p, external, errors } = await open(layout, "none");
      try {
        await renderTwoCards(p);
        expect(await p.evaluate(() => (window as unknown as { L?: { version?: string } }).L?.version)).toBe("1.9.4");
        // The exposed copy stays extensible for plugins and keeps noConflict().
        expect(
          await p.evaluate(() => {
            const w = window as unknown as { L: Record<string, unknown> & { noConflict: () => unknown } };
            const leaflet = w.L;
            leaflet.plugin = true;
            return leaflet.noConflict() === leaflet && leaflet.plugin === true && (w.L as unknown) === undefined;
          }),
        ).toBe(true);
        expect(external).toEqual([]);
        expect(errors).toEqual([]);
      } finally {
        await p.close();
      }
    });
  }
});
