/**
 * Boundary contrast of the editor's native fields (#351), in Chromium with the
 * editor source. Colours are painted on a canvas, so translucent theme colours
 * are measured as the user sees them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch, type Browser, type Page } from "puppeteer-core";
import { fileURLToPath } from "node:url";
import { createViteServer as createServer, type Vite } from "vitest/node";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIELDS = ["#tile-provider", "#carto_api_key", "#marker_polygon_threshold"];
let browser: Browser;
let vite: Vite.ViteDevServer;
let origin: string;

type Theme = Record<string, string>;
/** Values that Home Assistant 2026.2 sets on its edit dialog. */
const LIGHT: Theme = {
  "--dialog": "#ffffff", "--card-background-color": "#ffffff", "--primary-text-color": "#141414", "--secondary-text-color": "#5e5e5e",
  "--secondary-background-color": "#e5e5e5", "--primary-color": "#009ac7", "--outline-color": "rgba(0, 0, 0, 0.12)", "--divider-color": "rgba(0, 0, 0, 0.12)",
  "--mdc-text-field-fill-color": "rgb(245, 245, 245)", "--mdc-text-field-ink-color": "rgba(0, 0, 0, 0.87)",
  "--mdc-text-field-label-ink-color": "rgba(0, 0, 0, 0.6)", "--mdc-text-field-idle-line-color": "rgba(0, 0, 0, 0.42)",
};
const DARK: Theme = {
  ...LIGHT, "--dialog": "#1c1c1c", "--card-background-color": "#1c1c1c", "--primary-text-color": "#e1e1e1", "--secondary-text-color": "#9b9b9b",
  "--secondary-background-color": "#282828", "--outline-color": "rgba(225, 225, 225, 0.12)", "--divider-color": "rgba(225, 225, 225, 0.12)",
  "--mdc-text-field-fill-color": "rgba(255, 255, 255, 0.05)", "--mdc-text-field-ink-color": "rgba(255, 255, 255, 0.87)",
  "--mdc-text-field-label-ink-color": "rgba(255, 255, 255, 0.6)", "--mdc-text-field-idle-line-color": "rgba(255, 255, 255, 0.42)",
};
const LIGHT_FIELD = Object.fromEntries(Object.entries(LIGHT).filter(([name]) => name.startsWith("--mdc")));
const DARK_FIELD = { "--mdc-text-field-fill-color": "#222222", "--mdc-text-field-ink-color": "#ffffff", "--mdc-text-field-idle-line-color": "#444444" };
const CLEAR = { "--card-background-color": "transparent", "--mdc-text-field-fill-color": "transparent" };
const THEMES: [string, Theme][] = [
  ["light", LIGHT],
  ["dark", DARK],
  ["dark with light fields", { ...DARK, ...LIGHT_FIELD }],
  ["light with dark fields", { ...LIGHT, ...DARK_FIELD }],
  ["light with transparent fields and cards", { ...LIGHT, ...CLEAR }],
  ["dark with transparent fields and cards", { ...DARK, ...CLEAR }],
  ["blue", { ...DARK, "--dialog": "#0d3b66", "--card-background-color": "#0d3b66", "--primary-text-color": "#ffffff", "--secondary-text-color": "#c9d6e3", "--mdc-text-field-fill-color": "#14507f" }],
  ["faint text (4.5:1)", { ...LIGHT, "--primary-text-color": "#767676", "--secondary-text-color": "#767676" }],
  ["cream", { ...LIGHT, "--dialog": "#fff3d6", "--card-background-color": "#fff3d6", "--primary-text-color": "#3b2a00", "--secondary-text-color": "#6b5520", "--mdc-text-field-fill-color": "#ffe9b0" }],
];
/** Broken theme values: each makes a declaration that uses it invalid, and a var() fallback does not help. */
const BROKEN: [string, Theme][] = Object.entries({ invalid: "not-a-colour", currentColor: "currentColor", empty: " ", inherit: "inherit" })
  .flatMap(([name, value]) => [["light", LIGHT], ["dark", DARK]].map(([base, theme]): [string, Theme] =>
    [`${base as string} with ${name} text colour`, { ...(theme as Theme), "--primary-text-color": value }]));

interface Colours { line: number; lineWidth: number; lineStyle: string; ink: number; option: number | null; height: number; outline: string; outlineContrast: number }

