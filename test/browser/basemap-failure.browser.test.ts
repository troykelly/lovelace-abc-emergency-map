/** Controlled browser network and rendering regression for #279. No OSM requests. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bundle = join(root, "dist/abc-emergency-map-card.js");
const leafletCss = join(root, "node_modules/leaflet/dist/leaflet.css");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let server: Server;
let browser: Browser;
let base: string;
let fail = false;
let requests = 0;
const captureDir = process.env.BASEMAP_CAPTURE_DIR;
if (captureDir) mkdirSync(captureDir, { recursive: true });

beforeAll(async () => {
  const chrome = process.env.CHROME_PATH;
  if (!chrome || !existsSync(chrome)) throw new Error("CHROME_PATH must be a Chrome binary");
  if (!existsSync(bundle)) throw new Error("Build the card before the browser suite");
  server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path.startsWith("/tile/")) {
      requests++;
      res.writeHead(fail ? 403 : 200, { "content-type": fail ? "text/html" : "image/png" });
      res.end(fail ? "Blocked by fixture" : png);
    } else if (path === "/dist/abc-emergency-map-card.js") {
      res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(bundle));
    } else if (path === "/static/images/leaflet/leaflet.css") {
      res.writeHead(200, { "content-type": "text/css" }); res.end(readFileSync(leafletCss));
    } else { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>Tile fixture</title>"); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

async function cardPage(provider?: "custom", width = 390, dark = false): Promise<{ page: Page; external: string[] }> {
  const page = await browser.newPage();
  await page.setViewport({ width: width + 40, height: 670 });
  const external: string[] = [];
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(base) || url.startsWith("data:")) void request.continue();
    else { external.push(url); void request.abort(); }
  });
  await page.goto(base);
  await page.addScriptTag({ url: `${base}/dist/abc-emergency-map-card.js`, type: "module" });
  await page.evaluate((tileProvider: "custom" | undefined, cardWidth: number, darkTheme: boolean) => {
    if (darkTheme) {
      document.body.style.color = "#f7f9fb";
      document.body.style.background = "#17232c";
      document.body.style.setProperty("--card-background-color", "#27343f");
      document.body.style.setProperty("--primary-text-color", "#f7f9fb");
      document.body.style.setProperty("--secondary-text-color", "#d9e2e8");
      document.body.style.setProperty("--warning-color", "#ffc269");
      document.body.style.setProperty("--secondary-background-color", "#33424c");
    }
    const card = document.createElement("abc-emergency-map-card") as HTMLElement & { setConfig: (c: unknown) => void; hass: unknown };
    card.style.display = "block";
    card.style.width = `${cardWidth}px`;
    card.setConfig({ type: "custom:abc-emergency-map-card", title: "Emergency", entities: ["geo_location.fire"], dark_mode: darkTheme ? "dark" : "light", hide_markers_for_polygons: false, show_incident_list: true,
      ...(tileProvider ? { tile_provider: tileProvider, tile_url: `${location.origin}/tile/{z}/{x}/{y}.png`, tile_attribution: "Fixture provider" } : {}), auto_fit: true, default_zoom: 10 });
    document.body.appendChild(card);
    card.hass = { locale: { language: "en" }, states: { "geo_location.fire": {
      entity_id: "geo_location.fire", state: "12", attributes: { friendly_name: "Fire", latitude: -33.5, longitude: 150.5, source: "ABC Emergency", alert_level: "extreme",
        geojson: { type: "Polygon", coordinates: [[[150.4, -33.6], [150.6, -33.6], [150.6, -33.4], [150.4, -33.4], [150.4, -33.6]]] } },
      last_changed: "2026-01-01T00:00:00Z", last_updated: "2026-01-01T00:00:00Z", context: { id: "fixture" },
    } }, connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) } };
  }, provider, width, dark);
  await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-marker-icon"), { timeout: 20000 });
  await page.waitForFunction(() => {
    const polygon = document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector<SVGPathElement>("path.leaflet-interactive");
    const r = polygon?.getBoundingClientRect();
    return !!r && r.width > 50 && r.height > 50 && r.left >= 0 && r.right < innerWidth;
  }, { timeout: 20000 });
  await page.waitForFunction(() => {
    const marker = document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-marker-icon");
    const rect = marker?.getBoundingClientRect();
    return !!rect && rect.left >= 0 && rect.left < innerWidth && rect.top >= 65 && rect.top < 470;
  }, { timeout: 20000 });
  return { page, external };
}

const state = (page: Page) => page.evaluate(() => {
  const root = document.querySelector("abc-emergency-map-card")?.shadowRoot;
  // Data markers only: the warning polygon's hidden keyboard opener (#307) is asserted separately.
  return { markers: root?.querySelectorAll(".leaflet-marker-icon:not(.incident-keyboard-opener)").length, polygons: root?.querySelectorAll("path.leaflet-interactive").length, notice: root?.querySelector("[data-testid=basemap-status]")?.textContent ?? "", tiles: root?.querySelectorAll("img.leaflet-tile").length, attribution: root?.querySelector(".leaflet-control-attribution")?.textContent ?? "" };
});

/** The warning opener must exist for keyboard users and stay invisible and inert until focused. */
const openers = (page: Page) => page.evaluate(() =>
  [...document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelectorAll<HTMLElement>(".incident-keyboard-opener") ?? []].map((el) => ({
    label: el.getAttribute("aria-label"), role: el.getAttribute("role"), popup: el.getAttribute("aria-haspopup"),
    expanded: el.getAttribute("aria-expanded"), tabIndex: el.tabIndex,
    opacity: getComputedStyle(el).opacity, pointerEvents: getComputedStyle(el).pointerEvents,
  })));
