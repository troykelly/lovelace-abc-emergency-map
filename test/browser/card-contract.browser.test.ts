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
  "device_tracker.phone": entityState(
    "device_tracker.phone",
    "Synthetic Phone With A Deliberately Very Long Device Title For Wrapping Checks",
    -33.55,
    150.5,
    { source: undefined, alert_level: undefined, gps_accuracy: 20 },
  ),
  "person.alex": entityState("person.alex", "Alex", -33.55, 150.55, { source: undefined, alert_level: undefined }),
  "geo_location.polygon": entityState("geo_location.polygon", "Polygon Fire", -33.71, 150.305, {
    alert_text: "You are in danger. Act now to protect your life. ".repeat(6),
    geojson: {
      type: "Polygon",
      coordinates: [[[150.28, -33.69], [150.33, -33.69], [150.33, -33.73], [150.28, -33.73], [150.28, -33.69]]],
    },
  }),
  "geo_location.far": entityState("geo_location.far", "Far Flood", -33.95, 150.9),
  "geo_location.point": entityState("geo_location.point", "Point Fire", -33.71, 150.305, {
    agency: "NSW Rural Fire Service",
    status: "Out of control",
    alert_text: "You are in danger. Act now to protect your life. ".repeat(6),
  }),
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

async function openCard(
  config: Record<string, unknown>,
  expectedMarkers: number,
  viewport?: { width: number; height: number; isMobile?: boolean; hasTouch?: boolean },
  states: Record<string, unknown> = STATES,
  prepare?: (page: Page) => Promise<unknown>,
  language = "en",
): Promise<OpenedCard> {
  const page = await browser.newPage();
  await prepare?.(page);
  if (viewport) await page.setViewport(viewport);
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
    (cardConfig: Record<string, unknown>, states: Record<string, unknown>, language: string) => {
      const hass = {
        states,
        language,
        locale: { language },
        connection: {
          subscribeEvents: (cb: (e: unknown) => void) => {
            (window as unknown as { __stateCbs?: Array<(e: unknown) => void> }).__stateCbs = [
              ...((window as unknown as { __stateCbs?: Array<(e: unknown) => void> }).__stateCbs ?? []),
              cb,
            ];
            return Promise.resolve(() => {});
          },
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
    states,
    language,
  );

  await page.waitForFunction(
    (count: number) => {
      const card = document.querySelector("abc-emergency-map-card");
      return count < 0 ? !!card?.shadowRoot?.querySelector(".leaflet-container") :
        card?.shadowRoot?.querySelectorAll(".leaflet-marker-icon").length === count;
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
      // A cold runner may still be animating the map (pan/zoom/fit). A click on a
      // moving marker misses, so wait until the marker has held one position.
      await page.waitForFunction(
        () => {
          const w = window as unknown as { __markerPos?: { key: string; since: number } };
          const icon = document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-marker-icon");
          if (!icon) return false;
          const r = icon.getBoundingClientRect();
          const key = `${Math.round(r.x)},${Math.round(r.y)}`;
          const now = performance.now();
          if (w.__markerPos?.key !== key) {
            w.__markerPos = { key, since: now };
            return false;
          }
          return now - w.__markerPos.since >= 500;
        },
        { timeout: 15000, polling: 100 },
      );
      const element = await page.$("abc-emergency-map-card");
      const icon = await element!.evaluateHandle((el) => el.shadowRoot!.querySelector(".leaflet-marker-icon")!);
      await (icon.asElement() as import("puppeteer-core").ElementHandle<Element>).click();

      const text = await popupText(page);
      expect(text).toContain("Fire A");
      // An incident point shows the shared source-details popup (#116), not the
      // generic tracker popup with the entity id and HA state.
      expect(text).toContain("Emergency Warning");
      expect(text).toContain("Source updated:");
      expect(text).not.toContain("geo_location.fire_a");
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

describe("browser contract: handoff survives a timestamp-only refresh (#139)", () => {
  it("keeps the expanded handoff, its links and focus; tears down on a real coordinate change", async () => {
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", title: "Contract", entities: ["person.alex"], auto_fit: false, default_zoom: 10 },
      1,
    );
    try {
      const refresh = (lat: number, updated: string) =>
        page.evaluate(
          (la: number, ts: string) => {
            const card = document.querySelector("abc-emergency-map-card") as HTMLElement & { hass: { states: Record<string, { attributes: object }> } };
            const prev = card.hass.states["person.alex"];
            const next = { ...prev, last_updated: ts, attributes: { ...prev.attributes, latitude: la } };
            for (const cb of (window as unknown as { __stateCbs?: Array<(e: unknown) => void> }).__stateCbs ?? []) {
              cb({ event_type: "state_changed", data: { entity_id: "person.alex", old_state: prev, new_state: next } });
            }
            card.hass = {
              ...card.hass,
              states: {
                ...card.hass.states,
                "person.alex": { ...prev, last_updated: ts, attributes: { ...prev.attributes, latitude: la } },
              },
            } as never;
          },
          lat,
          updated,
        );
      await page.waitForFunction(
        () => {
          const w = window as unknown as { __p?: { k: string; t: number } };
          const icon = document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-marker-icon");
          if (!icon) return false;
          const r = icon.getBoundingClientRect();
          const k = `${Math.round(r.x)},${Math.round(r.y)}`;
          if (w.__p?.k !== k) { w.__p = { k, t: performance.now() }; return false; }
          return performance.now() - w.__p.t >= 500;
        },
        { timeout: 15000, polling: 100 },
      );
      const element = await page.$("abc-emergency-map-card");
      const icon = await element!.evaluateHandle((el) => el.shadowRoot!.querySelector(".leaflet-marker-icon")!);
      await (icon.asElement() as import("puppeteer-core").ElementHandle<Element>).click();
      await page.waitForFunction(
        () => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".map-handoff-trigger"),
        { timeout: 10000 },
      );
      await page.evaluate(() => {
        const r = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        r.querySelector<HTMLButtonElement>(".map-handoff-trigger")!.click();
        const w = window as unknown as { __panel?: Element | null; __link?: Element | null };
        w.__panel = r.querySelector(".map-handoff-panel");
        w.__link = r.querySelector(".map-handoff-panel a");
      });
      const state = () =>
        page.evaluate(() => {
          const r = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
          const w = window as unknown as { __panel?: Element | null; __link?: Element | null };
          const panel = r.querySelector(".map-handoff-panel");
          return {
            panelSame: !!panel && panel === w.__panel,
            linkSame: !!panel && panel.querySelector("a") === w.__link,
            href: panel?.querySelector("a")?.getAttribute("href") ?? null,
            focusInPanel: !!panel && !!r.activeElement && panel.contains(r.activeElement),
            popupOpen: !!r.querySelector(".leaflet-popup"),
          };
        });
      const before = await state();
      expect(before).toMatchObject({ panelSame: true, linkSame: true, focusInPanel: true, popupOpen: true });

      await refresh(-33.55, "2026-01-01T00:05:00+00:00");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await state()).toEqual(before);

      await refresh(-33.56, "2026-01-01T00:06:00+00:00");
      await page.waitForFunction(
        () => !document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".map-handoff-panel"),
        { timeout: 5000 },
      );
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: first open on a short card (#298)", () => {
  it.each([
    ["pointer", 320, 320],
    ["keyboard", 320, 320],
    ["pointer", 390, 400],
    ["keyboard", 390, 400],
  ] as const)("keeps the first %s-opened device popup at %ix%i inside the map, same as a later open", async (how, width, height) => {
    const { page, external } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: ["device_tracker.phone", "geo_location.fire_a"],
        auto_fit: false,
        default_zoom: 10,
      },
      2,
      { width, height },
    );
    try {
      const geometry = () =>
        page.evaluate(() => {
          const r = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
          const box = (s: string) => r.querySelector(s)!.getBoundingClientRect();
          const map = box(".leaflet-container");
          const popup = box(".leaflet-popup-content-wrapper");
          return {
            top: popup.top - map.top,
            bottomGap: map.bottom - popup.bottom,
            attributionGap: box(".leaflet-control-attribution").top - popup.bottom,
          };
        });
      const open = async () => {
        await page.evaluate((mode: string) => {
          const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & { _map: import("leaflet").Map };
          card._map.closePopup();
          card._map.setView([-33.55, 150.55], 10, { animate: false });
          const marker = card.shadowRoot!.querySelector<HTMLElement>('.entity-marker[aria-label^="Synthetic Phone"]')!;
          if (mode === "pointer") marker.click();
          else marker.focus();
        }, how);
        if (how === "keyboard") await page.keyboard.press("Enter");
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return geometry();
      };
      // The card fits its bounds shortly after load; a fresh user open comes after that.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      const first = await open();
      expect(first.top).toBeGreaterThanOrEqual(0);
      expect(first.bottomGap).toBeGreaterThanOrEqual(0);
      expect(first.attributionGap).toBeGreaterThanOrEqual(0);
      expect(await open()).toEqual(first);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

/** Popup geometry relative to the map, after every pan has settled. */
async function placement(page: Page) {
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const map = root.querySelector(".map-container")!.getBoundingClientRect();
    const popup = root.querySelector(".leaflet-popup-content-wrapper")!.getBoundingClientRect();
    const close = root.querySelector(".leaflet-popup-close-button")!.getBoundingClientRect();
    const attribution = root.querySelector(".leaflet-control-attribution")!.getBoundingClientRect();
    const inside = (b: DOMRect) =>
      b.top >= map.top - 1 && b.left >= map.left - 1 && b.right <= map.right + 1 && b.bottom <= map.bottom + 1;
    return {
      popup: inside(popup),
      close: inside(close),
      aboveAttribution: popup.bottom <= attribution.top,
      rect: [Math.round(popup.left - map.left), Math.round(popup.top - map.top), Math.round(popup.width), Math.round(popup.height)],
    };
  });
}

/** Opens the polygon fixture in a card of the given size. */
async function openPolygonCard(width: number) {
  const opened = await openCard(
    { type: "custom:abc-emergency-map-card", entities: ["geo_location.polygon", "geo_location.far"], auto_fit: false, default_zoom: 12 },
    2,
    { width, height: 900 },
  );
  await opened.page.addStyleTag({ content: "body { margin: 0 } abc-emergency-map-card { display: block; max-width: 498px }" });
  // The 300px map of the live 1440px Sections card, where the competing pans failed.
  await opened.page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = ".map-wrapper { height: 300px !important }";
    document.querySelector("abc-emergency-map-card")!.shadowRoot!.appendChild(style);
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  return opened;
}

describe("browser contract: popup placement (#129)", () => {
  // Click points in map pixels. (165, 59) is the live 1440px sequence: left of centre, near the top.
  it.each([[165, 59], [120, 45], [450, 59], [250, 150], [250, 270]])(
    "keeps a wide polygon popup inside the map when clicked at %s,%s", async (x, y) => {
    const { page, external } = await openPolygonCard(1440);
    try {
      // Put the polygon's middle at the requested height, then click it there.
      const point = await page.evaluate((tx: number, ty: number) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: { setView: (c: [number, number], z: number, o: object) => void; panBy: (o: [number, number], p: object) => void };
        };
        const root = card.shadowRoot!;
        card._map.setView([-33.71, 150.305], 12, { animate: false });
        const map = root.querySelector(".map-container")!.getBoundingClientRect();
        const middle = () => {
          const b = root.querySelector("path.leaflet-interactive")!.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        };
        card._map.panBy([Math.round(middle().x - (map.left + tx)), Math.round(middle().y - (map.top + ty))], { animate: false });
        return { x: map.left + tx, y: map.top + ty };
      }, x, y);
      await page.mouse.click(point.x, point.y);
      const settled = await placement(page);
      expect(settled, JSON.stringify(settled)).toMatchObject({ popup: true, close: true, aboveAttribution: true });
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it.each([
    [320, 190], [320, 230], [498, 190], [498, 230], [498, 300],
  ])("keeps a point incident popup and its scroll cue inside a %sx%s map", async (width, height) => {
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.point"], default_zoom: 12 },
      1,
      { width: 1440, height: 900 },
    );
    try {
      await page.evaluate((w: number, h: number) => {
        const style = document.createElement("style");
        style.textContent = `:host { display: block; max-width: ${w}px } .map-wrapper { height: ${h}px !important }`;
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.appendChild(style);
        document.body.style.margin = "0";
      }, width, height);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await page.evaluate(() =>
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".leaflet-marker-icon")!.focus());
      await page.keyboard.press("Enter");
      const settled = await placement(page);
      expect(settled, JSON.stringify(settled)).toMatchObject({ popup: true, close: true, aboveAttribution: true });
    } finally {
      await page.close();
    }
  });

  it("keeps an open popup inside a wide map after a zoom", async () => {
    const { page } = await openPolygonCard(1440);
    try {
      await page.evaluate(() =>
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".incident-keyboard-opener")!.focus());
      await page.keyboard.press("Enter");
      await placement(page);
      for (const control of [".leaflet-control-zoom-in", ".leaflet-control-zoom-out", ".leaflet-control-zoom-out"]) {
        await page.evaluate((selector: string) =>
          document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(selector)!.click(), control);
        const settled = await placement(page);
        expect(settled, `${control} ${JSON.stringify(settled)}`).toMatchObject({ popup: true, close: true, aboveAttribution: true });
      }
    } finally {
      await page.close();
    }
  });

  it("renders the French card controls and source note in French", async () => {
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"], tile_provider: "none", marker_min_zoom: 15 },
      1,
      { width: 900, height: 700 },
      STATES,
      undefined,
      "fr-FR",
    );
    try {
      const strings = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return {
          noBasemap: root.querySelector("[data-testid=basemap-neutral]")?.textContent?.trim(),
          zoomIn: root.querySelector(".leaflet-control-zoom-in")?.getAttribute("aria-label"),
          zoomOut: root.querySelector(".leaflet-control-zoom-out")?.getAttribute("aria-label"),
          mapName: root.querySelector("#map")?.getAttribute("aria-label"),
        };
      });
      expect(strings).toEqual({
        noBasemap: "Aucun fond de carte",
        zoomIn: "Zoom avant",
        zoomOut: "Zoom arrière",
        mapName: "Carte d’urgence interactive. Utilisez les flèches pour déplacer la carte, plus et moins pour zoomer.",
      });
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("keeps a narrow popup and its Close in the map while Tab traverses markers", async () => {
    const { page, external } = await openPolygonCard(320);
    try {
      const opener = await page.evaluateHandle(
        () => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".incident-keyboard-opener")!,
      );
      await (opener as import("puppeteer-core").ElementHandle<HTMLElement>).focus();
      await page.keyboard.press("Enter");
      const before = await placement(page);
      expect(before, JSON.stringify(before)).toMatchObject({ popup: true, close: true });
      const visited: string[] = [];
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press("Tab");
        visited.push(await page.evaluate(() =>
          document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement?.getAttribute("class") ?? ""));
        const now = await placement(page);
        expect(now.rect, `Tab ${i + 1}: ${visited.join(" | ")}`).toEqual(before.rect);
      }
      // Traversal still reaches the other marker: focus is not trapped.
      expect(visited.join(" ")).toContain("entity-marker");
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

/** The focused element of the card, and whether a pointer at its centre reaches it. */
async function focusState(page: Page) {
  await new Promise((resolve) => setTimeout(resolve, 600));
  return page.evaluate(() => {
    const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
      _map: { getCenter: () => { lat: number; lng: number }; getZoom: () => number };
    };
    const root = card.shadowRoot!;
    const el = root.activeElement as HTMLElement | null;
    const hit = (target: Element | null) => {
      if (!target) return false;
      const b = target.getBoundingClientRect();
      const at = root.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !!at && target.contains(at);
    };
    const map = root.querySelector(".map-container")!.getBoundingClientRect();
    const popup = root.querySelector(".leaflet-popup-content-wrapper")?.getBoundingClientRect();
    const control = root.querySelector<HTMLElement>(".focus-selection");
    const c = control?.getBoundingClientRect();
    // Every marker stays on its geographic place: compare screen and map position.
    const container = root.querySelector(".map-container")!.getBoundingClientRect();
    let drift = 0;
    (card._map as unknown as { eachLayer: (f: (l: {
      getElement?: () => HTMLElement | undefined; getLatLng?: () => unknown; options: { icon?: { options: { iconAnchor?: number[] } } };
    }) => void) => void }).eachLayer((layer) => {
      const icon = layer.getElement?.();
      const anchor = layer.options.icon?.options.iconAnchor;
      if (!icon || !anchor || !layer.getLatLng) return;
      const at = (card._map as unknown as { latLngToContainerPoint: (l: unknown) => { x: number; y: number } })
        .latLngToContainerPoint(layer.getLatLng());
      const box = icon.getBoundingClientRect();
      drift = Math.max(drift, Math.abs(box.left + anchor[0] - container.left - at.x), Math.abs(box.top + anchor[1] - container.top - at.y));
    });
    const inWindow = (target: Element | null) => {
      const t = target?.getBoundingClientRect();
      return !!t && t.top >= 0 && t.bottom <= window.innerHeight && t.left >= 0 && t.right <= window.innerWidth;
    };
    const center = card._map.getCenter();
    const target = control ?? el;
    const t = target?.getBoundingClientRect();
    const attribution = root.querySelector(".leaflet-control-attribution")?.getBoundingClientRect();
    return {
      marker: !!el?.classList.contains("leaflet-marker-icon"),
      name: el?.getAttribute("aria-label") ?? "",
      selected: control?.textContent ?? "",
      seen: (target?.innerText ?? "").trim(),
      // The visible identity of the selection: the control, else the marker itself.
      hit: hit(target),
      inMap: !!t && t.left >= map.left && t.right <= map.right && t.top >= map.top && t.bottom <= map.bottom,
      inWindow: inWindow(target),
      clearOfAttribution: !c || !attribution || c.right <= attribution.left || c.left >= attribution.right || c.bottom <= attribution.top || c.top >= attribution.bottom,
      drift: Math.round(drift),
      popup: popup ? [popup.left, popup.top, popup.width, popup.height].map(Math.round) : null,
      closeHit: hit(root.querySelector(".leaflet-popup-close-button")),
      headerHit: hit(root.querySelector(".incident-popup-header")),
      headerInWindow: inWindow(root.querySelector(".incident-popup-header")) && inWindow(root.querySelector(".leaflet-popup-close-button")),
      camera: [card._map.getZoom(), center.lat.toFixed(5), center.lng.toFixed(5)].join(),
    };
  });
}

describe("browser contract: visible keyboard selection (#129)", () => {
  it.each(["Escape", "pointer"])("keeps Tab focus and Close clear before %s dismissal (#353, #378)", async (dismiss) => {
    const states = {
      "geo_location.west": entityState("geo_location.west", "West", -33, 149.5),
      "geo_location.mid": entityState("geo_location.mid", "Middle", -33, 149.75),
      "geo_location.east": entityState("geo_location.east", "East", -32.05, 150.5),
    };
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", entities: Object.keys(states),
      tile_provider: "none", show_zones: false, fit_excluded_event_types: ["rain"] }, 3, { width: 480, height: 880 }, states);
    try {
      await page.evaluate(() => {
        const card = document.querySelector<HTMLElement>("abc-emergency-map-card")!;
        card.style.width = "320px";
        const css = document.createElement("style");
        css.textContent = ".map-wrapper { height: 300px !important }";
        card.shadowRoot!.append(css);
      });
      await new Promise((resolve) => setTimeout(resolve, 700));
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.getElementById("map")!.focus());
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press("Tab");
        if (await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement?.getAttribute("aria-label")?.includes("West"))) break;
      }
      await page.keyboard.press("Enter");
      const opened = await focusState(page);
      expect(opened.popup).not.toBeNull();
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press("Tab");
        if (await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement?.getAttribute("aria-label")?.includes("East"))) break;
      }
      const east = await focusState(page);
      expect(east).toMatchObject({ marker: true, name: expect.stringContaining("East"), camera: opened.camera,
        hit: true, closeHit: true, headerHit: true, drift: 0, selected: "" });
      const geometry = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const rect = (s: string) => root.querySelector(s)!.getBoundingClientRect();
        const ring = root.activeElement!.getBoundingClientRect();
        const bounds = rect("#map");
        const tooltip = rect(".keyboard-marker-tooltip");
        const panel = rect(".leaflet-popup-content-wrapper");
        const close = rect(".leaflet-popup-close-button");
        const hit = (a: DOMRect, b: DOMRect, gap: number) => a.right + gap > b.left && a.left - gap < b.right &&
          a.bottom + gap > b.top && a.top - gap < b.bottom;
        return { ringInside: ring.left - 8 >= bounds.left && ring.right + 8 <= bounds.right &&
          ring.top - 8 >= bounds.top && ring.bottom + 8 <= bounds.bottom,
          occluded: [panel, close, tooltip].some((box) => hit(ring, box, 8)), toolbarHit: hit(panel, tooltip, 0) || hit(close, tooltip, 0) };
      });
      expect(geometry).toEqual({ ringInside: true, occluded: false, toolbarHit: false });
      if (dismiss === "Escape") {
        await page.keyboard.press("Escape");
        expect((await focusState(page)).name).toContain("West");
      } else {
        const close = () => page.evaluate(() => {
          const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
          const button = root.querySelector(".leaflet-popup-close-button")!;
          const { x, y, width, height } = button.getBoundingClientRect();
          const cx = x + width / 2, cy = y + height / 2;
          return { x: cx, y: cy, hit: button.contains(root.elementFromPoint(cx, cy)) };
        });
        const target = await close();
        expect(target.hit).toBe(true);
        await page.mouse.move(target.x, target.y);
        await page.mouse.down();
        expect(await close()).toEqual(target);
        expect(await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
          .activeElement?.classList.contains("leaflet-popup-close-button"))).toBe(true);
        await page.mouse.up();
        expect((await focusState(page)).popup).toBeNull();
      }
    } finally { await page.close(); }
  });

  it.each([320, 390])("names every focused marker at %spx, with the popup open and closed", async (width) => {
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.polygon", "geo_location.point", "geo_location.far"], auto_fit: false, default_zoom: 12 },
      3,
      { width, height: 844 },
    );
    try {
      await page.addStyleTag({ content: "body { margin: 0 }" });
      await page.evaluate(() => {
        const style = document.createElement("style");
        style.textContent = ".map-wrapper { height: 300px !important }";
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: { setView: (c: [number, number], z: number, o: object) => void };
        };
        card.shadowRoot!.appendChild(style);
        setTimeout(() => card._map.setView([-33.71, 150.305], 12, { animate: false }), 500);
      });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await page.evaluate(() =>
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".map-container")!.focus());
      // Leaflet's z-index grows with a marker's pixel position and can pass any
      // small fixed value: the focused marker must still be on top.
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as {
          _map: { eachLayer: (f: (l: { setZIndexOffset?: (z: number) => void }) => void) => void };
        };
        card._map.eachLayer((layer) => layer.setZIndexOffset?.(50000));
      });
      // Forward to the warning opener, then open it from the keyboard.
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        if ((await focusState(page)).name.includes("show warning details")) break;
      }
      await page.keyboard.press("Enter");
      await new Promise((resolve) => setTimeout(resolve, 800));
      const open = await focusState(page);
      expect(open, JSON.stringify(open)).toMatchObject({ marker: true, hit: true, inMap: true, closeHit: true, headerHit: true, drift: 0, clearOfAttribution: true });
      expect(open.selected).toMatch(/^Keyboard selection: /);
      expect(open.seen).not.toBe("");

      let markers = 0;
      for (const shift of [false, false, true, true, true]) {
        if (shift) await page.keyboard.down("Shift");
        await page.keyboard.press("Tab");
        if (shift) await page.keyboard.up("Shift");
        const now = await focusState(page);
        expect(now.popup, JSON.stringify(now)).toEqual(open.popup);
        expect(now.camera).toBe(open.camera);
        if (now.marker) {
          markers++;
          expect(now, JSON.stringify(now)).toMatchObject({ hit: true, inMap: true, closeHit: true, headerHit: true, drift: 0, clearOfAttribution: true });
          expect(now.seen).not.toBe("");
        }
      }
      expect(markers).toBeGreaterThan(1);

      await page.keyboard.press("Escape");
      const closed = await focusState(page);
      expect(closed, JSON.stringify(closed)).toMatchObject({ marker: true, hit: true, inMap: true, popup: null, drift: 0 });
      expect(closed.name).toBe(open.name);
      // Every marker stays reachable and visible after dismissal too.
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press("Tab");
        const now = await focusState(page);
        if (now.marker) expect(now, JSON.stringify(now)).toMatchObject({ hit: true, inMap: true });
      }
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("shows the whole warning label of a minimum-width popup without word breaks", async () => {
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.point"], default_zoom: 12 },
      1,
      { width: 1440, height: 900 },
    );
    try {
      await page.evaluate(() => {
        const style = document.createElement("style");
        style.textContent = ":host { display: block; max-width: 224px } .map-wrapper { height: 229px !important }";
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.appendChild(style);
        document.body.style.margin = "0";
      });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await page.evaluate(() =>
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".leaflet-marker-icon")!.focus());
      await page.keyboard.press("Enter");
      await placement(page);
      const label = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const region = root.querySelector(".incident-popup-scroll")!.getBoundingClientRect();
        const badge = root.querySelector(".incident-alert-badge")!;
        const b = badge.getBoundingClientRect();
        const text = badge.lastChild as Text; // After the level symbol (#340).
        // A word that sits on two lines has more than one client rectangle.
        const lines = [...text.data.matchAll(/\S+/g)].map((word) => {
          const range = document.createRange();
          range.setStart(text, word.index!);
          range.setEnd(text, word.index! + word[0].length);
          return range.getClientRects().length;
        });
        return { visible: b.top >= region.top - 1 && b.bottom <= region.bottom + 1 && b.right <= region.right + 1, lines };
      });
      const settled = await placement(page);
      expect(label, JSON.stringify({ label, settled })).toEqual({ visible: true, lines: [1, 1] });
      expect(settled).toMatchObject({ popup: true, close: true, aboveAttribution: true });
    } finally {
      await page.close();
    }
  });

  it("names both selections beside a minimum-width popup", async () => {
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.polygon", "geo_location.far"], auto_fit: false, default_zoom: 12 },
      2,
      { width: 1440, height: 900 },
    );
    try {
      await page.evaluate(() => {
        const style = document.createElement("style");
        style.textContent = ":host { display: block; max-width: 224px } .map-wrapper { height: 229px !important }";
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: { setView: (c: [number, number], z: number, o: object) => void };
        };
        card.shadowRoot!.appendChild(style);
        document.body.style.margin = "0";
        setTimeout(() => card._map.setView([-33.71, 150.305], 12, { animate: false }), 500);
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await page.evaluate(() =>
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".incident-keyboard-opener")!.focus());
      await page.keyboard.press("Enter");
      await placement(page);
      for (const key of ["", "Tab"] as const) {
        if (key) await page.keyboard.press(key);
        const now = await focusState(page);
        expect(now, JSON.stringify(now)).toMatchObject({ marker: true, hit: true, inMap: true, closeHit: true });
        expect(now.seen, JSON.stringify(now)).not.toBe("");
      }
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: keyboard selection control (#129)", () => {
  it("opens the hidden marker's popup from the control and hands focus back to that marker", async () => {
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.polygon", "geo_location.far"], auto_fit: false, default_zoom: 12 },
      2,
      { width: 390, height: 844 },
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: { setView: (c: [number, number], z: number, o: object) => void };
        };
        card._map.setView([10, 10], 12, { animate: false });
        card.shadowRoot!.querySelector<HTMLElement>(".incident-keyboard-opener")!.focus({ preventScroll: true });
      });
      await page.evaluate(() => {
        const map = (document.querySelector("abc-emergency-map-card") as unknown as { _map: { setView: (c: [number, number], z: number, o: object) => void } })._map;
        map.setView([10, 10.01], 12, { animate: false });
      });
      const hidden = await focusState(page);
      expect(hidden, JSON.stringify(hidden)).toMatchObject({ marker: true, hit: true, inMap: true, drift: 0, popup: null });
      const at = await page.evaluate(() => {
        const b = document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".focus-selection")!.getBoundingClientRect();
        return [b.left + b.width / 2, b.top + b.height / 2];
      });
      await page.mouse.click(at[0]!, at[1]!);
      const open = await focusState(page);
      expect(open.popup, JSON.stringify(open)).not.toBeNull();
      expect(open.name).toBe(hidden.name);
      await page.keyboard.press("Escape");
      const closed = await focusState(page);
      expect(closed, JSON.stringify(closed)).toMatchObject({ popup: null, name: hidden.name, drift: 0 });
    } finally {
      await page.close();
    }
  });

  it("keeps the header and Close on screen after a keyboard open low on a tall Sections map", async () => {
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.polygon"], auto_fit: false, default_zoom: 12 },
      1,
      { width: 390, height: 600 },
    );
    try {
      await page.evaluate(() => {
        document.body.style.margin = "0";
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: { setView: (c: [number, number], z: number, o: object) => void; invalidateSize: (o: object) => void };
        };
        const style = document.createElement("style");
        style.textContent = ".map-wrapper { height: 1400px !important }";
        card.shadowRoot!.appendChild(style);
        card._map.invalidateSize({ animate: false });
      });
      await new Promise((resolve) => setTimeout(resolve, 800));
      // The opener sits low on the map and at the window top, so the popup opens
      // above the window unless the keyboard open scrolls the page to it.
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map: {
            getSize: () => { y: number };
            getCenter: () => unknown;
            panBy: (p: [number, number], o: object) => void;
            latLngToContainerPoint: (l: unknown) => { y: number };
            eachLayer: (f: (l: { getElement?: () => HTMLElement | undefined; getLatLng: () => unknown }) => void) => void;
          };
        };
        const map = card._map;
        let y = 0;
        map.eachLayer((l) => {
          if (l.getElement?.()?.classList.contains("incident-keyboard-opener")) y = map.latLngToContainerPoint(l.getLatLng()).y;
        });
        map.panBy([0, y - (map.getSize().y - 200)], { animate: false });
        const opener = card.shadowRoot!.querySelector<HTMLElement>(".incident-keyboard-opener")!;
        opener.focus({ preventScroll: true });
        window.scrollTo(0, window.scrollY + opener.getBoundingClientRect().top - 30);
      });
      await focusState(page);
      await page.keyboard.press("Enter");
      await new Promise((resolve) => setTimeout(resolve, 800));
      const open = await focusState(page);
      expect(open, JSON.stringify(open)).toMatchObject({ marker: true, headerInWindow: true, headerHit: true, closeHit: true, hit: true, inWindow: true, drift: 0 });
      // Below the sticky Home Assistant header (56px), not only inside the window.
      const tops = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return [".incident-popup-header", ".leaflet-popup-close-button"].map((q) => root.querySelector(q)!.getBoundingClientRect().top);
      });
      expect(Math.min(...tops), JSON.stringify(tops)).toBeGreaterThanOrEqual(56);
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: composing Escape never dismisses (#134)", () => {
  /** Real key input with keyCode 27; `composing` marks it as input method composition. */
  async function escape(page: Page, composing: boolean): Promise<void> {
    const cdp = await page.createCDPSession();
    const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
    if (composing) {
      // CDP has no isComposing flag, so mark the trusted event before any handler reads it.
      await page.evaluate(() => window.addEventListener("keydown", (e) => {
        Object.defineProperty(e, "isComposing", { get: () => true });
      }, { capture: true, once: true }));
    }
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    await cdp.detach();
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  const look = (page: Page) => page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const active = root.activeElement as HTMLElement | null;
    return {
      popups: root.querySelectorAll(".leaflet-popup").length,
      handoff: !!root.querySelector(".map-handoff-panel"),
      focus: active?.id || active?.className || "",
    };
  });

  it("keeps the popup with #map or the handoff focused, lets other keys through, and then closes", async () => {
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", title: "Contract", entities: ["person.alex"], auto_fit: false, default_zoom: 10 },
      1,
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      const card = await page.$("abc-emergency-map-card");
      const icon = await card!.evaluateHandle((el) => el.shadowRoot!.querySelector<HTMLElement>(".leaflet-marker-icon")!);
      await (icon as never as { focus: () => Promise<void> }).focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-popup .map-handoff-trigger"));
      const focusMap = () => page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>("#map")!.focus({ preventScroll: true }));
      await focusMap();

      await escape(page, true);
      expect(await look(page)).toMatchObject({ popups: 1, focus: expect.stringContaining("map") });

      // An open handoff survives a composing Escape on the map too.
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".map-handoff-trigger")!.click());
      await focusMap();
      await escape(page, true);
      expect(await look(page)).toMatchObject({ popups: 1, handoff: true });
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".map-handoff-cancel")!.focus());
      await escape(page, true);
      expect(await look(page)).toMatchObject({ popups: 1, handoff: true });

      // The composing key keeps its default action for the input method.
      await focusMap();
      const kept = await page.evaluate(() => {
        const event = new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, composed: true, cancelable: true, isComposing: true });
        return document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector("#map")!.dispatchEvent(event);
      });
      expect(kept).toBe(true);

      // Other keys still pass: the page sees them.
      await focusMap();
      const seen = await page.evaluate(() => new Promise<string>((resolve) => {
        document.addEventListener("keydown", (e) => resolve(e.key), { once: true });
        document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector("#map")!
          .dispatchEvent(new KeyboardEvent("keydown", { key: "a", keyCode: 65, bubbles: true, composed: true, isComposing: true }));
      }));
      expect(seen).toBe("a");

      await escape(page, false);
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-popup"), { timeout: 5000 });
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: warnings stay clear of the controls (#336)", () => {
  /** Incidents on one line, level with Fit all, that the normal fit puts under it on a phone. */
  const INCIDENTS = Object.fromEntries(
    [["west", -0.5, "moderate"], ["mid", -0.25, "extreme"], ["mid_south", -0.24, "minor"], ["east", 0.5, "severe"]].map(([name, at, level]) => {
      const id = `geo_location.${name as string}`;
      return [id, entityState(id, name as string, name === "mid_south" ? -33.02 : -33, 150 + (at as number), { alert_level: level })];
    }),
  );

  async function openPhone(width: number, config: Record<string, unknown> = {}): Promise<OpenedCard> {
    const opened = await openCard(
      { type: "custom:abc-emergency-map-card", title: "Contract", entities: Object.keys(INCIDENTS), ...config },
      4,
      { width, height: 800, isMobile: true, hasTouch: true },
      INCIDENTS,
    );
    await opened.page.waitForFunction(() => {
      const w = window as unknown as { __pins?: { key: string; since: number } };
      const icons = [...document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelectorAll(".entity-marker")];
      const key = icons.map((icon) => Math.round(icon.getBoundingClientRect().x)).join();
      if (icons.length !== 4 || w.__pins?.key !== key) {
        w.__pins = { key, since: performance.now() };
        return false;
      }
      return performance.now() - w.__pins.since >= 800;
    }, { timeout: 15000, polling: 100 });
    return opened;
  }

  const measure = (page: Page) => page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const box = (element: Element) => {
      const r = element.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const icons = [...root.querySelectorAll<HTMLElement>(".entity-marker")];
    return {
      map: box(root.querySelector(".map-container")!),
      fit: box(root.querySelector(".fit-control")!),
      button: box(root.querySelector("[data-fit=all]")!),
      controls: [".fit-control", ".leaflet-control-zoom", ".incident-badge", ".leaflet-control-attribution"].map((s) => box(root.querySelector(s)!)),
      pins: icons.map((icon) => box(icon.firstElementChild!)),
      names: icons.map((icon) => icon.getAttribute("aria-label")!.split(",")[0]),
      zIndex: Object.fromEntries(icons.map((icon) => [icon.getAttribute("aria-label")!.split(",")[0], Number(getComputedStyle(icon).zIndex)])),
      badgeOutline: getComputedStyle(root.querySelector(".incident-badge")!).outlineStyle,
    };
  });

  it.each([320, 360])("has no pin under a control on a %ipx phone", async (width) => {
    const { page, external } = await openPhone(width, { tile_provider: "none" });
    try {
      const seen = await measure(page);
      const covered = seen.pins.flatMap((pin) => seen.controls.filter((c) => pin.left < c.right && pin.right > c.left && pin.top < c.bottom && pin.bottom > c.top));
      expect(covered).toEqual([]);
      const level = seen.pins.filter((pin) => pin.top < seen.fit.bottom && pin.bottom > seen.fit.top);
      expect(level.length).toBeGreaterThan(0);
      // 8px clear of the painted pin, whose shadow reaches 6px past the disc.
      expect(Math.min(...level.map((pin) => pin.left)) - 6 - seen.fit.right).toBeGreaterThanOrEqual(7.5);
      expect(Math.max(...seen.pins.map((pin) => pin.right))).toBeLessThanOrEqual(seen.map.right);
      expect(seen.button.height).toBeGreaterThanOrEqual(44);
      expect(seen.badgeOutline).toBe("none");
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("refits on a container width change but keeps the keyboard-selected camera (#353)", async () => {
    const { page } = await openPhone(600, { tile_provider: "none" });
    const camera = () => page.evaluate(() => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as { _map: import("leaflet").Map };
      const { lat, lng } = card._map.getCenter();
      return { lat, lng, zoom: card._map.getZoom() };
    });
    const size = async (width: number) => {
      await page.evaluate((width) => {
        document.querySelector<HTMLElement>("abc-emergency-map-card")!.style.width = `${width}px`;
      }, width);
      await page.waitForFunction((width) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as { _map: import("leaflet").Map };
        return card._map.getSize().x <= width;
      }, {}, width);
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    };
    try {
      await size(320);
      const { pins, controls, map } = await measure(page);
      expect(pins).toHaveLength(4);
      expect(pins.every((pin) => pin.left >= map.left && pin.right <= map.right &&
        !controls.some((c) => pin.left < c.right && pin.right > c.left && pin.top < c.bottom && pin.bottom > c.top))).toBe(true);
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>("#map")!.focus());
      const initial = await camera();
      await page.keyboard.press("+");
      await page.waitForFunction((zoom) => (document.querySelector("abc-emergency-map-card") as unknown as { _map: import("leaflet").Map })
        ._map.getZoom() > zoom, { timeout: 4000 }, initial.zoom);
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-zoom-anim"));
      const manual = await camera();
      await size(290);
      const resized = await camera();
      expect(resized.zoom).toBe(manual.zoom);
      // Leaflet rounds the new pixel origin to the nearest CSS pixel.
      const pixel = 360 / (256 * 2 ** manual.zoom);
      expect(Math.abs(resized.lat - manual.lat)).toBeLessThanOrEqual(pixel);
      expect(Math.abs(resized.lng - manual.lng)).toBeLessThanOrEqual(pixel);
    } finally {
      await page.close();
    }
  });

  it("stacks warnings by level without a change of DOM order, and draws the badge line over tiles", async () => {
    const { page } = await openPhone(360);
    try {
      const seen = await measure(page);
      expect(seen.names).toEqual(["west", "mid", "mid_south", "east"]);
      const { west, mid, mid_south: midSouth, east } = seen.zIndex;
      expect(mid).toBeGreaterThan(east);
      expect(east).toBeGreaterThan(west);
      expect(west).toBeGreaterThan(midSouth);
      expect(seen.badgeOutline).toBe("solid");
    } finally {
      await page.close();
    }
  });

  it("keeps a visible 40px pin in forced colours", async () => {
    const { page } = await openPhone(360, { tile_provider: "none" });
    try {
      await (await page.createCDPSession()).send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
      const pin = await page.evaluate(() => {
        const element = document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".incident-pin")!;
        const { borderTopWidth, borderTopStyle } = getComputedStyle(element);
        const { width, height } = element.getBoundingClientRect();
        return { borderTopWidth, borderTopStyle, width, height };
      });
      expect(pin).toEqual({ borderTopWidth: "2px", borderTopStyle: "solid", width: 40, height: 40 });
    } finally {
      await page.close();
    }
  });

  it("keeps the count boundary and severe preset glyph readable (#353)", async () => {
    const { page } = await openPhone(360, { tile_provider: "none", alert_color_preset: "high_contrast" });
    const ink = () => page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const badge = getComputedStyle(root.querySelector(".incident-badge")!);
      const count = root.querySelector(".badge-count")!;
      const pin = [...root.querySelectorAll(".entity-marker")].find((marker) => marker.getAttribute("aria-label")?.startsWith("east,"))!;
      return {
        border: badge.borderTopColor, fill: badge.backgroundColor, width: badge.borderTopWidth,
        count: count.textContent, ink: getComputedStyle(count).color,
        pinInk: getComputedStyle(pin.querySelector(".incident-pin")!).getPropertyValue("--pin-symbol"),
      };
    });
    try {
      await page.emulateMediaFeatures([{ name: "prefers-contrast", value: "more" }]);
      const preferred = await ink();
      expect(preferred).toMatchObject({ width: "2px", count: "4", pinInk: "#000000" });
      expect(preferred.border).toBe(preferred.ink);
      expect(preferred.border).not.toBe(preferred.fill);
      await (await page.createCDPSession()).send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
      const forced = await ink();
      expect(forced).toMatchObject({ width: "2px", count: "4" });
      expect(forced.border).not.toBe(forced.fill);
    } finally { await page.close(); }
  });

  it("moves real controls outside when no clear zoom preserves markers (#353)", async () => {
    const { page } = await openPhone(580, { tile_provider: "none", marker_min_zoom: 8, fit_padding: 0,
      fit_excluded_event_types: ["rain"] });
    try {
      await page.evaluate(() => {
        const card = document.querySelector<HTMLElement>("abc-emergency-map-card")!;
        card.style.width = "240px";
        card.shadowRoot!.querySelector<HTMLElement>(".map-wrapper")!.style.height = "205px";
      });
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!
        .shadowRoot!.querySelector(".map-external-toolbar:not([hidden])"), { timeout: 3500 });
      const seen = await measure(page);
      expect(seen.pins).toHaveLength(4);
      expect(seen.controls.every((box) => box.bottom <= seen.map.top || box.top >= seen.map.bottom)).toBe(true);
      expect(seen.pins.every((pin) => pin.left >= seen.map.left && pin.right <= seen.map.right &&
        pin.top >= seen.map.top && pin.bottom <= seen.map.bottom)).toBe(true);
      const heights = await page.evaluate(() => [...document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelectorAll(".map-external-controls button, .map-external-controls a")]
        .map((button) => button.getBoundingClientRect().height));
      expect(heights).toHaveLength(4);
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    } finally { await page.close(); }
  });

  it("refits visible polygons below the pin threshold and preserves manual pan (#378)", async () => {
    const polygon = (id: string, x: number) => entityState(id, id, -33, x, {
      geojson: { type: "Polygon", coordinates: [[[x - .1, -33.1], [x + .1, -33.1],
        [x + .1, -32.9], [x - .1, -32.9], [x - .1, -33.1]]] },
    });
    const states = { "geo_location.west": polygon("geo_location.west", 149), "geo_location.east": polygon("geo_location.east", 151) };
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", entities: Object.keys(states),
      tile_provider: "none", marker_min_zoom: 12, fit_max_zoom: 9 }, -1, { width: 1050, height: 800 }, states);
    const read = () => page.evaluate(() => {
      const card = document.querySelector<HTMLElement>("abc-emergency-map-card")!;
      const map = (card as unknown as { _map: import("leaflet").Map })._map;
      const { lat, lng } = map.getCenter();
      const box = map.getContainer().getBoundingClientRect();
      const paths = [...card.shadowRoot!.querySelectorAll(".leaflet-overlay-pane path.leaflet-interactive")];
      return { zoom: map.getZoom(), lat, lng, count: paths.length, contained: paths.every((path) => {
        const r = path.getBoundingClientRect();
        return r.width >= 12 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
      }) };
    });
    const width = (width: number) => page.evaluate((width) => {
      document.querySelector<HTMLElement>("abc-emergency-map-card")!.style.width = width + "px";
    }, width);
    try {
      await width(1000);
      await expect.poll(read).toMatchObject({ zoom: 9, count: 2, contained: true });
      await width(320);
      await expect.poll(read).toMatchObject({ zoom: 7, count: 2, contained: true });
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.getElementById("map")!.focus());
      await page.keyboard.press("ArrowRight");
      await new Promise((resolve) => setTimeout(resolve, 400));
      const manual = await read();
      await width(290);
      await new Promise((resolve) => setTimeout(resolve, 350));
      const resized = await read();
      expect(resized.zoom).toBe(manual.zoom);
      expect(resized.lat).toBeCloseTo(manual.lat, 2);
      expect(resized.lng).toBeCloseTo(manual.lng, 2);
    } finally { await page.close(); }
  });
});

