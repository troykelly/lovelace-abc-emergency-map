/**
 * Cold-start offline fixture for #126.
 *
 * The page has no Leaflet script or stylesheet of its own, no ha-map element
 * and no Home Assistant Leaflet asset (/static/images/leaflet/ returns 404).
 * Every request to another origin is aborted. The card must start from its
 * own bundle and render markers and local tiles without any public network.
 *
 * Chrome: CHROME_PATH must point to a Chrome binary. The suite never skips.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import {
  launch,
  type Browser,
  type HTTPRequest,
  type Page,
} from "puppeteer-core";

/** Check applied layout, not just the presence of a stylesheet element. */
async function expectOfflineLayout(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (expected: number) => {
      const cards = Array.from(
        document.querySelectorAll("abc-emergency-map-card"),
      );
      return (
        cards.length === expected &&
        cards.every((card) => {
          const root = card.shadowRoot;
          const tiles = Array.from(
            root?.querySelectorAll<HTMLImageElement>("img.leaflet-tile") ?? [],
          );
          return (
            root?.querySelectorAll(".leaflet-marker-icon").length === 2 &&
            tiles.length > 0 &&
            tiles.every((tile) => tile.complete && tile.naturalWidth > 0)
          );
        })
      );
    },
    { timeout: 20000 },
    count,
  );
  const layouts = await page.evaluate(() =>
    Array.from(document.querySelectorAll("abc-emergency-map-card")).map(
      (card) => {
        const root = card.shadowRoot!;
        const container = root.querySelector(".leaflet-container")!;
        const pane = root.querySelector(".leaflet-pane")!;
        const tile = root.querySelector("img.leaflet-tile")!;
        return {
          styles: root.querySelectorAll("style[data-leaflet-css]").length,
          overflow: getComputedStyle(container).overflow,
          panePosition: getComputedStyle(pane).position,
          tilePosition: getComputedStyle(tile).position,
        };
      },
    ),
  );
  expect(layouts).toHaveLength(count);
  for (const layout of layouts) {
    expect(layout).toEqual({
      styles: 1,
      overflow: "hidden",
      panePosition: "absolute",
      tilePosition: "absolute",
    });
  }
}

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BUNDLE_PATH = join(ROOT, "dist/abc-emergency-map-card.js");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>ABC cold start offline</title></head>
<body></body>
</html>`;

const STATE_TIME = "2026-01-01T00:00:00+00:00";

function entityState(
  id: string,
  name: string,
  lat: number,
  lng: number,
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
    },
    last_changed: STATE_TIME,
    last_updated: STATE_TIME,
    context: { id: "fixture", parent_id: null, user_id: null },
  };
}

const STATES = {
  "geo_location.fire_a": entityState(
    "geo_location.fire_a",
    "Fire A",
    -33.5,
    150.5,
  ),
  "geo_location.flood_b": entityState(
    "geo_location.flood_b",
    "Flood B",
    -33.6,
    150.6,
  ),
};

let server: Server;
let baseUrl: string;
let browser: Browser;

function serveFile(
  res: ServerResponse,
  body: Buffer | string,
  type: string,
): void {
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function route(req: IncomingMessage, res: ServerResponse): void {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path === "/")
    return serveFile(res, FIXTURE_HTML, "text/html; charset=utf-8");
  if (path === "/dist/abc-emergency-map-card.js") {
    return serveFile(res, readFileSync(BUNDLE_PATH), "text/javascript");
  }
  if (path.startsWith("/tiles/")) return serveFile(res, PNG, "image/png");
  // Home Assistant's own Leaflet assets are absent in this fixture.
  res.writeHead(404);
  res.end();
}

async function openColdCard(): Promise<{ page: Page; external: string[] }> {
  const page = await browser.newPage();
  const external: string[] = [];
  await page.setCacheEnabled(false);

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

  const response = await page.goto(`${baseUrl}/`, { waitUntil: "load" });
  expect(response?.status()).toBe(200);

  expect(
    await page.evaluate(() => ({
      leaflet: typeof (window as Window & { L?: unknown }).L,
      haMap: Boolean(customElements.get("ha-map")),
    })),
  ).toEqual({ leaflet: "undefined", haMap: false });

  // Load the card bundle as a module, as Home Assistant does.
  await page.addScriptTag({
    url: `${baseUrl}/dist/abc-emergency-map-card.js`,
    type: "module",
  });

  await page.evaluate((states: Record<string, unknown>) => {
    const hass = {
      states,
      language: "en",
      locale: { language: "en" },
      connection: {
        subscribeEvents: () => Promise.resolve(() => {}),
        subscribeMessage: () => Promise.resolve(() => {}),
      },
    };
    const card = document.createElement(
      "abc-emergency-map-card",
    ) as HTMLElement & {
      setConfig: (c: unknown) => void;
      hass: unknown;
    };
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      title: "Cold start",
      entities: ["geo_location.fire_a", "geo_location.flood_b"],
      tile_provider: "custom",
      tile_url: `${window.location.origin}/tiles/{z}/{x}/{y}.png`,
      tile_attribution: "Local fixture tiles",
      auto_fit: false,
      default_zoom: 10,
    });
    document.body.appendChild(card);
    card.hass = hass;
  }, STATES);

  return { page, external };
}

beforeAll(async () => {
  const chromePath = process.env.CHROME_PATH;
  if (!chromePath || !existsSync(chromePath)) {
    throw new Error(
      `CHROME_PATH must point to a Chrome binary (got "${chromePath ?? ""}"). The browser suite does not skip.`,
    );
  }
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error(`Missing ${BUNDLE_PATH}. Run "pnpm run build" first.`);
  }

  server = createServer(route);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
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
  await new Promise<void>((resolve) =>
    server ? server.close(() => resolve()) : resolve(),
  );
});

describe("cold start without public network (#126)", () => {
  it("renders markers and local tiles with no external request", async () => {
    const { page, external } = await openColdCard();
    try {
      await page.waitForFunction(
        (count: number) => {
          const root = document.querySelector(
            "abc-emergency-map-card",
          )?.shadowRoot;
          return (
            root?.querySelectorAll(".leaflet-marker-icon").length === count
          );
        },
        { timeout: 20000 },
        2,
      );
      await page.waitForFunction(
        () => {
          const root = document.querySelector(
            "abc-emergency-map-card",
          )?.shadowRoot;
          const tiles = Array.from(
            root?.querySelectorAll<HTMLImageElement>("img.leaflet-tile") ?? [],
          );
          return (
            tiles.length > 0 &&
            tiles.every((img) => img.complete && img.naturalWidth > 0)
          );
        },
        { timeout: 20000 },
      );
      await expectOfflineLayout(page, 1);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("renders two card instances with one CSS injection each and no external request", async () => {
    const { page, external } = await openColdCard();
    try {
      // Add a second card to the same page with the same config.
      await page.evaluate((states: Record<string, unknown>) => {
        const card = document.createElement(
          "abc-emergency-map-card",
        ) as HTMLElement & {
          setConfig: (c: unknown) => void;
          hass: unknown;
        };
        card.setConfig({
          type: "custom:abc-emergency-map-card",
          title: "Second instance",
          entities: ["geo_location.fire_a", "geo_location.flood_b"],
          tile_provider: "custom",
          tile_url: `${window.location.origin}/tiles/{z}/{x}/{y}.png`,
          tile_attribution: "Local fixture tiles",
          auto_fit: false,
          default_zoom: 10,
        });
        document.body.appendChild(card);
        card.hass = {
          states,
          language: "en",
          locale: { language: "en" },
          connection: {
            subscribeEvents: () => Promise.resolve(() => {}),
            subscribeMessage: () => Promise.resolve(() => {}),
          },
        };
      }, STATES);

      await page.waitForFunction(
        () => {
          const cards = Array.from(
            document.querySelectorAll("abc-emergency-map-card"),
          );
          return (
            cards.length === 2 &&
            cards.every(
              (c) =>
                c.shadowRoot?.querySelectorAll(".leaflet-marker-icon")
                  .length === 2,
            )
          );
        },
        { timeout: 20000 },
      );

      const perCard = await page.evaluate(() =>
        Array.from(document.querySelectorAll("abc-emergency-map-card")).map(
          (c) => ({
            styles:
              c.shadowRoot?.querySelectorAll("style[data-leaflet-css]")
                .length ?? 0,
            tiles:
              c.shadowRoot?.querySelectorAll("img.leaflet-tile").length ?? 0,
          }),
        ),
      );
      expect(perCard).toHaveLength(2);
      for (const card of perCard) {
        expect(card.styles).toBe(1);
        expect(card.tiles).toBeGreaterThan(0);
      }
      await expectOfflineLayout(page, 2);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
