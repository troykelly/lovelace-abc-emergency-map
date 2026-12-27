/**
 * Warning level without colour (#340, #347): symbols on pins, picture marks, popup,
 * list, legend and grouped markers, in the built card in a real browser.
 * Local tiles only; a request to another origin is aborted and fails the test.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const BUNDLE = fileURLToPath(new URL("../../dist/abc-emergency-map-card.js", import.meta.url));
const LEAFLET_CSS = fileURLToPath(new URL("../../node_modules/leaflet/dist/leaflet.css", import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** Not in the order of urgency, so an order test means something. */
const LEVELS = ["minor", "extreme", "unknown", "moderate", "severe"] as const;
const NAMES = {
  en: { extreme: "Emergency Warning", severe: "Watch and Act", moderate: "Advice", minor: "Information", unknown: "Unknown" },
  fr: { extreme: "Alerte d’urgence", severe: "Surveillez la situation et agissez", moderate: "Conseils", minor: "Information", unknown: "Inconnu" },
};

const entity = (id: string, latitude: number, longitude: number, attributes: Record<string, unknown> = {}) => ({
  entity_id: id, state: "unknown", attributes: { friendly_name: id.split(".")[1], latitude, longitude, ...attributes },
  last_changed: "2026-01-01T00:00:00Z", last_updated: "2026-01-01T00:00:00Z", context: { id: "fixture" },
});

/** One warning of each level in a row, 70px apart at zoom 10. */
const ROW = Object.fromEntries(LEVELS.map((level, index) => {
  const id = `geo_location.${level}`;
  return [id, entity(id, -33, 150 + (index - 2) * 0.1, { alert_level: level === "unknown" ? "critical" : level })];
}));

interface Options {
  states?: Record<string, unknown>;
  config?: Record<string, unknown>;
  language?: "en" | "fr";
  dark?: boolean;
  width?: number;
  layout?: string;
  height?: number;
  view?: [latitude: number, longitude: number, zoom: number];
}

let server: Server;
let origin: string;
let browser: Browser;
let page: Page;
let external: string[];
type MapCard = HTMLElement & { _map: import("leaflet").Map };

beforeAll(async () => {
  const executablePath = process.env.CHROME_PATH;
  if (!executablePath || !existsSync(executablePath)) throw new Error("CHROME_PATH must point to a Chrome binary");
  server = createServer((req, res) => {
    const card = req.url === "/card.js";
    if (req.url === "/") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><html lang="en"><body style="margin:0"><script type="module" src="/card.js"></script></body></html>');
    if (req.url!.endsWith("leaflet.css")) return res.writeHead(200, { "content-type": "text/css" }).end(readFileSync(LEAFLET_CSS));
    res.writeHead(200, { "content-type": card ? "text/javascript" : "image/png" }).end(card ? readFileSync(BUNDLE) : PNG);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  page = await browser.newPage();
  external = [];
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("data:") || url.startsWith(origin)) return void request.continue();
    external.push(url);
    void request.abort();
  });
});

afterEach(async () => {
  await page.close();
  expect(external).toEqual([]);
});