describe("browser contract: incidents hidden by zoom (#357)", () => {
  it("counts a point but not a tiny drawn warning with a placed badge", async () => {
    const id = "geo_location.small", point = "geo_location.point";
    const { page, external } = await openCard({ type: "custom:abc-emergency-map-card", entities: [id, point],
      tile_provider: "none", default_center: [-33, 150], auto_fit: false, default_zoom: 8, marker_min_zoom: 12 }, 2,
    { width: 390, height: 800 }, {
      [id]: entityState(id, "Small warning", -33, 150, { alert_level: "severe", geojson: {
        type: "Polygon", coordinates: [[[150,-33],[150.001,-33],[150.001,-33.001],[150,-33.001],[150,-33]]],
      } }),
      [point]: entityState(point, "Synthetic point", -33.6, 150.6, { alert_level: "minor" }),
    });
    try {
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card")!;
        const live = card.shadowRoot!.querySelector("#accessibility-live-region")!;
        const speech: string[] = [];
        const record = () => {
          if (live.textContent) speech.push(live.textContent.replaceAll("\u00a0", " "));
        };
        record();
        new MutationObserver(record).observe(live, { childList: true, characterData: true, subtree: true });
        Object.assign(window, { speech });
        (card as unknown as { _map: { setView(c: number[], z: number): void } })._map.setView([-33,150],8);
      });
      await page.waitForSelector('abc-emergency-map-card >>> .area-level-badge[data-area-level="geo_location.small"]');
      await page.waitForSelector("abc-emergency-map-card >>> .hidden-incidents");
      // Lit renders the strip before the live region receives its text on the
      // next animation frame. Wait for delivery, not a particular translation.
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector("#accessibility-live-region")?.textContent, { timeout: 5000 });
      expect(await page.evaluate(() => (window as unknown as { speech: string[] }).speech))
        .toEqual(["1 incident hidden at this zoom"]);
      const result = await page.evaluate(() => {
        const r = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return ["#hidden-incidents-text", "#accessibility-live-region", ".hidden-incidents-line"].map(s =>
          r.querySelector(s)?.textContent?.replaceAll("\u00a0", " ") ?? null);
      });
      expect(result).toEqual(["1 incident hidden at this zoom", "1 incident hidden at this zoom", null]);
      expect(external).toEqual([]);
    } finally { await page.close(); }
  });

  it("announces once, reveals by keyboard, retains locale focus, and resets when the limit changes", async () => {
    const id = "geo_location.hidden";
    const config = { type: "custom:abc-emergency-map-card", entities: [id], tile_provider: "none",
      auto_fit: false, default_zoom: 8, marker_min_zoom: 12 };
    const { page, external } = await openCard(config, 1, { width: 360, height: 720 }, {
      [id]: entityState(id, "Synthetic warning", -33.5, 150.5, { alert_level: "severe" }),
    });
    try {
      const root = "abc-emergency-map-card >>> ";
      const sel = root + ".hidden-incidents-toggle";
      await page.waitForSelector(sel);
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector("#accessibility-live-region")?.textContent?.includes("hidden at this"));
      const before = await page.evaluate(() => {
        const r = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const strip = r.querySelector(".hidden-incidents")!, legend = r.querySelector(".level-legend")!;
        (r.querySelector(".level-legend summary") as HTMLElement).focus();
        return { line: r.querySelector(".hidden-incidents-line")?.getAttribute("aria-hidden"),
          order: !!(strip.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING) };
      });
      expect(before).toEqual({ line: "true", order: true });
      await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      await page.keyboard.up("Shift");
      const changeCues = () => page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelectorAll(".incident-change-chip, .incident-change-overlay > *").length);
      expect(await changeCues()).toBe(0);
      const button = await page.waitForSelector(sel);
      expect(await button!.evaluate(el => el.matches(":focus-visible"))).toBe(true);
      await page.keyboard.press("Enter");
      await page.waitForSelector(root + ".entity-marker:not(.zoom-hidden)");
      expect(await changeCues()).toBe(0);
      expect(await button!.evaluate(el => [el.textContent, el.matches(":focus")])).toEqual(["Hide", true]);
      await page.evaluate(() => {
        const c = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & { hass: Record<string, unknown> };
        c.hass = { ...c.hass, locale: { language: "fr" } };
      });
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector(".hidden-incidents-toggle")?.textContent === "Masquer");
      expect(await button!.evaluate(el => el.matches(":focus"))).toBe(true);
      await page.evaluate(config => {
        const c = document.querySelector("abc-emergency-map-card") as HTMLElement & { setConfig(c: unknown): void };
        c.setConfig({ ...config, marker_min_zoom: 13 });
      }, config);
      await page.waitForSelector(root + ".entity-marker.zoom-hidden", { visible: false });
      expect(await button!.evaluate(el => [el.textContent, el.matches(":focus")])).toEqual(["Afficher", true]);
      expect(await changeCues()).toBe(0);
      expect(external).toEqual([]);
    } finally { await page.close(); }
  });
});

