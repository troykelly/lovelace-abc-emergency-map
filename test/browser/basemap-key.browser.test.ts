/**
 * Request rules for basemap keys (#351), in Chromium with the built bundle.
 * Every request that leaves the fixture origin is answered here, so no
 * provider is contacted.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bundle = join(root, "dist/abc-emergency-map-card.js");
const leafletCss = join(root, "node_modules/leaflet/dist/leaflet.css");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const MAPBOX = "pk.dummy-mapbox";
const CARTO = "dummy+carto&1";
let server: Server;
let browser: Browser;
let base: string;

beforeAll(async () => {
  const chrome = process.env.CHROME_PATH;
  if (!chrome || !existsSync(chrome)) throw new Error("CHROME_PATH must be a Chrome binary");
  if (!existsSync(bundle)) throw new Error("Build the card before the browser suite");
  server = createServer((req, res) => {
    // Home Assistant's page policy, which the CARTO tiles must override.
    const send = (type: string, body: string | Buffer) => { res.writeHead(200, { "content-type": type, "referrer-policy": "no-referrer" }); res.end(body); };
    if (req.url === "/card.js") send("text/javascript", readFileSync(bundle));
    else if (req.url === "/static/images/leaflet/leaflet.css") send("text/css", readFileSync(leafletCss));
    else send("text/html", "<!doctype html><title>Key fixture</title>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

interface Request { url: URL; referer?: string }
interface Opened { page: Page; external: Request[]; console: string[] }

async function open(config: Record<string, unknown>, { status = 200, layout = "", height = 0, width = 360, language = "en" } = {}): Promise<Opened> {
  const page = await browser.newPage();
  const external: Request[] = [];
  const lines: string[] = [];
  await page.setViewport({ width: width + 16, height: 700 });
  page.on("console", (message) => lines.push(message.text()));
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === base || url.protocol === "data:") return void request.continue();
    external.push({ url, referer: request.headers().referer });
    void request.respond({ status, contentType: "image/png", body: status === 200 ? png : "" });
  });
  await page.goto(`${base}/lovelace/secret-path`);
  await page.addScriptTag({ url: `${base}/card.js`, type: "module" });
  await page.evaluate((cardConfig, cardLayout, cardHeight, cardWidth, cardLanguage) => {
    const box = document.createElement("div");
    box.style.width = `${cardWidth}px`;
    if (cardHeight) box.style.height = `${cardHeight}px`;
    const card = document.createElement("abc-emergency-map-card") as HTMLElement & { setConfig(c: unknown): void; hass: unknown; layout?: string };
    if (cardLayout) card.layout = cardLayout;
    card.setConfig({ type: "custom:abc-emergency-map-card", title: "Emergency", entities: ["geo_location.fire"], default_zoom: 10, dark_mode: "light", ...cardConfig });
    box.append(card);
    document.body.append(box);
    card.hass = { locale: { language: cardLanguage }, states: { "geo_location.fire": {
      entity_id: "geo_location.fire", state: "12", attributes: { friendly_name: "Fire", latitude: -33.5, longitude: 150.5, source: "ABC Emergency", alert_level: "extreme" },
      last_changed: "2026-01-01T00:00:00Z", last_updated: "2026-01-01T00:00:00Z", context: { id: "fixture" },
    } }, connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) } };
  }, config, layout, height, width, language);
  await page.addStyleTag({ content: "body{margin:0;font:14px/20px Roboto,Arial,sans-serif} ha-card{display:block;box-sizing:border-box;border:1px solid}" });
  await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-marker-icon"), { timeout: 20000 });
  await page.waitForNetworkIdle({ idleTime: 500 });
  return { page, external, console: lines };
}

const notice = (page: Page) => page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector("[data-testid=basemap-status] span")?.textContent ?? "");
const markers = (page: Page) => page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelectorAll(".leaflet-marker-icon").length);

describe("basemap key request rules (#351)", () => {
  it.each([
    [{ tile_provider: "cartodb", api_key: MAPBOX }, "CARTO needs an API key"],
    [{ tile_provider: "cartodb", api_key: MAPBOX, carto_api_key: "  " }, "CARTO needs an API key"],
    [{ tile_provider: "mapbox", carto_api_key: CARTO }, "Mapbox needs an API key"],
    [{ tile_provider: "mapbox", carto_api_key: CARTO, api_key: "" }, "Mapbox needs an API key"],
  ])("requests nothing without the provider's own key: %j", async (config, text) => {
    const { page, external } = await open(config);
    try {
      expect(external.map(({ url }) => url.host)).toEqual([]);
      expect(await notice(page)).toContain(text);
      expect(await markers(page)).toBe(1);
    } finally { await page.close(); }
  });

  it.each([
    ["cartodb", "light", /^[a-d]\.basemaps\.cartocdn\.com$/, "key", CARTO],
    ["cartodb", "dark", /^[a-d]\.basemaps\.cartocdn\.com$/, "key", CARTO],
    ["mapbox", "light", /^api\.mapbox\.com$/, "access_token", MAPBOX],
  ])("%s (%s): sends only its own key, encoded, only to its own host", async (provider, dark_mode, host, parameter, key) => {
    const { page, external, console } = await open({ tile_provider: provider, dark_mode, api_key: MAPBOX, carto_api_key: CARTO });
    try {
      expect(external.length).toBeGreaterThan(0);
      for (const { url, referer } of external) {
        expect(url.host).toMatch(host);
        expect(url.search).toBe(`?${parameter}=${encodeURIComponent(key)}`);
        expect(referer || "").toBe(provider === "cartodb" ? `${base}/` : "");
      }
      expect(await notice(page)).toBe("");
      expect(console.join("\n")).not.toMatch(/dummy/);
    } finally { await page.close(); }
  });

  it.each([["osm", /openstreetmap\.org$/], ["custom", /^tiles\.example$/]])("%s: gets no stored key", async (tile_provider, host) => {
    const { page, external } = await open({ tile_provider, tile_url: "https://tiles.example/{z}/{x}/{y}.png", api_key: MAPBOX, carto_api_key: CARTO });
    try {
      expect(external.length).toBeGreaterThan(0);
      for (const { url } of external) {
        expect(url.host).toMatch(host);
        expect(url.href).not.toContain("dummy");
      }
    } finally { await page.close(); }
  });

  it("stops after a refused key, names CARTO and keeps the incident, without the key in the page text", async () => {
    const { page, external } = await open({ tile_provider: "cartodb", carto_api_key: CARTO }, { status: 403 });
    try {
      expect(await notice(page)).toBe("This affects only the background map. CARTO tiles could not be loaded. Check the API key in the card settings.");
      expect(await markers(page)).toBe(1);
      const before = external.length;
      await page.evaluate(() => { const card = document.querySelector("abc-emergency-map-card") as HTMLElement & { hass: object }; card.hass = { ...card.hass }; });
      await page.waitForNetworkIdle({ idleTime: 500 });
      expect(external.length).toBe(before);
    } finally { await page.close(); }
  });

  it.each([
    ["en", "This affects only the background map. CARTO needs an API key. Add it in the card settings."],
    ["fr", "Cela ne concerne que le fond de carte. CARTO nécessite une clé d’API. Ajoutez-la dans la configuration de la\u00a0carte."],
  ])("does not say that incidents are shown while marker_min_zoom hides every pin (%s)", async (language, text) => {
    const { page } = await open({ tile_provider: "cartodb", marker_min_zoom: 20 }, { language });
    try {
      const seen = await page.evaluate(() => {
        const card = document.querySelector("abc-emergency-map-card") as unknown as HTMLElement & { _map: { getZoom(): number } };
        const elements = [...card.shadowRoot!.querySelectorAll("*:not(style)")];
        return {
          zoom: card._map.getZoom(),
          pins: elements.filter((e) => e.matches(".entity-marker")).map((e) => getComputedStyle(e).pointerEvents),
          texts: elements.flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("title"), ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent)]).map((t) => t?.trim()).filter(Boolean),
        };
      });
      expect(seen.zoom).toBeLessThan(20);
      expect(seen.pins).toEqual(["none"]);
      expect(await notice(page)).toBe(text);
      // Includes the live region for screen readers, which announces marker changes.
      expect(seen.texts.filter((t) => /shown|visible|displayed|incidents only|affiché|incidents seulement/i.test(t!))).toEqual([]);
    } finally { await page.close(); }
  });

  it.each([
    // Six rows with the closed legend of the levels (#340), five rows without it.
    ["grid", 376, 320, "en", "cartodb"], ["grid", 376, 360, "en", "cartodb"], ["grid", 376, 500, "en", "cartodb"],
    // The longest texts: four lines on a phone, three on a desktop section.
    ["grid", 376, 304, "fr", "custom"], ["grid", 376, 344, "fr", "custom"], ["grid", 376, 500, "fr", "custom"], ["grid", 376, 304, "fr", "nope"],
    ["grid", 312, 320, "en", "cartodb", false], ["grid", 312, 360, "en", "cartodb", false], ["grid", 312, 304, "fr", "custom", false],
    ["grid", 312, 344, "fr", "custom", false], ["grid", 312, 500, "fr", "custom", false], ["grid", 312, 304, "fr", "nope", false],
    ["panel", 584, 320, "fr", "custom"], ["panel", 844, 1224, "en", "cartodb"],
  ] as Array<[string, number, number, string, string, boolean?]>)(
    "fits the notice in a fixed %s card of %ipx height and %ipx width (%s, %s)", async (layout, height, width, language, tile_provider, show_legend = true) => {
      const { page } = await open({ tile_provider, show_legend, native_geo_location_sources: ["ABC Emergency"] }, { layout, height, width, language });
      try {
        const box = await page.evaluate(() => {
          const shadow = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
          const rect = (selector: string) => { const r = shadow.querySelector(selector)!.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
          const card = shadow.querySelector("ha-card")!;
          return { over: card.scrollHeight - card.clientHeight, card: rect("ha-card"), map: rect(".map-wrapper"), notice: rect(".basemap-status"), fit: rect(".fit-control"), attribution: rect(".leaflet-control-attribution") };
        });
        expect(await page.evaluate(() => !!document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector(".source-status"))).toBe(true);
        expect(box.over).toBe(0);
        expect(box.map.height).toBeGreaterThanOrEqual(176);
        expect(box.notice.bottom).toBeLessThanOrEqual(box.map.top + 0.5);
        for (const control of [box.fit, box.attribution]) {
          expect(control.top).toBeGreaterThanOrEqual(box.map.top);
          expect(control.bottom).toBeLessThanOrEqual(box.card.bottom + 0.5);
        }
      } finally { await page.close(); }
    });
});