async function open({ states = ROW, config = {}, language = "en", dark = false, width = 480, layout, height, view }: Options = {}): Promise<void> {
  await page.setViewport({ width, height: 900 });
  await page.goto(`${origin}/`, { waitUntil: "load" });
  await page.evaluate((states, config, language, dark, layout, height) => {
    const theme = dark ? { card: "#1c1c1c", ink: "#e1e1e1", back: "#282828" } : { card: "#ffffff", ink: "#141414", back: "#e5e5e5" };
    document.body.style.cssText += `;--card-background-color:${theme.card};--ha-card-background:${theme.card};--primary-text-color:${theme.ink};--secondary-background-color:${theme.back};color:${theme.ink};background:${theme.back}`;
    const style = document.createElement("style");
    style.textContent = "ha-card { display: block; }";
    const card = document.createElement("abc-emergency-map-card") as HTMLElement & { setConfig(c: unknown): void; hass: unknown; layout?: string };
    card.setConfig({ type: "custom:abc-emergency-map-card", title: "Levels", entities: Object.keys(states), tile_provider: "none", dark_mode: dark ? "dark" : "light", ...config });
    if (layout) card.layout = layout;
    const frame = document.createElement("div");
    if (height) frame.style.height = `${height}px`;
    frame.append(card);
    document.body.append(style, frame);
    card.hass = { states, language, locale: { language }, connection: { subscribeEvents: async () => () => {}, subscribeMessage: async () => () => {} } };
  }, states, config, language, dark, layout, height);
  const settlePositions = (fixedView: boolean) => page.waitForFunction((count, grouped, fixedView) => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const w = window as unknown as { __at?: { key: string; since: number } };
    const icons = [...root.querySelectorAll(grouped ? ".group-spot" : ".leaflet-marker-icon.entity-marker")];
    const key = icons.map((icon) => { const r = icon.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; }).join();
    if (((!grouped || fixedView) && icons.length !== count) || w.__at?.key !== key) {
      w.__at = { key, since: performance.now() };
      return false;
    }
    return performance.now() - w.__at.since > 500;
  }, { timeout: 20000, polling: 100 }, Object.keys(states).length, config.group_markers === true, fixedView);
  await settlePositions(false);
  if (view) {
    await page.evaluate(([lat, lng, zoom]) => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as MapCard;
      card._map.setView([lat, lng], zoom, { animate: false });
    }, view);
    await settlePositions(true);
  }
}

const forceColours = async () => (await page.createCDPSession()).send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });

