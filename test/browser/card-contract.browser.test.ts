/**
 * Hermetic real-browser contract tests for #246 (from #125).
 *
 * Loads the built bundle (dist/abc-emergency-map-card.js) in headless Chrome,
 * inside a local fixture page. Leaflet is served from node_modules, tiles and
 * camera images are served locally, and every request to another origin is
 * aborted and recorded. A test fails if any request leaves the fixture origin.
 *
 * Covers the Leaflet popup, camera and provider paths:
 * - a marker click opens its popup;
 * - an entity picture (camera image) is applied to the marker and fetched;
 * - a custom tile provider loads its tiles from the configured local URL;
 * - a list row opens the matching popup.
 *
 * Chrome: set CHROME_PATH to a Chrome or Chromium binary. It is required; the
 * suite fails when the binary is missing and never skips.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type HTTPRequest, type Page } from "puppeteer-core";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BUNDLE_PATH = join(ROOT, "dist/abc-emergency-map-card.js");
const LEAFLET_JS = join(ROOT, "node_modules/leaflet/dist/leaflet.js");
const LEAFLET_CSS = join(ROOT, "node_modules/leaflet/dist/leaflet.css");

/** 1x1 transparent PNG, served for every tile and camera image. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ABC card browser contract</title>
  <link rel="stylesheet" href="/vendor/leaflet.css">
  <script src="/vendor/leaflet.js"></script>
  <script type="module" src="/dist/abc-emergency-map-card.js"></script>
</head>
<body></body>
</html>`;

const STATE_TIME = "2026-01-01T00:00:00+00:00";

function entityState(
  id: string,
  name: string,
  lat: number,
  lng: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    entity_id: id,
    state: "12",
    attributes: {
      friendly_name: name,
      latitude: lat,
      longitude: lng,
      source: "Local fixture",
      alert_level: "extreme",
      ...extra,
    },
    last_changed: STATE_TIME,
    last_updated: STATE_TIME,
    context: { id: "fixture", parent_id: null, user_id: null },
  };
}

const STATES = {
  "geo_location.fire_a": entityState("geo_location.fire_a", "Fire A", -33.5, 150.5, {
    entity_picture: "/camera/front.png",
  }),
  "geo_location.flood_b": entityState("geo_location.flood_b", "Flood B", -33.6, 150.6),
};

let server: Server;
let baseUrl: string;
let browser: Browser;

function serveFile(res: ServerResponse, body: Buffer | string, type: string): void {
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function route(req: IncomingMessage, res: ServerResponse): void {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path === "/") return serveFile(res, FIXTURE_HTML, "text/html; charset=utf-8");
  if (path === "/vendor/leaflet.js") return serveFile(res, readFileSync(LEAFLET_JS), "text/javascript");
  if (path === "/vendor/leaflet.css" || path === "/static/images/leaflet/leaflet.css") {
    return serveFile(res, readFileSync(LEAFLET_CSS), "text/css");
  }
  if (path === "/dist/abc-emergency-map-card.js") {
    return serveFile(res, readFileSync(BUNDLE_PATH), "text/javascript");
  }
  if (path.startsWith("/tiles/") || path.startsWith("/camera/")) {
    return serveFile(res, PNG, "image/png");
  }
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

interface OpenedCard {
  page: Page;
  /** Requests to any origin other than the fixture origin. Must stay empty. */
  external: string[];
  /** Full URLs of every response the fixture origin served to the page. */
  served: string[];
}

/** Every fixture uses a local tile URL, so no test reaches a public tile CDN. */
const LOCAL_TILES = {
  tile_provider: "custom",
  tile_attribution: "Local fixture tiles",
};

async function openCard(config: Record<string, unknown>, expectedMarkers: number): Promise<OpenedCard> {
  const page = await browser.newPage();
  const external: string[] = [];
  const served: string[] = [];

  await page.setRequestInterception(true);
  page.on("request", (req: HTTPRequest) => {
    const url = new URL(req.url());
    if (url.protocol === "data:" || url.origin === baseUrl) {
      void req.continue();
      return;
    }
    external.push(req.url());
    void req.abort();
  });
  page.on("response", (res) => {
    if (res.url().startsWith(baseUrl)) served.push(res.url());
  });

  const response = await page.goto(`${baseUrl}/`, { waitUntil: "load" });
  expect(response?.status()).toBe(200);

  await page.evaluate(
    (cardConfig: Record<string, unknown>, states: Record<string, unknown>) => {
      const hass = {
        states,
        language: "en",
        locale: { language: "en" },
        connection: {
          subscribeEvents: () => Promise.resolve(() => {}),
          subscribeMessage: () => Promise.resolve(() => {}),
        },
      };
      const card = document.createElement("abc-emergency-map-card") as HTMLElement & {
        setConfig: (c: unknown) => void;
        hass: unknown;
      };
      card.setConfig(cardConfig);
      document.body.appendChild(card);
      card.hass = hass;
    },
    { ...LOCAL_TILES, tile_url: `${baseUrl}/tiles/{z}/{x}/{y}.png`, ...config },
    STATES,
  );

  await page.waitForFunction(
    (count: number) => {
      const card = document.querySelector("abc-emergency-map-card");
      return card?.shadowRoot?.querySelectorAll(".leaflet-marker-icon").length === count;
    },
    { timeout: 15000 },
    expectedMarkers,
  );

  return { page, external, served };
}