describe("browser contract: drawn warning area symbols (#362)", () => {
  it("selects the exact overlapping area, recovers a hidden glyph and respects map controls and forced colors", async () => {
    const scale = 256 * 2 ** 10;
    const point = (x: number, y: number) => [150 + x * 360 / scale,
      Math.atan(Math.sinh(Math.asinh(Math.tan(-33 * Math.PI / 180)) - y * 2 * Math.PI / scale)) * 180 / Math.PI];
    const area = (name: string, level: string, x: number, y: number, size: number) => {
      const id = `geo_location.${name}`;
      return entityState(id, name, -33, 150, { alert_level: level, geojson: { type: "Polygon", coordinates: [[
        point(x,y), point(x+size,y), point(x+size,y+size), point(x,y+size), point(x,y),
      ]] } });
    };
    const entities = [area("cedar", "extreme", -110, -95, 145), area("lake", "severe", 10, -40, 105),
      ...Array.from({length: 50}, (_,i) => area(`inner_${i}`, "minor", 0, 0, 9))];
    const ring = (x: number,y: number,size: number) => [point(x,y),point(x+size,y),point(x+size,y+size),point(x,y+size),point(x,y)];
    entities.push(
      entityState("geo_location.hole", "Outside hole", -33,150,{ geojson:{type:"Polygon",coordinates:[ring(-900,-900,1800),ring(-500,-500,1000).reverse()]} }),
      entityState("geo_location.gap", "Across gap", -33,150,{ geojson:{type:"MultiPolygon",coordinates:[[ring(-900,-200,200)],[ring(700,-200,200)]]} }),
    );
    const states = Object.fromEntries(entities.map(entity => [entity.entity_id, entity]));
    const {page, external} = await openCard({ type: "custom:abc-emergency-map-card", entities: Object.keys(states),
      tile_provider: "none", auto_fit: false, default_zoom: 10, fit_excluded_event_types: ["rain"],
    }, entities.length, {width:390,height:800,hasTouch:true}, states);
    try {
      const map = async (zoom: number, lat = -33) => page.evaluate(({zoom,lat}) => {
        const host = document.querySelector("abc-emergency-map-card") as unknown as { _map: {setView(center:number[],zoom:number, options:object):void} };
        host._map.setView([lat,150],zoom,{animate:false});
      }, {zoom,lat});
      const layoutStart = Date.now();
      await map(10);
      const root = "abc-emergency-map-card >>> ";
      const read = () => page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return { hidden: root.querySelector<HTMLButtonElement>(".area-level-row[data-area-level*='inner_']")?.dataset.areaLevel,
          badges: root.querySelectorAll(".area-level-badge").length,
          layoutMs: Number(root.querySelector<HTMLElement>(".area-level-overlay")?.dataset.layoutMs),
          invisibleCount: root.querySelectorAll('[data-area-level="geo_location.hole"], [data-area-level="geo_location.gap"]').length,
          selected: root.querySelector<HTMLButtonElement>(".area-level-badge[aria-pressed=true]")?.dataset.areaLevel,
          outlines: root.querySelectorAll(".area-level-selected").length,
          clearance: Array.from(root.querySelectorAll(".area-level-badge"), b => {
            const r = b.getBoundingClientRect();
            return Array.from(root.querySelectorAll(".leaflet-control")).every(c => {
              const k = c.getBoundingClientRect();
              return r.right <= k.left || r.left >= k.right || r.bottom <= k.top || r.top >= k.bottom || k.width === 0 || k.height === 0;
            });
          }).every(Boolean),
        };
      });
      await page.waitForSelector(root + ".area-level-row");
      expect(Date.now() - layoutStart).toBeLessThan(4000);
      const before = await read();
      expect(before.clearance).toBe(true);
      expect(before.invisibleCount).toBe(0);
      expect(before.layoutMs).toBeGreaterThan(0);
      expect(before.layoutMs).toBeLessThan(250);
      await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const badge = root.querySelector<HTMLButtonElement>('.area-level-badge[data-area-level="geo_location.cedar"]')!;
        badge.focus();
        const map = root.querySelector(".map-container")!;
        const cover = document.createElement("div");
        cover.className = "leaflet-control area-test-cover";
        cover.style.cssText = "position:absolute;inset:0";
        map.append(cover);
        (root.host as unknown as {_map:{fire(event:string):void}})._map.fire("resize");
      });
      await page.waitForFunction(() => {
        const active = document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement;
        return active?.matches('.area-level-row[data-area-level="geo_location.cedar"]');
      });
      await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        root.querySelector(".area-test-cover")!.remove();
        (root.host as unknown as {_map:{fire(event:string):void}})._map.fire("resize");
      });
      await page.waitForSelector(root + '.area-level-badge[data-area-level="geo_location.cedar"]');
      expect(before.badges).toBeLessThan(entities.length);
      expect(before.hidden).toBeTruthy();
      await page.tap(root + '.area-level-badge[data-area-level="geo_location.cedar"]');
      await page.waitForSelector(root + '.area-level-badge[data-area-level="geo_location.cedar"][aria-pressed=true]');
      expect((await read()).outlines).toBe(1);
      await page.waitForSelector(root + ".leaflet-popup-close-button");
      await page.click(root + ".leaflet-popup-close-button");
      await new Promise(resolve => setTimeout(resolve, 600));
      await map(10);
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-popup"));
      await page.evaluate(() => (document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".map-container") as HTMLElement).focus());
      // A popup can pan the map and promote the first recovery row to a badge.
      // Traverse into the dense stack, past every possible leader at this anchor,
      // so this contract exercises row-to-row return, not row-to-badge transfer.
      let hidden: string | undefined;
      let rows = 0;
      for (let i = 0; i < 120 && rows < 22; i++) {
        await page.keyboard.press("Tab");
        hidden = await page.evaluate(() => {
          const active = document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement as HTMLElement | null;
          return active?.matches(".area-level-row") ? active.dataset.areaLevel : undefined;
        });
        if (hidden) rows++;
      }
      expect(rows).toBe(22);
      expect(hidden).toBeTruthy();
      if (!hidden) throw Error("Tab did not enter the recovery list");
      const visibleRing = () => page.evaluate(id => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const row = root.activeElement as HTMLElement;
        if (!row?.matches(".area-level-row:focus-visible") || row.dataset.areaLevel !== id) return false;
        const list = root.querySelector<HTMLElement>(".area-level-recovery")!;
        const box = row.getBoundingClientRect(), outer = list.getBoundingClientRect();
        const style = getComputedStyle(row), outline = parseFloat(style.outlineWidth);
        const expansion = outline + parseFloat(style.outlineOffset);
        const contained = (delta: number) => box.left-delta >= outer.left && box.right+delta <= outer.left+list.clientWidth &&
          box.top-delta >= outer.top-.5 && box.bottom+delta <= outer.top+list.clientHeight+.5;
        return outline >= 3 && style.outlineStyle === "solid" && contained(0) && contained(expansion);
      }, hidden);
      expect(await visibleRing()).toBe(true);
      await page.keyboard.press("Enter");
      await page.waitForFunction(id => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector('.leaflet-popup')?.textContent?.includes(id), {}, hidden.split(".")[1]);
      expect(await popupText(page)).toContain(hidden.split(".")[1]);
      await page.waitForSelector(root + ".area-level-selected");
      expect((await read()).outlines).toBe(1);
      await page.waitForSelector(root + `.area-level-row[data-area-level="${hidden}"][aria-pressed=true]`);
      expect(await visibleRing()).toBe(true);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-popup"));
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".area-level-selected"));
      await page.waitForSelector(root + `.area-level-row[data-area-level="${hidden}"][aria-pressed=false]`);
      expect(await visibleRing()).toBe(true);
      await (await page.createCDPSession()).send("Emulation.setEmulatedMedia", {features:[{name:"forced-colors",value:"active"}]});
      expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
      expect(await visibleRing()).toBe(true);
      await map(11, -36);
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".area-level-badge, .area-level-row"));
      await map(10);
      await page.waitForSelector(root + ".area-level-badge");
      expect(external).toEqual([]);
    } finally { await page.close(); }
  });
});