/** WCAG contrast of two computed rgb() colours. */
function contrast(a: string, b: string): number {
  const luminance = (colour: string) => {
    const hex = colour.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
    const values = hex ? (hex.length === 3 ? [...hex].map((digit) => parseInt(digit + digit, 16)) : hex.match(/../g)!.map((part) => parseInt(part, 16))) : colour.match(/[\d.]+/g)!.map(Number);
    const [red, green, blue] = values.map((v) => v / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** Every incident pin as it is painted, in DOM order. */
const pins = (selector = ".entity-marker") => page.evaluate((selector) => {
  const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
  return [...root.querySelectorAll<HTMLElement>(selector)].map((marker) => {
    const pin = marker.querySelector<HTMLElement>(".incident-pin")!;
    const svg = pin?.querySelector<SVGSVGElement>("svg");
    const box = (element: Element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height }; };
    return {
      name: marker.getAttribute("aria-label"), tabIndex: marker.tabIndex,
      level: svg?.dataset.level, drawing: svg?.querySelector("path")!.getAttribute("d"),
      hidden: svg?.getAttribute("aria-hidden"), symbol: svg && box(svg), box: pin && box(pin),
      ink: svg && getComputedStyle(svg.querySelector("path")!).fill,
      fill: pin && getComputedStyle(pin).backgroundColor, shadow: pin && getComputedStyle(pin).boxShadow,
      border: pin && getComputedStyle(pin).borderTopWidth,
    };
  });
}, selector);

describe("browser contract: the level symbol of a pin (#340)", () => {
  it.each(["en", "fr"] as const)("equals the level in the accessible name, without a change of DOM or Tab order (%s)", async (language) => {
    await open({ language });
    const seen = await pins();
    const action = language === "fr" ? "afficher les détails" : "show details";
    expect(seen.map((pin) => pin.name)).toEqual(LEVELS.map((level) => `${level}, ${NAMES[language][level]}, ${action}`));
    expect(seen.map((pin) => pin.level)).toEqual([...LEVELS]);
    expect(new Set(seen.map((pin) => pin.drawing)).size).toBe(LEVELS.length);
    for (const pin of seen) {
      expect(pin).toMatchObject({ tabIndex: 0, hidden: "true" });
      expect(pin.box).toMatchObject({ width: 40, height: 40 });
      expect(contrast(pin.ink!, pin.fill!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("stays readable on named, rgb(), short and custom colours", async () => {
    await open({ config: { alert_colors: { extreme: "white", severe: "gold", moderate: "rgb(255, 230, 120)", minor: "#000" } } });
    for (const pin of await pins()) expect(contrast(pin.ink!, pin.fill!), pin.name!).toBeGreaterThanOrEqual(4.5);
  });

  it("draws the dark edge outside the disc only on a dark map without tiles", async () => {
    const first = async () => Object.fromEntries((await pins()).map((pin) => [pin.level ?? pin.name, pin.shadow!.replace(/rgba?\([^)]*\)/g, "").split(",")[0].includes("inset") ? "inside" : "outside"]));
    const inside = { minor: "inside", extreme: "inside", unknown: "inside", moderate: "inside", severe: "inside" };
    await open({ dark: true });
    expect(await first()).toEqual({ ...inside, moderate: "outside", severe: "outside" });
    await open();
    expect(await first()).toEqual(inside);
    await open({ dark: true, config: { tile_provider: "custom", tile_url: `${origin}/{z}/{x}/{y}.png`, tile_attribution: "Local" } });
    expect(await first()).toEqual(inside);
  });

  it("keeps the symbols and a border in forced colours", async () => {
    await open();
    await forceColours();
    for (const pin of await pins()) {
      expect(pin.border).toBe("2px");
      expect(contrast(pin.ink!, pin.fill!)).toBeGreaterThanOrEqual(7);
    }
  });

  it.each([false, true])("puts a small mark inside the disc of a picture pin (forced colours: %s)", async (forced) => {
    await open({ states: Object.fromEntries(Object.entries(ROW).map(([id, state]) => [id, { ...state, attributes: { ...state.attributes, entity_picture: "/picture.png" } }])) });
    if (forced) await forceColours();
    const marks = await page.evaluate(() => [...document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelectorAll<HTMLElement>(".incident-pin-picture")].map((pin) => {
      const mark = pin.querySelector<HTMLElement>(".level-mark")!;
      const a = pin.getBoundingClientRect();
      const b = mark.getBoundingClientRect();
      const style = getComputedStyle(mark);
      return {
        level: mark.querySelector("svg")!.dataset.level, size: b.width, border: style.borderTopWidth, ink: getComputedStyle(mark.querySelector("path")!).fill, fill: style.backgroundColor,
        reach: Math.hypot(b.x + b.width / 2 - a.x - a.width / 2, b.y + b.height / 2 - a.y - a.height / 2) + b.width / 2, radius: a.width / 2,
        shapes: mark.querySelector("path")!.getAttribute("d")!.split("Z").length - 1,
      };
    }));
    expect(marks.map((mark) => mark.level)).toEqual([...LEVELS]);
    for (const mark of marks) {
      expect(mark.size).toBe(22);
      // In forced colours the 2px border of the pin moves the mark inwards.
      expect(mark.reach).toBeLessThanOrEqual(mark.radius);
      expect(contrast(mark.ink, mark.fill)).toBeGreaterThanOrEqual(4.5);
      if (mark.level === "extreme" || mark.level === "severe") expect(mark.shapes).toBe(1);
      if (forced) expect(mark.border).toBe("1px");
    }
  });
});

describe("browser contract: the level symbol in words (#340)", () => {
  it.each(LEVELS)("shows the %s symbol beside the level in the list and in the popup", async (level) => {
    await open({ config: { show_incident_list: true } });
    const seen = await page.evaluate(async (level) => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const row = root.querySelector<HTMLElement>(`[data-incident-id="geo_location.${level}"]`)!;
      row.click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      return [".incident-row-severity", ".incident-alert-badge"].map((selector) => {
        const text = (selector.includes("row") ? row : root.querySelector(".leaflet-popup")!).querySelector<HTMLElement>(selector)!;
        const svg = text.querySelector("svg");
        const range = document.createRange();
        range.selectNodeContents(text.lastChild!);
        return {
          level: svg?.dataset.level, hidden: svg?.getAttribute("aria-hidden"), width: svg?.getBoundingClientRect().width,
          before: !!svg && svg.getBoundingClientRect().right <= range.getBoundingClientRect().left,
          ink: svg && getComputedStyle(svg.querySelector("path")!).fill, colour: getComputedStyle(text).color,
        };
      });
    }, level);
    for (const place of seen) {
      expect(place).toMatchObject({ level, hidden: "true", width: 14, before: true });
      expect(place.ink).toBe(place.colour);
    }
  });
});

describe("browser contract: grouped warning symbols (#340, #347)", () => {
  const orderedLevels = ["extreme", "severe", "moderate", "minor", "unknown"] as const;
  const pixelRow = (offsets: number[]) => Object.fromEntries(orderedLevels.map((level, index) => {
    const id = `geo_location.${level}`;
    // At zoom 10, Web Mercator spans 256 * 2**10 pixels across 360° of longitude.
    return [id, entity(id, -33, 150 + offsets[index] * 360 / (256 * 2 ** 10), {
      alert_level: level === "unknown" ? "critical" : level, friendly_name: `Fixture ${level}`,
    })];
  }));

  const getSpots = () => page.evaluate(() => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    return [...root.querySelectorAll<HTMLElement>(".group-spot.group-warning")].map((spot) => {
      const { x, y, width, height } = spot.getBoundingClientRect();
      const svg = spot.querySelector("svg");
      const disc = getComputedStyle(spot, "::after");
      return {
        level: spot.dataset.level, glyph: svg?.dataset.level, glyphWidth: svg?.getBoundingClientRect().width,
        x: x + width / 2, y: y + height / 2, width, height,
        ink: svg && getComputedStyle(svg.querySelector("path")!).fill,
        fill: disc.backgroundColor, discDisplay: disc.display,
      };
    }).sort((a, b) => a.x - b.x);
  });

  it.each(["en", "fr"] as const)("paints five separated grouped glyphs with readable contrast (%s)", async (language) => {
    await open({ states: pixelRow([0, 35, 70, 105, 140]), config: { group_markers: true, auto_fit: false, default_zoom: 10 }, language, view: [-33, 150, 10] });
    const spots = await getSpots();
    expect(spots.map((spot) => spot.glyph)).toEqual(orderedLevels);
    expect(spots.map((spot) => spot.x - spots[0].x)).toEqual([0, 35, 70, 105, 140]);
    expect(new Set(spots.map((spot) => spot.y)).size).toBe(1);
    for (const spot of spots) {
      expect(spot).toMatchObject({ glyph: spot.level, width: 24, height: 24, glyphWidth: 14 });
      expect(spot.discDisplay).not.toBe("none");
      expect(contrast(spot.ink!, spot.fill), spot.level).toBeGreaterThanOrEqual(3);
    }
    for (let i = 0; i < spots.length; i++) {
      for (const next of spots.slice(i + 1)) expect(next.x - spots[i].x).toBeGreaterThanOrEqual(24);
    }
    const report = await page.evaluate(() => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as MapCard;
      const root = card.shadowRoot!;
      return {
        zoom: card._map.getZoom(),
        labels: [...root.querySelectorAll<HTMLButtonElement>("button.group-target")]
          .filter((button) => button.tabIndex === 0).map((button) => button.getAttribute("aria-label")),
        key: [...root.querySelectorAll<SVGSVGElement>(".level-legend svg")].map((svg) => svg.dataset.level),
      };
    });
    expect(report.zoom).toBe(10);
    expect(report.labels).toHaveLength(5);
    for (const level of orderedLevels) {
      expect(report.labels.some((label) => label?.includes(`Fixture ${level}`) && label.includes(NAMES[language][level]))).toBe(true);
    }
    expect(report.key).toEqual(orderedLevels);
  });

  it.each(["en", "fr"] as const)("draws the Information rail symbol without a font glyph (%s)", async (language) => {
    const minor = ROW["geo_location.minor"];
    await open({ states: { [minor.entity_id]: minor }, width: 390, language, dark: language === "en",
      config: { group_markers: true, auto_fit: false, default_zoom: 10 }, view: [minor.attributes.latitude, minor.attributes.longitude, 10] });
    const rail = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const button = root.querySelector<HTMLButtonElement>(".group-rail-top button[data-level='minor']")!;
      const svg = button.querySelector<SVGSVGElement>(":scope > svg[data-level='minor']")!;
      const drawing = svg.querySelector("path")!;
      return {
        count: button.querySelectorAll("svg").length, hidden: svg.getAttribute("aria-hidden"),
        size: svg.getBoundingClientRect().width, ink: getComputedStyle(drawing).fill,
        path: drawing.getAttribute("d"), mapPath: root.querySelector(".group-spot svg[data-level='minor'] path")!.getAttribute("d"),
        pseudo: getComputedStyle(button, "::before").content, label: button.getAttribute("aria-label"), tabIndex: button.tabIndex,
      };
    });
    expect(rail).toMatchObject({ count: 1, hidden: "true", size: 14, pseudo: "none", tabIndex: 0 });
    expect(rail.path).toBeTruthy();
    expect(rail.path).toBe(rail.mapPath);
    expect(rail.ink).not.toBe("none");
    expect(rail.label).toContain(NAMES[language].minor);
  });

  it.each(["en", "fr"] as const)("keeps dense grouped targets distinct and visible in dark theme (%s)", async (language) => {
    const dense = Object.fromEntries(LEVELS.map((level) => {
      const id = `geo_location.${level}`;
      return [id, entity(id, -33 + LEVELS.indexOf(level) * 0.0002, 150, { alert_level: level === "unknown" ? "unset" : level })];
    }));
    await open({ states: dense, config: { group_markers: true }, language, dark: true });
    await page.evaluate(() => {
      const map = (document.querySelector("abc-emergency-map-card") as unknown as { _map: { setView(center: [number, number], zoom: number, options: object): void; fire(type: string): void } })._map;
      map.setView([-33, 150], 5, { animate: false });
      map.fire("zoomend");
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const report = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const spots = [...root.querySelectorAll<HTMLElement>(".group-spot.group-warning")];
      return {
        targets: root.querySelectorAll("button.group-target").length,
        spots: spots.map((spot) => spot.dataset.level),
        bounds: spots.map((spot) => { const r = spot.getBoundingClientRect(); return { width: r.width, height: r.height }; }),
        edges: spots.map((spot) => getComputedStyle(spot, "::after").borderTopColor),
        key: [...root.querySelectorAll<SVGSVGElement>(".level-legend svg")].map((svg) => svg.dataset.level),
      };
    });
    expect(report.targets).toBe(1);
    expect(report.spots).toContain("extreme");
    expect(report.bounds.every((box) => box.width === 24 && box.height === 24)).toBe(true);
    expect(report.edges.every((edge) => edge !== "rgba(0, 0, 0, 0)")).toBe(true);
    expect(report.key).toEqual(["extreme", "severe", "moderate", "minor", "unknown"]);
  });

  it("keeps every 24px hit spot and accessible detail through a transitive overlap chain", async () => {
    const offsets = [0, 19, 39, 59, 78];
    const states = pixelRow(offsets);
    await open({ states, config: { group_markers: true, auto_fit: false, default_zoom: 10 }, view: [-33, 150, 10] });
    const spots = await getSpots();
    expect(spots.map((spot) => spot.level)).toEqual(orderedLevels);
    expect(spots.map((spot) => spot.glyph ?? null)).toEqual(["extreme", null, "moderate", null, "unknown"]);
    expect(spots.map((spot) => spot.x - spots[0].x)).toEqual(offsets);
    expect(new Set(spots.map((spot) => spot.y)).size).toBe(1);
    for (const spot of spots) {
      expect(spot).toMatchObject({ width: 24, height: 24 });
      expect(spot.discDisplay === "none").toBe(!spot.glyph);
    }

    const target = await page.evaluate((coords) => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as MapCard;
      const root = card.shadowRoot!;
      const buttons = [...root.querySelectorAll<HTMLButtonElement>("button.group-target")];
      const mapRect = card._map.getContainer().getBoundingClientRect();
      return {
        zoom: card._map.getZoom(), count: buttons.length, tabIndex: buttons[0].tabIndex,
        label: buttons[0].getAttribute("aria-label"),
        points: coords.map(({ latitude, longitude }) => {
          const point = card._map.latLngToContainerPoint([latitude, longitude]);
          return { x: mapRect.x + point.x, y: mapRect.y + point.y };
        }),
      };
    }, Object.values(states).map((state) => state.attributes));
    expect(target).toMatchObject({ zoom: 10, count: 1, tabIndex: 0 });
    expect(target.label).toContain("5 nearby items");
    for (const [index, spot] of spots.entries()) {
      expect(Math.abs(spot.x - target.points[index].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(spot.y - target.points[index].y)).toBeLessThanOrEqual(1);
      const level = orderedLevels[index];
      expect(target.label).toContain(`Fixture ${level}`);
      expect(target.label).toContain(NAMES.en[level]);
    }
    const assertDetails = async () => {
      const details = await page.evaluate(() => {
        const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
        const panel = root.querySelector(".group-panel")!;
        const rows = [...panel.querySelectorAll<HTMLButtonElement>("ul > li > button.group-row")];
        return { role: panel.getAttribute("role"), label: panel.getAttribute("aria-label"),
          focus: root.activeElement === rows[0], rows: rows.map((row) => ({ text: row.textContent, tabIndex: row.tabIndex })) };
      });
      expect(details).toMatchObject({ role: "group", label: "5 nearby items", focus: true });
      expect(details.rows).toHaveLength(5);
      for (const level of orderedLevels) {
        expect(details.rows.some(({ text, tabIndex }) => tabIndex === 0 && text?.includes(`Fixture ${level}`) && text.includes(NAMES.en[level]))).toBe(true);
      }
    };
    // Click in the exposed part of a suppressed spot, outside both neighbouring hit boxes.
    await page.mouse.click(spots[3].x, spots[3].y);
    await assertDetails();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.activeElement?.matches("button.group-target"))).toBe(true);
    await page.keyboard.press("Enter");
    await assertDetails();
  });

  it("paints the warning disc under its glyph when a person shares the projected point", async () => {
    const warning = entity("geo_location.fire", -33, 150, { alert_level: "extreme", friendly_name: "Fixture fire" });
    const person = entity("person.alex", -33, 150, { friendly_name: "Fixture Alex" });
    await open({ states: { [warning.entity_id]: warning, [person.entity_id]: person },
      config: { group_markers: true, auto_fit: false, default_zoom: 10 }, view: [-33, 150, 10] });
    const [spot] = await getSpots();
    const personBox = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      const person = root.querySelector(".group-spot.group-person")!;
      const box = person.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height,
        groups: root.querySelectorAll("button.group-target").length, rail: root.querySelector(".group-rail-bottom button")?.getAttribute("aria-label") };
    });
    expect(spot).toMatchObject({ glyph: "extreme", ink: "rgb(255, 255, 255)", fill: "rgb(204, 0, 0)" });
    expect(personBox).toMatchObject({ x: spot.x, y: spot.y, width: 24, height: 24, groups: 1 });
    expect(personBox.rail).toContain("Fixture Alex");
    const png = await page.screenshot({ encoding: "base64", clip: { x: spot.x - 8, y: spot.y - 8, width: 16, height: 16 } });
    const paintedBacking = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(14, 8, 1, 1).data];
    }, png);
    expect(paintedBacking).toEqual([204, 0, 0, 255]);
    expect(contrast(spot.ink!, `rgb(${paintedBacking.slice(0, 3).join(",")})`)).toBeGreaterThanOrEqual(3);
    await page.mouse.click(spot.x, spot.y);
    const details = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      return [...root.querySelectorAll(".group-panel .group-row")].map((row) => row.textContent).join(" ");
    });
    expect(details).toContain("Fixture fire");
    expect(details).toContain("Fixture Alex");
  });
});