const read = (page: Page, selector: string) => page.evaluate((field: string): Colours => {
  const root = document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!;
  const element = root.querySelector<HTMLElement>(field)!;
  const style = getComputedStyle(element);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const luminance = (...layers: string[]) => {
    context.clearRect(0, 0, 1, 1);
    for (const layer of layers) { context.fillStyle = layer; context.fillRect(0, 0, 1, 1); }
    const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const dialog = getComputedStyle(document.body).backgroundColor;
  const edge = getComputedStyle(element.closest(".native-field") ?? element, element.closest(".native-field") ? "::after" : undefined);
  const option = element.querySelector("option");
  const list = option && getComputedStyle(option);
  return {
    line: contrast(luminance(dialog, style.backgroundColor, edge.borderBottomColor), luminance(dialog)),
    lineWidth: parseFloat(edge.borderBottomWidth), lineStyle: edge.borderBottomStyle,
    ink: contrast(luminance(dialog, style.backgroundColor, style.color), luminance(dialog, style.backgroundColor)),
    // The browser draws the open list on white, with the field's fill under the options.
    option: list && contrast(luminance("#ffffff", style.backgroundColor, list.backgroundColor, list.color), luminance("#ffffff", style.backgroundColor, list.backgroundColor)),
    height: element.getBoundingClientRect().height,
    outline: edge.outlineStyle, outlineContrast: contrast(luminance(dialog, edge.outlineColor), luminance(dialog)),
  };
}, selector);

async function open(theme: Theme): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: 500, height: 900 });
  await page.goto(origin);
  await page.addScriptTag({ type: "module", url: `${origin}/src/editor.ts` });
  await page.evaluate(async (variables: Theme) => {
    for (const [name, value] of Object.entries(variables)) document.documentElement.style.setProperty(name, value);
    document.body.style.background = "var(--dialog)";
    const editor = document.createElement("abc-emergency-map-card-editor") as HTMLElement & { hass: unknown; setConfig(config: unknown): void; updateComplete: Promise<boolean> };
    editor.hass = { states: {} };
    editor.setConfig({ type: "custom:abc-emergency-map-card", tile_provider: "cartodb" });
    document.body.append(editor);
    await editor.updateComplete;
  }, theme);
  return page;
}

const inField = (page: Page, selector: string, action: "focus" | "disable") => page.evaluate((field: string, what: string) => {
  const element = document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(field)!;
  if (what === "focus") element.focus();
  else element.disabled = true;
}, selector, action);

describe("editor field boundaries (#351)", () => {
  beforeAll(async () => {
    const chromePath = process.env.CHROME_PATH;
    if (!chromePath) throw new Error("CHROME_PATH must point to Chromium; this browser suite does not skip");
    browser = await launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
    vite = await createServer({ root: ROOT, configFile: false, appType: "spa", server: { host: "127.0.0.1", port: 0 }, logLevel: "error",
      // Pre-bundling on a cold cache reloads the page while a test runs.
      optimizeDeps: { noDiscovery: true },
      plugins: [{ name: "field-browser-fixture", configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url !== "/") return next();
          response.setHeader("Content-Type", "text/html");
          response.end("<!doctype html><html><body></body></html>");
        });
      } }],
    });
    await vite.listen();
    const address = vite.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Vite server did not expose a TCP address");
    origin = `http://127.0.0.1:${address.port}`;
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    await vite?.close();
  });

  it.each([...THEMES, ...BROKEN])("has a visible line, readable text and clear states in the %s theme", async (_name, theme) => {
    const page = await open(theme);
    try {
      const poor: string[] = [];
      const check = (state: string, field: string, seen: Colours, ok: boolean) => {
        if (!ok) poor.push(`${field} ${state}: line ${seen.line.toFixed(2)} ${seen.lineWidth}px ${seen.lineStyle}, text ${seen.ink.toFixed(2)}, list ${seen.option?.toFixed(2)}, ${seen.height}px, ${seen.outline} ${seen.outlineContrast.toFixed(2)}`);
      };
      const visible = (seen: Colours) => seen.line >= 3 && seen.lineWidth >= 1 && seen.lineStyle !== "none";
      for (const field of FIELDS) {
        const rest = await read(page, field);
        // 56px and one line at the bottom, like the Home Assistant fields beside them.
        check("rest", field, rest, visible(rest) && rest.ink >= 4.5 && (rest.option ?? 21) >= 4.5 && rest.height === 56);

        const handle = await page.evaluateHandle((selector: string) => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector(selector)!, field);
        await handle.hover();
        const hover = await read(page, field);
        check("hover", field, hover, visible(hover) && hover.lineWidth > rest.lineWidth);
        await page.mouse.move(0, 0);

        await inField(page, field, "focus");
        const focus = await read(page, field);
        check("focus", field, focus, visible(focus) && focus.lineWidth > rest.lineWidth && focus.outline === "solid" && focus.outlineContrast >= 3);

        await inField(page, field, "disable");
        const disabled = await read(page, field);
        check("disabled", field, disabled, visible(disabled) && disabled.lineStyle !== rest.lineStyle);
      }
      expect(poor).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