describe("browser contract: a fit never hides an incident (#336)", () => {
  /** Four Advice incidents on one line, 230px wide at zoom 10: no room beside Fit all at 360px. */
  const ROW = Object.fromEntries([-0.5, -0.25, 0.25, 0.5].map((x, index) => {
    const id = `geo_location.row_${index}`;
    return [id, entityState(id, `Row ${index}`, -33, 150 + (x * 230 * 360) / (256 * 2 ** 10), { alert_level: "moderate" })];
  }));

  /** Incidents that a person can see: drawn, opaque and inside the map. */
  const visible = (page: Page) => page.evaluate(() => {
    const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & { _map: { getZoom: () => number } };
    const root = card.shadowRoot!;
    const map = root.querySelector(".map-container")!.getBoundingClientRect();
    const shown = [...root.querySelectorAll<HTMLElement>(".entity-marker, .group-target")].filter((element) => {
      const box = element.getBoundingClientRect();
      return Number(getComputedStyle(element).opacity) > 0.99 && box.left >= map.left && box.right <= map.right && box.top >= map.top && box.bottom <= map.bottom;
    });
    return { pins: shown.length, zoom: card._map.getZoom(), count: root.querySelector(".badge-count")?.textContent };
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

  // Replay the 35 projected warnings from the narrow-card review at zoom 8.
  it.each([360, 390])("keeps the overlapping emergency reachable across locale changes at %i px", async width => {
    const states: Record<string, unknown> = {};
    const scale = 256 * 2 ** 8;
    const add = (name: string, level: string, x: number, y: number, picture = false) => {
      const id = `geo_location.fixture_${name}`;
      const lat = Math.atan(Math.sinh(Math.asinh(Math.tan(-33 * Math.PI / 180)) - y * 2 * Math.PI / scale)) * 180 / Math.PI;
      states[id] = entityState(id, name, lat, 150 + x * 360 / scale, {
        alert_level: level, ...(picture ? { entity_picture: "/camera/front.png" } : {}),
      });
    };
    ["extreme", "severe", "moderate", "minor", "other"].forEach((level, i) => {
      add(`iso_${level}`, level, -70 + i * 50, -70);
      add(`ovl_${level}`, level, -40 + i * 14, -10 + i * 6);
      add(`pic_${level}`, level, 62 + i * 21, 0, true);
      for (let k = 0; k < 4; k++) add(`clu_${level}${k}`, level, -60 + ((i * 37 + k * 53) % 130), 62 + ((i * 29 + k * 17) % 44));
    });
    const { page } = await openCard({
      type: "custom:abc-emergency-map-card", entities: Object.keys(states), auto_fit: false, default_zoom: 8,
      fit_excluded_event_types: ["rain", "bushfire"], tile_provider: "none", marker_min_zoom: 0, show_incident_list: true,
    }, 35, { width, height: 950, hasTouch: true }, states);
    try {
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as { _map: { setView(center: number[], zoom: number, options: object): void } };
        card._map.setView([-33, 150], 8, { animate: false });
      });
      for (const language of ["en", "fr", "en"]) {
        await page.evaluate(lang => {
          const card = document.querySelector("abc-emergency-map-card") as unknown as { hass: { locale: { language: string }; language: string } };
          card.hass = { ...card.hass, language: lang, locale: { language: lang } };
        }, language);
        await settle();
        const hit = await page.evaluate(() => {
          const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
          const emergency = root.querySelector<HTMLElement>('.entity-marker[aria-label*="ovl_extreme"]')!;
          const rect = emergency.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          // The later pins overlap the centre. The upper left of the warning is exposed.
          const marker = root.elementFromPoint(x - 8, y - 14)?.closest(".entity-marker");
          return { clearance: rect.left - root.querySelector(".fit-control")!.getBoundingClientRect().right, marker: marker?.getAttribute("aria-label"), label: root.querySelector<HTMLButtonElement>('[data-fit="local"]')!.innerText };
        });
        expect(hit.label).toBe(language === "fr" ? "Local" : "Fit local");
        expect(hit.marker).toContain("ovl_extreme");
        if (language === "fr") expect(hit.clearance).toBeGreaterThanOrEqual(0);
      }
    } finally {
      await page.close();
    }
  });

  it.each([[360, true], [390, true], [360, false], [390, false]] as const)("keeps the French fit control clear of both markers at %i px (touch: %s)", async (width, hasTouch) => {
    const incidentId = "geo_location.fire";
    const incident = entityState(incidentId, "Fire", -33.5, 150.5, { alert_level: "extreme", event_type: "Bushfire" });
    const { page, external } = await openCard(
      {
        type: "custom:abc-emergency-map-card",
        title: "Contract",
        entities: [incidentId, "geo_location.flood_b"],
        fit_excluded_event_types: ["rain", "bushfire"],
        tile_provider: "none",
        auto_fit: true,
        default_zoom: 10,
      },
      2,
      { width, height: 800, hasTouch },
      { [incidentId]: incident, "geo_location.flood_b": STATES["geo_location.flood_b"] },
    );
    try {
      const inspect = () => page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & { _map: { getCenter: () => { lat: number; lng: number }; getZoom: () => number } };
        const root = card.shadowRoot!;
        const map = root.querySelector(".map-container")!.getBoundingClientRect();
        const fit = root.querySelector<HTMLElement>(".fit-control")!;
        const button = root.querySelector<HTMLButtonElement>('[data-fit="local"]')!;
        const fitRect = fit.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        const hits = Array.from(root.querySelectorAll<HTMLElement>(".leaflet-marker-icon.entity-marker"), marker => {
          const pin = marker.firstElementChild!.getBoundingClientRect();
          const target = root.elementFromPoint(pin.left + pin.width / 2, pin.top + pin.height / 2);
          return marker.contains(target) && pin.left >= map.left && pin.right <= map.right && pin.top >= map.top && pin.bottom <= map.bottom &&
            (pin.right <= fitRect.left || pin.left >= fitRect.right || pin.bottom <= fitRect.top || pin.top >= fitRect.bottom);
        });
        return {
          hits,
           contained: Array.from(fit.querySelectorAll("button"), control => control.scrollWidth <= control.clientWidth && control.scrollHeight <= control.clientHeight),
           widths: Array.from(fit.querySelectorAll("button"), control => control.getBoundingClientRect().width),
          map: { left: map.left, right: map.right },
          fit: { left: fitRect.left, right: fitRect.right, width: fitRect.width },
          button: { width: buttonRect.width, height: buttonRect.height, text: button.innerText, title: button.title, aria: button.getAttribute("aria-label") },
        };
      });
      await settle();
      const english = await inspect();
      expect(english.fit.left).toBeGreaterThanOrEqual(english.map.left);
      expect(english.fit.right).toBeLessThanOrEqual(english.map.right);
      expect(english.contained.every(Boolean)).toBe(true);
      expect(english.hits).toEqual([true, true]);
      expect(english.button.title).toBe("Types excluded from local fit: rain, bushfire. This setting does not hide incidents.");

      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as { hass: { locale: { language: string }; [key: string]: unknown } };
        card.hass = { ...card.hass, locale: { ...card.hass.locale, language: "fr" } };
      });
      await page.waitForFunction(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return root.querySelector<HTMLButtonElement>('[data-fit="local"]')?.title.includes("pluie, feu de forêt") ?? false;
      });
      await settle();
      const french = await inspect();
      expect(french.fit.left).toBeGreaterThanOrEqual(french.map.left);
      expect(french.fit.right).toBeLessThanOrEqual(french.map.right);
       expect(french.contained.every(Boolean)).toBe(true);
       expect(french.widths[0]).toBe(french.widths[1]);
      expect(french.hits).toEqual([true, true]);
      expect(french.button.width).toBeLessThanOrEqual(176);
      expect(french.button.height).toBeGreaterThanOrEqual(44);
      expect(french.button.text).toBe("Local");
      expect(french.button.title).toBe("Types exclus du cadrage local\u00a0: pluie, feu de forêt. Ce réglage ne masque pas les incidents.");
      expect(french.button.aria).toBe(`Cadrer la vue locale. ${french.button.title}`);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });

  for (const grouped of [false, true]) {
    it.each([[undefined, 9, 4], [0, 9, 4], [9, 9, 4], [9.5, 10, 4], [10, 10, 4], [10.5, 10, 0], [11, 10, 0]])(
      `shows what the plain fit shows, with marker_min_zoom %s (grouped: ${grouped})`, async (markerMinZoom, zoom, pins) => {
        const { page, external } = await openCard(
          {
            type: "custom:abc-emergency-map-card", title: "Contract", entities: Object.keys(ROW), tile_provider: "none", group_markers: grouped,
            ...(markerMinZoom === undefined ? {} : { marker_min_zoom: markerMinZoom }),
          },
          grouped ? pins : 4,
          { width: 360, height: 800 },
          ROW,
          (p) => p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]),
        );
        try {
          expect(await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".map-container")!.clientWidth)).toBeLessThanOrEqual(360);
          await settle();
          const fitted = await visible(page);
          await page.evaluate((positions: [number, number][]) => {
            const card = document.querySelector("abc-emergency-map-card") as unknown as {
              _map: { fitBounds: (b: [number, number][], o: object) => void };
            };
            card._map.fitBounds(positions, { padding: [50, 50], maxZoom: 17, animate: false });
          }, Object.values(ROW).map((state) => {
            const { latitude, longitude } = state.attributes as { latitude: number; longitude: number };
            return [latitude, longitude] as [number, number];
          }));
          await settle();
          const plain = await visible(page);
          expect(plain).toEqual({ pins, zoom: 10, count: "4" });
          expect(fitted).toEqual({ pins, zoom, count: "4" });
          expect(external).toEqual([]);
        } finally {
          await page.close();
        }
      });
  }
});