const hiddenOpener = [{ label: "Fire, Emergency Warning, show warning details", role: "button", popup: "dialog", expanded: "false", tabIndex: 0, opacity: "0", pointerEvents: "none" }];

describe("basemap access failure (#279)", () => {
  it("shows incidents with zero external or tile requests by default", async () => {
    requests = 0;
    const { page, external } = await cardPage();
    try {
      expect(await state(page)).toMatchObject({ markers: 1, polygons: 1, tiles: 0 });
      expect(await openers(page)).toEqual(hiddenOpener);
      expect((await state(page)).notice).toBe("");
      expect(await page.evaluate(() => document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("[data-testid=basemap-neutral]")?.textContent?.trim())).toBe("No basemap · incidents only");
      expect(external).toEqual([]);
      expect(requests).toBe(0);
      if (captureDir) {
        await page.screenshot({ path: join(captureDir, "default-390-light.png") });
        const desktop = await cardPage(undefined, 1100);
        try { await desktop.page.screenshot({ path: join(captureDir, "default-1100-light.png") }); } finally { await desktop.page.close(); }
        const dark = await cardPage(undefined, 390, true);
        try { await dark.page.screenshot({ path: join(captureDir, "default-390-dark.png") }); } finally { await dark.page.close(); }
      }
    } finally { await page.close(); }
  });

  it("removes 403 tiles after first failure and preserves overlays", async () => {
    fail = true; requests = 0;
    const { page, external } = await cardPage("custom");
    try {
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("[data-testid=basemap-status]")?.textContent?.includes("did not respond"), { timeout: 20000 });
      const before = requests;
      await page.evaluate(() => {
        const map = document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("#map") as HTMLElement;
        map?.focus();
        map?.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
      });
      expect(await state(page)).toMatchObject({ markers: 1, polygons: 1, tiles: 0 });
      expect(await openers(page)).toEqual(hiddenOpener);
      expect((await state(page)).attribution).not.toContain("OpenStreetMap");
      expect(external).toEqual([]);
      expect(requests).toBe(before);
      if (captureDir) {
        await page.screenshot({ path: join(captureDir, "blocked-390-light.png") });
        const desktop = await cardPage("custom", 1100);
        try { await desktop.page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("[data-testid=basemap-status]")); await desktop.page.screenshot({ path: join(captureDir, "blocked-1100-light.png") }); } finally { await desktop.page.close(); }
        const dark = await cardPage("custom", 390, true);
        try { await dark.page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("[data-testid=basemap-status]")); await dark.page.screenshot({ path: join(captureDir, "blocked-390-dark.png") }); } finally { await dark.page.close(); }
      }
    } finally { await page.close(); fail = false; }
  });

  it.each([880, 390])("keeps the incident popup readable and restores the notice after close (#94, width %i)", async (width) => {
    fail = true; requests = 0;
    const { page } = await cardPage("custom", width);
    try {
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("[data-testid=basemap-status]"));
      const beforePopupNotice = await page.evaluate(() => {
        const el: any = document.querySelector("abc-emergency-map-card");
        const root = el.shadowRoot;
        const notice = root.querySelector(".basemap-status");
        const rect = notice.getBoundingClientRect();
        const map = root.querySelector(".map-wrapper").getBoundingClientRect();
        const card = el.getBoundingClientRect();
        const badge = root.querySelector(".badge-top-right");
        const badgeRect = badge?.getBoundingClientRect();
        const styles = getComputedStyle(notice);
        return { rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, map: { left: map.left, top: map.top, right: map.right, bottom: map.bottom }, card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom }, badge: badgeRect && { left: badgeRect.left, top: badgeRect.top, right: badgeRect.right, bottom: badgeRect.bottom }, display: styles.display, pointerEvents: styles.pointerEvents };
      });
      expect(beforePopupNotice.display).not.toBe("none");
      expect(beforePopupNotice.pointerEvents).toBe("none");
      expect(beforePopupNotice.rect.top).toBeGreaterThanOrEqual(beforePopupNotice.map.top);
      expect(beforePopupNotice.rect.bottom).toBeLessThanOrEqual(beforePopupNotice.map.bottom);
      expect(beforePopupNotice.rect.left).toBeGreaterThanOrEqual(beforePopupNotice.card.left);
      expect(beforePopupNotice.rect.right).toBeLessThanOrEqual(beforePopupNotice.card.right);
      if (beforePopupNotice.badge) expect(beforePopupNotice.rect.bottom <= beforePopupNotice.badge.top || beforePopupNotice.rect.top >= beforePopupNotice.badge.bottom || beforePopupNotice.rect.right <= beforePopupNotice.badge.left || beforePopupNotice.rect.left >= beforePopupNotice.badge.right).toBe(true);
      await page.evaluate(() => {
        const el: any = document.querySelector("abc-emergency-map-card");
        el.shadowRoot.querySelector(".incident-row")?.click();
      });
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".leaflet-popup"));
      expect(await page.evaluate(() => {
        const notice = (document.querySelector("abc-emergency-map-card") as any).shadowRoot.querySelector(".basemap-status");
        return { connected: notice.isConnected, liveRole: notice.getAttribute("role"), ariaLive: notice.getAttribute("aria-live"), className: notice.className, clipped: getComputedStyle(notice).clipPath };
      })).toMatchObject({ connected: true, liveRole: "status", ariaLive: "polite", className: "basemap-status is-visually-hidden", clipped: "inset(50%)" });
      const noticeBoundsDuringPopup = await page.evaluate(() => {
        const root = (document.querySelector("abc-emergency-map-card") as any).shadowRoot;
        const rect = root.querySelector(".basemap-status").getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      });
      expect(noticeBoundsDuringPopup.width).toBeLessThanOrEqual(1);
      expect(noticeBoundsDuringPopup.height).toBeLessThanOrEqual(1);
      const title = await page.evaluate(() => {
        const el: any = document.querySelector("abc-emergency-map-card");
        const root = el.shadowRoot;
        const popupTitle = root.querySelector(".leaflet-popup .incident-popup-title");
        const notice = root.querySelector(".basemap-status");
        const titleRect = popupTitle.getBoundingClientRect();
        const noticeRect = notice.getBoundingClientRect();
        const popup = root.querySelector(".leaflet-popup");
        const samples = Array.from({ length: 15 }, (_, i) => [titleRect.left + 2 + (titleRect.width - 4) * (i % 5) / 4, titleRect.top + 2 + (titleRect.height - 4) * Math.floor(i / 5) / 2]);
        return { text: popupTitle.textContent.trim(), visible: samples.every(([x,y]) => { const elements = root.elementsFromPoint(x,y); return elements.includes(popup) || elements.some((element) => popup.contains(element)); }) };
      });
      expect(title.text).toBe("Fire");
      expect(title.visible).toBe(true);
      // A new tile failure while the popup is open must update the persistent live region.
      await page.evaluate(() => {
        const card: any = document.querySelector("abc-emergency-map-card");
        card._basemapMessage = "Second tile failure";
      });
      await page.waitForFunction(() => (document.querySelector("abc-emergency-map-card") as any).shadowRoot.querySelector(".basemap-status span")?.textContent === "Second tile failure");
      expect(await page.evaluate(() => {
        const notice = (document.querySelector("abc-emergency-map-card") as any).shadowRoot.querySelector(".basemap-status");
        return { connected: notice.isConnected, text: notice.textContent.includes("Second tile failure"), clipped: getComputedStyle(notice).clipPath };
      })).toMatchObject({ connected: true, text: true, clipped: "inset(50%)" });
      await page.evaluate(() => {
        const el: any = document.querySelector("abc-emergency-map-card");
        el.shadowRoot.querySelector(".leaflet-popup-close-button")?.click();
      });
      await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector(".basemap-status")?.classList.contains("is-visually-hidden") === false);
    } finally { await page.close(); fail = false; }
  });

  it("renders allowed tiles and attribution after a configured request", async () => {
    fail = false; requests = 0;
    const { page, external } = await cardPage("custom");
    try {
      await page.waitForFunction(() => !!document.querySelector("abc-emergency-map-card")?.shadowRoot?.querySelector("img.leaflet-tile-loaded"), { timeout: 20000 });
      expect((await state(page)).attribution).toContain("Fixture provider");
      expect((await state(page)).notice).toBe("");
      expect(requests).toBeGreaterThan(0);
      expect(external).toEqual([]);
      if (captureDir) await page.screenshot({ path: join(captureDir, "configured-390-light.png") });
    } finally { await page.close(); }
  });
});
