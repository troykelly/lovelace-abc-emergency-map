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
}

let server: Server;
let origin: string;
let browser: Browser;
let page: Page;
let external: string[];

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

async function open({ states = ROW, config = {}, language = "en", dark = false, width = 480, layout, height }: Options = {}): Promise<void> {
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
  await page.waitForFunction((count, grouped) => {
    const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
    const w = window as unknown as { __at?: { key: string; since: number } };
    const icons = [...root.querySelectorAll(grouped ? ".group-spot.group-warning" : ".leaflet-marker-icon.entity-marker")];
    const key = icons.map((icon) => { const r = icon.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; }).join();
    if (!grouped && icons.length !== count || w.__at?.key !== key) {
      w.__at = { key, since: performance.now() };
      return false;
    }
    return performance.now() - w.__at.since > 500;
  }, { timeout: 20000, polling: 100 }, Object.keys(states).length, config.group_markers === true);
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
  const grouped = Object.fromEntries(LEVELS.map((level, index) => {
    const id = `geo_location.${level}`;
    return [id, entity(id, -33, 150 + index * 0.0001, { alert_level: level === "unknown" ? "critical" : level, friendly_name: `Fixture ${level}-${index}` })];
  }));

  it.each(["en", "fr"] as const)("shows every separated level in true grouped mode and matching key (%s)", async (language) => {
    await open({ states: grouped, config: { group_markers: true, default_zoom: 10 }, language });
    await page.evaluate(() => {
      const card = document.querySelector("abc-emergency-map-card") as unknown as { _map: { setView(center: [number, number], zoom: number, options: object): void } };
      card._map.setView([-33, 150], 10, { animate: false });
    });
    await page.waitForFunction(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelectorAll(".group-spot.group-warning").length >= 1);
    const report = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      return {
        rails: root.querySelectorAll(".group-rail-top button").length,
        regions: root.querySelectorAll(".group-rail").length,
        targets: root.querySelectorAll("button.group-target").length,
        spots: [...root.querySelectorAll<HTMLElement>(".group-spot.group-warning")].map((spot) => ({ level: spot.dataset.level, glyph: spot.querySelector("svg")?.dataset.level, rect: (() => { const r = spot.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })(), fill: spot.style.getPropertyValue("--group-fill"), ink: spot.style.getPropertyValue("--group-ink"), edge: spot.style.getPropertyValue("--group-edge") })),
        key: [...root.querySelectorAll<SVGSVGElement>(".level-legend svg")].map((svg) => svg.dataset.level),
        keyboard: [...root.querySelectorAll<HTMLButtonElement>("button.group-target")].every((button) => button.getAttribute("type") === "button" && button.tabIndex === 0 && button.getAttribute("aria-label") !== null),
      };
    });
    expect(report.rails).toBe(4);
    expect(report.regions).toBe(2);
    expect(report.targets).toBe(1);
    expect(report.spots).toHaveLength(1);
    expect(report.spots[0].level).toBe("extreme");
    expect(report.spots.every((spot) => spot.level === spot.glyph)).toBe(true);
    for (let i = 0; i < report.spots.length; i++) {
      for (let j = i + 1; j < report.spots.length; j++) {
        const a = report.spots[i].rect, b = report.spots[j].rect;
        expect(Math.max(Math.abs((a.x + a.width / 2) - (b.x + b.width / 2)), Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)))).toBeGreaterThanOrEqual(24);
      }
    }
    expect(report.spots.every((spot) => spot.ink && spot.fill && spot.edge && contrast(spot.ink, spot.fill) >= 3)).toBe(true);
    expect(report.key).toEqual(["extreme", "severe", "moderate", "minor", "unknown"]);
    expect(report.keyboard).toBe(true);
    await page.evaluate(() => document.querySelector("abc-emergency-map-card")!.shadowRoot!.querySelector<HTMLButtonElement>("button.group-target")!.click());
    const list = await page.evaluate(() => {
      const root = document.querySelector("abc-emergency-map-card")!.shadowRoot!;
      return {
        count: root.querySelectorAll(".group-panel .group-row").length,
        text: root.querySelector(".group-panel")?.textContent ?? "",
        aria: root.querySelector("button.group-target")?.getAttribute("aria-label") ?? "",
      };
    });
    expect(list.count).toBe(5);
    for (const level of LEVELS) expect(list.text.toLowerCase()).toContain(NAMES[language][level].toLowerCase());
    expect(list.aria).toContain(language === "en" ? "5 nearby items" : "5 éléments proches");
    expect(list.aria).toContain(NAMES[language].extreme);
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