/** Text of the first open Leaflet popup inside the card's shadow root. */
async function popupText(page: Page): Promise<string> {
  await page.waitForFunction(
    () => {
      const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
      return !!root?.querySelector(".leaflet-popup-content")?.textContent?.trim();
    },
    { timeout: 10000 },
  );
  return page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
    return root?.querySelector(".leaflet-popup-content")?.textContent ?? "";
  });
}

beforeAll(async () => {
  const chromePath = process.env.CHROME_PATH;
  if (!chromePath || !existsSync(chromePath)) {
    throw new Error(
      `CHROME_PATH must point to a Chrome binary (got "${chromePath ?? ""}"). The browser contract suite does not skip.`,
    );
  }
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error(`Missing ${BUNDLE_PATH}. Run "pnpm run build" first.`);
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

describe("browser contract: Leaflet popup, camera and provider paths (#246)", () => {
  it("registers the entity suggestion hook in the built bundle (#133)", async () => {
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"] },
      1,
    );
    try {
      const result = await page.evaluate((states) => {
        const registration = (window as unknown as {
          customCards: { type: string; getEntitySuggestion: (hass: unknown, id: string) => unknown }[];
        }).customCards.find((entry) => entry.type === "abc-emergency-map-card")!;
        const hass = { states: {
          ...states,
          "sensor.incidents": { attributes: { entity_ids: [] } },
          "sensor.malformed": { attributes: { entity_ids: ["sensor.temperature"] } },
        } };
        return [
          registration.getEntitySuggestion(hass, "geo_location.fire_a"),
          registration.getEntitySuggestion(hass, "sensor.incidents"),
          registration.getEntitySuggestion(hass, "sensor.malformed"),
          registration.getEntitySuggestion(hass, "geo_location.missing"),
        ];
      }, STATES);
      expect(result).toEqual([
        { config: { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"] } },
        { config: { type: "custom:abc-emergency-map-card", geo_location_sources: ["sensor.incidents"] } },
        null,
        null,
      ]);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
  it("opens the popup for a marker when it is clicked", async () => {
    const { page, external } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: ["geo_location.fire_a"],
        default_zoom: 10,
      },
      1,
    );
    try {
      // Wait for the marker to sit inside the viewport, so a real pointer click lands on it.
      await page.waitForFunction(
        () => {
          const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
          const icon = root?.querySelector(".leaflet-marker-icon");
          if (!icon) return false;
          const r = icon.getBoundingClientRect();
          return r.width > 0 && r.x >= 0 && r.y >= 0 && r.x + r.width <= window.innerWidth && r.y + r.height <= window.innerHeight;
        },
        { timeout: 15000 },
      );
      const element = await page.$("abc-emergency-map-card");
      const icon = await element!.evaluateHandle((el) => el.shadowRoot!.querySelector(".leaflet-marker-icon")!);
      await (icon.asElement() as import("puppeteer-core").ElementHandle<Element>).click();

      const text = await popupText(page);
      expect(text).toContain("Fire A");
      expect(text).toContain("geo_location.fire_a");
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("applies the entity picture (camera image) to the marker and fetches it locally", async () => {
    const { page, external, served } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: ["geo_location.fire_a"],
        auto_fit: false,
        default_zoom: 10,
      },
      1,
    );
    try {
      const styled = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
        return Array.from(root?.querySelectorAll<HTMLElement>("*") ?? []).some((el) =>
          el.style.backgroundImage.includes("/camera/front.png"),
        );
      });
      expect(styled).toBe(true);
      await eventually(
        () => served.some((url) => url.endsWith("/camera/front.png")),
        "camera image fetched from the fixture origin",
      );
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("loads tiles from a custom provider URL and makes no external request", async () => {
    const { page, external, served } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: ["geo_location.fire_a"],
        auto_fit: false,
        default_zoom: 10,
      },
      1,
    );
    try {
      await page.waitForFunction(
        () => {
          const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
          const tiles = Array.from(root?.querySelectorAll<HTMLImageElement>("img.leaflet-tile") ?? []);
          return tiles.length > 0 && tiles.every((img) => img.complete && img.naturalWidth > 0);
        },
        { timeout: 15000 },
      );
      const tileSources = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
        return Array.from(root?.querySelectorAll<HTMLImageElement>("img.leaflet-tile") ?? []).map((img) => img.src);
      });
      expect(tileSources.length).toBeGreaterThan(0);
      for (const src of tileSources) expect(src.startsWith(`${baseUrl}/tiles/`)).toBe(true);
      expect(served.some((url) => url.includes("/tiles/"))).toBe(true);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("opens the matching popup when an incident list row is chosen", async () => {
    const { page, external } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: ["geo_location.fire_a", "geo_location.flood_b"],
        show_incident_list: true,
        auto_fit: false,
        default_zoom: 10,
      },
      2,
    );
    try {
      await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
        root?.querySelector<HTMLButtonElement>('button[data-incident-id="geo_location.flood_b"]')?.click();
      });
      const text = await popupText(page);
      expect(text).toContain("Flood B");
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