describe("browser contract: the legend of the warning levels (#340)", () => {
  const legend = () => page.evaluate(() => {
    const card = document.querySelector("abc-emergency-map-card")!;
    const root = card.shadowRoot!;
    const box = (element: Element) => { const { left, top, right, bottom, width, height } = element.getBoundingClientRect(); return { left, top, right, bottom, width, height }; };
    const details = root.querySelector("details.level-legend") as HTMLDetailsElement | null;
    const status = root.querySelector(".source-status ha-icon, .card-header .header-title")!;
    return details && {
      open: details.open, summary: box(details.querySelector("summary")!), row: box(details), map: box(root.querySelector(".map-wrapper")!), card: box(card),
      title: details.querySelector("summary")!.innerText.trim(), icon: box(details.querySelector("summary ha-icon")!), textStart: box(status).left,
      focused: root.activeElement === details.querySelector("summary"),
      names: [...details.querySelectorAll<HTMLElement>(".legend-name")].filter((name) => name.checkVisibility({ contentVisibilityAuto: true })).map((name) => name.innerText),
      levels: [...details.querySelectorAll("svg")].map((svg) => svg.dataset.level),
      overflowX: root.querySelector("ha-card")!.scrollWidth - root.querySelector("ha-card")!.clientWidth,
      scroll: root.querySelector("ha-card")!.scrollHeight - root.querySelector("ha-card")!.clientHeight,
    };
  });

  it.each([["en", 320], ["fr", 320], ["en", 1280], ["fr", 1280]] as const)("opens and closes with the keyboard below the map (%s, %ipx)", async (language, width) => {
    await open({ language, width });
    const closed = (await legend())!;
    expect(closed).toMatchObject({ open: false, title: language === "fr" ? "Niveaux d’alerte" : "Warning levels" });
    expect(closed.names).toEqual([]);
    expect(closed.summary.height).toBeGreaterThanOrEqual(44);
    expect(closed.row.top).toBeGreaterThanOrEqual(closed.map.bottom);
    expect(closed.icon.left).toBe(closed.textStart);

    // The legend follows the markers in the Tab order.
    for (let presses = 0; presses < 20 && !(await legend())!.focused; presses++) await page.keyboard.press("Tab");
    expect((await legend())!.focused).toBe(true);
    await page.keyboard.press("Enter");
    const opened = (await legend())!;
    const order = ["extreme", "severe", "moderate", "minor", "unknown"] as const;
    expect(opened).toMatchObject({ open: true, levels: [...order], names: order.map((level) => NAMES[language][level]), overflowX: 0 });
    expect(opened.map).toEqual(closed.map);
    expect(opened.row.right).toBeLessThanOrEqual(opened.card.right);
    await page.keyboard.press("Space");
    expect((await legend())!.open).toBe(false);
  });

  it.each(["grid", "panel"])("keeps the map, and its camera, when it opens in a fixed height (%s)", async (layout) => {
    await open({ layout, height: 376, width: 360 });
    const camera = () => page.evaluate(() => {
      const map = (document.querySelector("abc-emergency-map-card") as unknown as { _map: { getZoom(): number; getCenter(): unknown; getSize(): unknown } })._map;
      return JSON.stringify([map.getZoom(), map.getCenter(), map.getSize()]);
    });
    const closed = (await legend())!;
    const before = await camera();
    // The closed row takes its height from the map, and nothing scrolls.
    expect(closed.scroll).toBe(0);
    expect(closed.map.height).toBeGreaterThanOrEqual(200);
    const click = () => page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".level-legend summary")!.click());
    await click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await legend())!.map.height).toBe(closed.map.height);
    expect((await legend())!.scroll).toBeGreaterThan(0);
    expect(await camera()).toBe(before);
    await click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await legend())!).toMatchObject({ scroll: 0, map: { height: closed.map.height } });
    expect(await camera()).toBe(before);
  });

  it("keeps the map height with a classic desktop scrollbar, and frees it for a new card width", async () => {
    const desktop = await launch({ executablePath: process.env.CHROME_PATH!, headless: true, ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    try {
      await page.close();
      page = await desktop.newPage();
      await open({ layout: "grid", height: 376, width: 500 });
      const before = (await legend())!.map;
      await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLElement>(".level-legend summary")!.click());
      await new Promise((resolve) => setTimeout(resolve, 600));
      const opened = (await legend())!.map;
      expect(opened.width).toBeLessThan(before.width);
      expect(opened.height).toBe(before.height);
      await page.evaluate(() => { document.querySelector<HTMLElement>("abc-emergency-map-card")!.parentElement!.style.cssText = "width:400px;height:900px"; });
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect((await legend())!.map.height).toBeGreaterThan(before.height + 100);
    } finally {
      await page.close();
      await desktop.close();
      page = await browser.newPage();
    }
  });

  it("is not there with show_legend: false", async () => {
    await open({ config: { show_legend: false } });
    expect(await legend()).toBeNull();
  });
});