describe("browser contract: the incident count is readable on every theme (#336)", () => {
  type Theme = Record<string, string>;
  const LIGHT: Theme = { "--primary-text-color": "#141414", "--card-background-color": "#ffffff" };
  const DARK: Theme = { "--primary-text-color": "#e1e1e1", "--card-background-color": "#1c1c1c" };
  const background = (value: string): Theme => ({ "--card-background-color": value, "--ha-card-background": value });
  const THEMES: [string, boolean, Theme][] = [
    ["default light", false, LIGHT],
    ["default dark", true, DARK],
    ["no theme variables, light", false, {}],
    ["no theme variables, dark", true, {}],
    ["transparent card, light", false, { ...LIGHT, ...background("rgba(0, 0, 0, 0)") }],
    ["transparent card, dark", true, { ...DARK, ...background("transparent") }],
    ["glass card, light", false, { ...LIGHT, ...background("rgba(255, 255, 255, 0.4)") }],
    ["glass card, dark", true, { ...DARK, ...background("rgba(30, 30, 30, 0.35)") }],
    ["coloured card, light", false, { "--primary-text-color": "#0b3d2e", ...background("#8fd3b6") }],
    ["coloured card, dark", true, { "--primary-text-color": "#ffd9a0", ...background("#7a3b10") }],
    ["image card, light", false, { ...LIGHT, ...background("url(/camera/front.png)") }],
    ["image card, dark", true, { ...DARK, ...background("url(/camera/front.png)") }],
    ["semi-transparent text, light", false, { ...LIGHT, "--primary-text-color": "rgba(0, 0, 0, 0.87)" }],
    ["semi-transparent text, dark", true, { ...DARK, "--primary-text-color": "rgba(255, 255, 255, 0.6)" }],
    ["mid grey text", false, { ...LIGHT, "--primary-text-color": "#808080" }],
    ["dark class on a light theme", true, LIGHT],
  ];
  /** Values that are not a colour, and keywords that take their colour from elsewhere. */
  const NO_COLOUR = ["#2121212", "rgb(33,33,33", '"#212121"', "currentColor", "inherit", "initial", "unset", "revert", " ", "none", "url(/camera/front.png)"];
  const FORMATS = [
    "transparent", "rebeccapurple", "hsl(200 60% 45%)", "hsl(48 100% 50% / 0.4)", "color-mix(in srgb, #123456 78%, white)", "color-mix(in srgb, currentColor 50%, orange)",
    "color(display-p3 1 0.2 0.1)", "color(display-p3 0 1 0)", "oklch(0.62 0.2 30)", "oklch(0.55 none none)", "light-dark(#141414, #e1e1e1)", "CanvasText",
  ];

  /** Composited colours of the badge, and the lowest WCAG contrast of its two texts. */
  const readBadge = (page: Page) => page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (...layers: string[]) => {
      context.clearRect(0, 0, 1, 1);
      for (const layer of layers) {
        context.fillStyle = layer;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: number[], b: number[]) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (high! + 0.05) / (low! + 0.05);
    };
    const badge = getComputedStyle(root.querySelector(".incident-badge")!);
    const fill = paint(badge.backgroundColor);
    const text = (selector: string) => {
      const style = getComputedStyle(root.querySelector(selector)!);
      context.globalAlpha = 1;
      const own = paint(style.color);
      const alpha = (own[3]! / 255) * Number(style.opacity);
      const seen = [0, 1, 2].map((i) => own[i]! * alpha + fill[i]! * (1 - alpha));
      return { rgb: seen.map(Math.round), contrast: contrast(seen, fill) };
    };
    const line = (colour: string) => contrast(paint(`rgb(${fill.slice(0, 3).join(",")})`, colour), fill);
    return {
      fill, count: text(".badge-count"), fresh: text(".badge-new"), outline: badge.outlineStyle, outlineColor: paint(badge.outlineColor),
      outlineContrast: line(badge.outlineColor), dividerContrast: line(getComputedStyle(root.querySelector(".badge-new")!).borderLeftColor),
    };
  });

  const setTheme = (page: Page, theme: Theme) => page.evaluate((variables: Theme) => {
    document.documentElement.removeAttribute("style");
    for (const [name, value] of Object.entries(variables)) document.documentElement.style.setProperty(name, value);
  }, theme);

  /** A card wide enough for the "new" part, with one incident that arrived after the first draw. */
  async function openWithNew(dark: boolean, tiles: boolean): Promise<Page> {
    const states = { "geo_location.fire_a": STATES["geo_location.fire_a"] };
    const { page } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a", "geo_location.flood_b"], dark_mode: dark ? "dark" : "light", ...(tiles ? {} : { tile_provider: "none" }) },
      1, { width: 800, height: 700 }, states,
    );
    await page.evaluate((added: unknown) => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as { hass: { states: Record<string, unknown> }; _updateMapData: () => void };
      card.hass = { ...card.hass, states: { ...card.hass.states, "geo_location.flood_b": added } };
      card._updateMapData();
    }, STATES["geo_location.flood_b"]);
    await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".badge-new")?.textContent === "+1 new");
    return page;
  }

  for (const tiles of [false, true]) {
    it.each([false, true])(`has an opaque fill and 4.5:1 text in every theme (tiles: ${tiles}, dark: %s)`, async (dark) => {
      const page = await openWithNew(dark, tiles);
      try {
        const poor: string[] = [];
        for (const [name, , theme] of THEMES.filter(([, isDark]) => isDark === dark)) {
          await setTheme(page, theme);
          const seen = await readBadge(page);
          if (seen.fill[3] !== 255 || seen.count.contrast < 4.5 || seen.fresh.contrast < 4.5) poor.push(`${name}: ${JSON.stringify(seen)}`);
          expect(seen.outline).toBe(tiles ? "solid" : "none");
          if (tiles) expect(seen.outlineColor[3]).toBe(255);
        }
        expect(poor).toEqual([]);
      } finally {
        await page.close();
      }
    });
  }

  for (const tiles of [false, true]) {
    it.each([false, true])(`stays readable when the theme text colour is not a colour, and in every colour format (tiles: ${tiles}, dark: %s)`, async (dark) => {
      const page = await openWithNew(dark, tiles);
      try {
        const poor: string[] = [];
        // The page text colour matters: an invalid colour falls back to it.
        for (const inherited of ["#141414", "#e1e1e1", "#808080", "transparent"]) {
          for (const value of [...NO_COLOUR, ...FORMATS]) {
            await setTheme(page, { ...(dark ? DARK : LIGHT), "color": inherited, "--primary-text-color": value });
            const seen = await readBadge(page);
            const lowest = Math.min(seen.count.contrast, seen.fresh.contrast, seen.dividerContrast, tiles ? seen.outlineContrast : Infinity);
            if (seen.fill[3] !== 255 || lowest < 4.5) poor.push(`${value} on ${inherited}: ${JSON.stringify(seen)}`);
          }
        }
        expect(poor).toEqual([]);
      } finally {
        await page.close();
      }
    });
  }

  it("keeps its high-contrast border when the theme text colour is not a colour", async () => {
    const page = await openWithNew(false, false);
    try {
      await page.emulateMediaFeatures([{ name: "prefers-contrast", value: "more" }]);
      for (const value of ["#141414", ...NO_COLOUR]) {
        await setTheme(page, { ...LIGHT, "--primary-text-color": value });
        expect(await page.evaluate(() => getComputedStyle(document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".incident-badge")!).borderTopWidth), value).toBe("2px");
      }
    } finally {
      await page.close();
    }
  });

  it("stays readable on any fill colour", async () => {
    const page = await openWithNew(false, false);
    try {
      const poor: string[] = [];
      const steps = ["00", "55", "80", "aa", "ff"];
      const fills = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));
      for (let grey = 96; grey <= 160; grey += 4) fills.push(`rgb(${grey}, ${grey}, ${grey})`);
      for (const fill of fills) {
        await setTheme(page, { "--primary-text-color": fill });
        const { count, fresh } = await readBadge(page);
        if (count.contrast < 4.5 || fresh.contrast < 4.5) poor.push(`${fill}: ${count.contrast.toFixed(2)} ${fresh.contrast.toFixed(2)}`);
      }
      expect(poor).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it.each([
    [false, LIGHT, [20, 20, 20, 255], [255, 255, 255]],
    [true, DARK, [225, 225, 225, 255], [28, 28, 28]],
  ] as const)("keeps the approved colours in the default themes, also without relative colours (dark: %s)", async (dark, theme, fill, count) => {
    const page = await openWithNew(dark, false);
    try {
      await setTheme(page, theme);
      expect(await readBadge(page)).toMatchObject({ fill, count: { rgb: count } });
      // Older browsers skip the @supports block.
      const removed = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        let rules = 0;
        for (const sheet of [...root.adoptedStyleSheets, ...root.styleSheets]) {
          for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
            if (sheet.cssRules[i] instanceof CSSSupportsRule) { sheet.deleteRule(i); rules++; }
          }
        }
        return rules;
      });
      expect(removed).toBeGreaterThan(0);
      for (const variables of [theme, { ...theme, ...background("transparent"), "--primary-text-color": "rgba(128, 128, 128, 0.5)" }, ...NO_COLOUR.map((value) => ({ ...theme, "--primary-text-color": value }))]) {
        await setTheme(page, variables);
        const old = await readBadge(page);
        expect(old).toMatchObject({ fill, count: { rgb: count } });
        expect(old.fresh.contrast).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: a picture marker keeps its edge with an invalid warning colour (#336)", () => {
  it.each(["none", "custom"])("draws the edge, the level band and the shadow (tiles: %s)", async (tiles) => {
    const shadows: string[] = [];
    for (const colour of ["#ffcc00", "#2121212", "currentColor"]) {
      const alert_colors = { extreme: colour, severe: colour, moderate: colour, minor: colour };
      const { page } = await openCard(
        { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"], alert_colors, ...(tiles === "none" ? { tile_provider: "none" } : {}) },
        1, undefined, { "geo_location.fire_a": STATES["geo_location.fire_a"] },
      );
      try {
        shadows.push(await page.evaluate(() => getComputedStyle(document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".incident-pin-picture")!).boxShadow));
      } finally {
        await page.close();
      }
    }
    expect(shadows[0]).toContain("rgb(255, 204, 0)");
    const layers = (shadow: string) => shadow.split(/,(?![^(]*\))/).length;
    expect(shadows.map(layers)).toEqual(Array(3).fill(tiles === "none" ? 3 : 4));
  });
});

describe("browser contract: the size threshold is readable on every theme (#336)", () => {
  it.each([
    ["the default light theme", {}],
    // Themes from before Home Assistant had dark modes keep the light field fill and its dark ink.
    ["a dark theme with light fields", { "--primary-text-color": "#ffffff", "--secondary-text-color": "#cccccc", "--card-background-color": "#1c1c1c" }],
  ])("shows its value and placeholder in %s", async (_name, theme) => {
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"], tile_provider: "none" }, 1);
    try {
      const seen = await page.evaluate(async (variables: Record<string, string>) => {
        const all = {
          "--primary-text-color": "#141414", "--secondary-text-color": "#5e5e5e",
          "--mdc-text-field-fill-color": "rgb(245, 245, 245)", "--mdc-text-field-ink-color": "rgba(0, 0, 0, 0.87)", "--mdc-text-field-label-ink-color": "rgba(0, 0, 0, 0.6)",
          ...variables,
        };
        for (const [name, value] of Object.entries(all)) document.documentElement.style.setProperty(name, value);
        const card = document.querySelector("abc-emergency-map-card") as unknown as { hass: unknown; constructor: { getConfigElement: () => HTMLElement } };
        const loader = card.constructor.getConfigElement() as HTMLElement & { hass: unknown; setConfig: (c: unknown) => void };
        loader.setConfig({ type: "custom:abc-emergency-map-card" });
        loader.hass = card.hass;
        document.body.appendChild(loader);
        const find = (root: ParentNode): Element | undefined => {
          for (const element of root.querySelectorAll("*")) {
            if (element.matches("#marker_polygon_threshold")) return element;
            const inside = element.shadowRoot && find(element.shadowRoot);
            if (inside) return inside;
          }
          return undefined;
        };
        let field: Element | undefined;
        for (let i = 0; i < 100 && !field; i++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          field = find(document);
        }
        // Not colours: the line and the focus outline must not disappear.
        for (const name of ["--mdc-text-field-idle-line-color", "--primary-color"]) document.documentElement.style.setProperty(name, "#2121212");
        (field as HTMLElement).focus();
        const edge = getComputedStyle(field!.closest(".native-field")!, "::after");
        const invalid = { line: edge.borderBottomWidth, outline: edge.outlineStyle };
        return { invalid, fill: getComputedStyle(field!).backgroundColor, ink: getComputedStyle(field!).color, placeholder: getComputedStyle(field!, "::placeholder").color };
      }, theme);
      expect(seen.invalid).toEqual({ line: "2px", outline: "solid" });
      const parts = (colour: string) => colour.match(/[\d.]+/g)!.map(Number);
      const luminance = (rgb: number[]) => rgb.slice(0, 3)
        .map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
        .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i]!, 0);
      const fill = parts(seen.fill);
      for (const colour of [seen.ink, seen.placeholder]) {
        const [r, g, b, alpha = 1] = parts(colour);
        const [high, low] = [luminance([r!, g!, b!].map((v, i) => v * alpha + fill[i]! * (1 - alpha))), luminance(fill)].sort((x, y) => y - x);
        expect((high! + 0.05) / (low! + 0.05), JSON.stringify(seen)).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await page.close();
    }
  });
});

describe("browser contract: reduced motion (#348)", () => {
  type Motion = { moved: number; panAnimating: boolean; zoom: number };

  /** Presses a key on the focused map and reports the camera in the same task. */
  async function press(page: Page, key: "ArrowRight" | "+"): Promise<Motion> {
    await page.evaluate(() => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
        _map: { _stop: () => void; _getMapPanePos: () => { x: number }; getZoom: () => number; getContainer: () => HTMLElement };
      };
      const map = card._map;
      const container = map.getContainer();
      container.focus({ preventScroll: true });
      const x = map._getMapPanePos().x;
      container.addEventListener("keydown", () => {
        queueMicrotask(() => {
          (window as unknown as { __motion: unknown }).__motion = {
            moved: Math.round(x - map._getMapPanePos().x),
            panAnimating: !!card.shadowRoot!.querySelector(".leaflet-pan-anim"),
            zoom: map.getZoom(),
          };
        });
      }, { once: true });
    });
    await page.keyboard.press(key);
    return page.evaluate(() => (window as unknown as { __motion: Motion }).__motion);
  }

  async function hover(page: Page): Promise<{ scale: string; transition: string; tile: string }> {
    await page.mouse.move(0, 0);
    const box = await page.evaluate(() => {
      const icon = document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".entity-marker > div")!;
      const r = icon.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(box.x, box.y);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const style = getComputedStyle(root.querySelector(".entity-marker > div")!);
      return {
        scale: style.transform,
        transition: style.transitionDuration,
        tile: getComputedStyle(root.querySelector(".leaflet-tile-loaded")!).opacity,
      };
    });
  }

  /** Waits until the camera holds still. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 800));
  }

  it("moves at once without hover scale, and follows the setting live", async () => {
    const motion = (value: "reduce" | "no-preference") => [{ name: "prefers-reduced-motion", value }];
    const { page, external } = await openCard(
      { type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"], default_zoom: 10 },
      1,
      undefined,
      STATES,
      (p) => p.emulateMediaFeatures(motion("reduce")),
    );
    try {
      await settle();
      expect(await hover(page)).toEqual({ scale: "none", transition: "0s", tile: "1" });
      expect(await press(page, "ArrowRight")).toMatchObject({ moved: 100, panAnimating: false });
      await settle();
      // The new level is there at once.
      expect(await press(page, "+")).toMatchObject({ zoom: 11 });

      // The setting is turned off while the card is on screen.
      await page.emulateMediaFeatures(motion("no-preference"));
      await settle();
      const hovered = await hover(page);
      expect(hovered.scale).toBe("matrix(1.1, 0, 0, 1.1, 0, 0)");
      expect(hovered.transition).toBe("0.2s");
      const pan = await press(page, "ArrowRight");
      expect(pan.panAnimating).toBe(true);
      expect(pan.moved).toBeLessThan(100);
      await settle();
      // An animated zoom keeps the old level until it ends.
      expect(await press(page, "+")).toMatchObject({ zoom: 11 });
      await settle();
      expect(await page.evaluate(() => (document.querySelector("abc-emergency-map-card") as unknown as { _map: { getZoom: () => number } })._map.getZoom())).toBe(12);

      // And on again.
      await page.emulateMediaFeatures(motion("reduce"));
      expect(await press(page, "ArrowRight")).toMatchObject({ moved: 100, panAnimating: false });
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

describe("editor preview close during animated zoom (#360)", () => {
  it.each([false, true])("runs the real Leaflet fallback with preview removed: %s", async (remove) => {
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", tile_provider: "none",
      entities: ["geo_location.fire_a"], default_zoom: 10, auto_fit: false }, 1, undefined, STATES,
    (p) => p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    try {
      const result = await page.evaluate(async (remove) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & {
          _map?: import("leaflet").Map & { _animatingZoom?: boolean; _mapPane?: HTMLElement };
        };
        const map = card._map!;
        // Disable CSS transitionend, not Leaflet's animated zoom. Hold only its
        // 250ms fallback until after real unload (or keep the preview attached).
        const style = document.createElement("style");
        style.textContent = ".leaflet-zoom-animated { transition: none !important; }";
        card.shadowRoot!.append(style);
        let release: (() => void) | undefined;
        const browserWindow: Window = window;
        const timer = browserWindow.setTimeout;
        const queued = new Promise<boolean>((resolve) => {
          const deadline = timer(() => resolve(false), 2000);
          map.once("zoomanim", () => {
            browserWindow.setTimeout = (handler: TimerHandler, delay?: number, ...args: unknown[]) => {
              if (delay !== 250 || typeof handler !== "function") return timer(handler, delay, ...args);
              return timer(() => {
                release = () => timer(handler, 0, ...args);
                window.clearTimeout(deadline);
                resolve(true);
              }, 0);
            };
            queueMicrotask(() => { browserWindow.setTimeout = timer; });
          });
        });
        const zoom = map.getZoom() + 1;
        map.setZoom(zoom, { animate: true });
        const started = await queued;
        const wasAnimating = map._animatingZoom;
        const late: string[] = [];
        map.on("zoom move zoomend moveend", (event) => late.push(event.type));
        let unloaded = false;
        if (remove) {
          const unload = new Promise<void>((resolve) => map.once("unload", () => { unloaded = true; resolve(); }));
          card.remove();
          await unload;
        }
        const paneBeforeFallback = !!map._mapPane;
        const cardMapBeforeFallback = !!card._map;
        release?.();
        // Posted after the released callback; an uncaught exception is also
        // recorded by pageerror without changing Leaflet's callback.
        await new Promise<void>((resolve) => timer(resolve, 0));
        return { started, wasAnimating, unloaded, paneBeforeFallback, cardMapBeforeFallback, late, zoom: map.getZoom(), expectedZoom: zoom };
      }, remove);
      expect(result).toMatchObject({ started: true, wasAnimating: true, unloaded: remove,
        paneBeforeFallback: !remove, cardMapBeforeFallback: !remove,
        late: remove ? [] : ["zoom", "move", "zoomend", "moveend"], zoom: result.expectedZoom });
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  });
});

describe("static incident changes (#363)", () => {
  it("redraws and marks fallback geometry when preferred geojson is malformed", async () => {
    const id = "geo_location.polygon";
    const shape = (east: number) => ({ type: "Polygon", coordinates: [[[150.28, -33.69], [east, -33.69], [east, -33.73], [150.28, -33.73], [150.28, -33.69]]] });
    const fixture = (east: number) => ({ [id]: entityState(id, "Fallback area", -33.71, 150.305, { geojson: {}, geometry: shape(east) }) });
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", tile_provider: "none", entities: [id],
      animations_enabled: false, geometry_transitions: false, animation_duration: 4000, auto_fit: false, default_zoom: 11,
    }, 1, { width: 800, height: 650 }, fixture(150.33));
    try {
      const read = () => page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return { path: root.querySelector("path.leaflet-interactive")?.getAttribute("d"), pin: !!root.querySelector(".entity-marker"),
          status: root.querySelector('.incident-change-chip[data-change="updated"]')?.textContent };
      });
      await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as {
          _map: { setView(c: number[], zoom: number, options: object): void };
        };
        card._map.setView([-33.71, 150.305], 11, { animate: false });
      });
      const before = await read();
      expect(before.path).toMatch(/^M/);
      expect(before.pin).toBe(false);
      await page.evaluate((states) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as {
          hass: { states: Record<string, unknown> }; _updateMapData(): void;
        };
        card.hass = { ...card.hass, states };
        card._updateMapData();
      }, fixture(150.39));
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector('.incident-change-chip[data-change="updated"]'));
      const after = await read();
      expect(after.path).toMatch(/^M/);
      expect(after.path).not.toBe(before.path);
      expect(after).toMatchObject({ pin: false, status: "↻ Updated" });
    } finally { await page.close(); }
  });

  it("marks visible multipolygon islands and clipped areas after popup-only updates", async () => {
    const ids = ["geo_location.islands", "geo_location.clipped"];
    const { page } = await openCard({ type: "custom:abc-emergency-map-card", tile_provider: "none",
      animations_enabled: false, animation_duration: 4000, entities: ["geo_location.fire_a", ...ids], default_zoom: 11, auto_fit: false,
    }, 1, { width: 800, height: 650 }, { "geo_location.fire_a": STATES["geo_location.fire_a"] });
    try {
      await page.evaluate((ids) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as {
          hass: { states: Record<string, { attributes: Record<string, unknown> }> }; _updateMapData: () => void;
          _map: { getSize(): { x: number; y: number }; containerPointToLatLng(p: number[]): { lat: number; lng: number } };
        };
        const map = card._map;
        const { x, y } = map.getSize();
        const rect = (cx: number, cy: number, w: number, h: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([dx, dy]) => {
          const p = map.containerPointToLatLng([cx + dx * w / 2, cy + dy * h / 2]);
          return [p.lng, p.lat];
        });
        const shapes = [
          { type: "MultiPolygon", coordinates: [[rect(x / 2 - 140, y / 3, 110, 90)], [rect(x / 2 + 140, y / 3, 110, 90)]] },
          { type: "Polygon", coordinates: [rect(-100, y * 0.72, 600, 90)] },
        ];
        const update = (edited: boolean) => {
          const source = card.hass.states["geo_location.fire_a"];
          const states = { "geo_location.fire_a": source, ...Object.fromEntries(ids.map((id, index) => [id, {
            ...source, entity_id: id, attributes: { ...source.attributes, friendly_name: id, geojson: shapes[index],
              ...(edited ? index ? { agency: "Changed" } : { external_link: "https://example.org/change" } : {}),
            },
          }])) };
          card.hass = { ...card.hass, states };
          card._updateMapData();
        };
        update(false);
        update(true);
      }, ids);
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelectorAll('.incident-change-chip[data-change="updated"]').length === 2, { timeout: 5000 });
      expect(await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const view = root.querySelector(".map-container")!.getBoundingClientRect();
        return [...root.querySelectorAll(".incident-change-chip")].map((el) => {
          const r = el.getBoundingClientRect();
          const dx = (r.left + r.right) / 2 - view.left;
          const dy = (r.top + r.bottom) / 2 - view.top;
          return dy < view.height / 2 ? Math.abs(Math.abs(dx - view.width / 2) - 140) < 55 : dx > 0 && dx < 200;
        });
      })).toEqual([true, true]);
    } finally { await page.close(); }
  });

  it.each([false, true])("shows localized point and area changes, reduced-motion setting: %s", async (reduce) => {
    const id = "geo_location.new_area";
    const polygon = (lng: number) => ({ type: "Polygon", coordinates: [[[lng - 0.045, -33.48], [lng + 0.045, -33.48],
      [lng + 0.045, -33.57], [lng - 0.045, -33.57], [lng - 0.045, -33.48]]] });
    const before = {
      "geo_location.fire_a": entityState("geo_location.fire_a", "Fire A", -33.45, 150.5),
      "geo_location.polygon": entityState("geo_location.polygon", "Old area", -33.525, 150.38, { geojson: polygon(150.38) }),
    };
    const after = {
      "geo_location.fire_a": entityState("geo_location.fire_a", "Fire A", -33.45, 150.5, { alert_text: "Changed point" }),
      "geo_location.polygon": entityState("geo_location.polygon", "Old area", -33.525, 150.38, { geojson: polygon(150.38), alert_text: "Changed area" }),
      [id]: entityState(id, "New area", -33.525, 150.61, { geojson: polygon(150.61) }),
      "geo_location.new_pin": entityState("geo_location.new_pin", "New pin", -33.60, 150.5),
    };
    const { page, external } = await openCard({ type: "custom:abc-emergency-map-card", tile_provider: "none",
      animations_enabled: reduce, animation_duration: 1500, entities: Object.keys(after), default_zoom: 11, auto_fit: false,
    }, 2, { width: 800, height: 650 }, before,
    (p) => p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }]), reduce ? "fr" : "en");
    try {
      const marks = () => page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return [...root.querySelectorAll(".incident-change-chip")].map((el) => el.textContent);
      });
      expect(await marks()).toEqual([]);
      await page.evaluate((states: Record<string, unknown>) => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as {
          hass: { states: Record<string, unknown> }; _updateMapData: () => void;
          _map: { setView: (point: number[], zoom: number, options: object) => void };
        };
        card._map.setView([-33.525, 150.5], 11, { animate: false });
        card.hass = { ...card.hass, states };
        card._updateMapData();
      }, after);
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelectorAll(".incident-change-chip").length === 4, { timeout: 4000 });
      expect((await marks()).sort()).toEqual((reduce
        ? ["+ Nouveau", "+ Nouveau", "↻ Mis à jour", "↻ Mis à jour"]
        : ["+ New", "+ New", "↻ Updated", "↻ Updated"]).sort());
      expect(await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        return [...root.querySelectorAll<HTMLElement>(".entity-marker, .incident-keyboard-opener")].map((el) => ({
          status: root.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent,
          symbol: el.classList.contains("entity-marker") && !!el.querySelector("svg"), tabIndex: el.tabIndex,
        }));
      })).toEqual(expect.arrayContaining([
        { status: `New area: ${reduce ? "Nouveau" : "New"}`, symbol: false, tabIndex: 0 },
        { status: `Old area: ${reduce ? "Mis à jour" : "Updated"}`, symbol: false, tabIndex: 0 },
        { status: `Fire A: ${reduce ? "Mis à jour" : "Updated"}`, symbol: true, tabIndex: 0 },
        { status: `New pin: ${reduce ? "Nouveau" : "New"}`, symbol: true, tabIndex: 0 },
      ]));
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector<HTMLElement>(".incident-keyboard-opener")!.focus());
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".leaflet-popup"));
      await page.waitForFunction(() => !document.querySelector("abc-emergency-map-card")!.shadowRoot!
        .querySelector(".incident-change-overlay > *"), { timeout: 4000 });
      expect(await marks()).toEqual([]);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
