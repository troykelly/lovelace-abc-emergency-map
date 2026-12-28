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
const FIELDS = ["#theme-mode", "#tile-provider", "#carto_api_key", "#marker_polygon_threshold"];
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

async function start(): Promise<void> {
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
}

async function stop(): Promise<void> {
  await browser?.close();
  await vite?.close();
}

describe("editor field boundaries (#351)", () => {
  beforeAll(start, 60000);
  afterAll(stop);

  it.each([320, 360])("fits the French Auto option at %ipx and keeps native keyboard selection (#360)", async (width) => {
    const page = await open(LIGHT);
    try {
      await page.setViewport({ width, height: 850 });
      const fields = await page.evaluate(async () => {
        const editor = document.querySelector("abc-emergency-map-card-editor")! as HTMLElement & {
          hass: { locale: { language: string } }; updateComplete: Promise<boolean>;
        };
        editor.style.display = "block";
        document.body.style.margin = "0 16px";
        editor.hass = { ...editor.hass, locale: { language: "fr" } };
        await editor.updateComplete;
        const root = editor.shadowRoot!;
        const provider = root.querySelector<HTMLSelectElement>("#tile-provider")!;
        const theme = root.querySelector<HTMLSelectElement>("#theme-mode")!;
        const arrow = getComputedStyle(provider.parentElement!, "::before");
        const style = getComputedStyle(theme);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = style.font;
        const text = theme.selectedOptions[0].text;
        provider.focus();
        return { text, need: context.measureText(text).width, have: theme.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4,
          pointer: arrow.pointerEvents, shape: arrow.borderTopWidth, appearance: getComputedStyle(provider).appearance,
          label: theme.labels?.[0].textContent, overflow: document.documentElement.scrollWidth > innerWidth };
      });
      expect(fields).toMatchObject({ text: "Auto (selon Home Assistant)", label: "Mode du thème", pointer: "none", shape: "5px", appearance: "none", overflow: false });
      expect(fields.need).toBeLessThanOrEqual(fields.have);
      await page.keyboard.press("Tab");
      await page.evaluate(() => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLElement>("#theme-mode")!.focus());
      await page.keyboard.press("End");
      expect(await page.evaluate(() => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!
        .querySelector<HTMLSelectElement>("#theme-mode")!.value)).toBe("dark");
    } finally { await page.close(); }
  });

  it("rechecks the composed dialog and translucent fill on theme changes (#360)", async () => {
    const page = await open(DARK);
    try {
      for (const bg of ["#777777", "#202020", "#eeeeee"]) {
        await page.evaluate((color) => {
          document.body.style.backgroundColor = color;
          document.body.style.setProperty("--card-background-color", "transparent");
          document.body.style.setProperty("--primary-text-color", "not-a-color");
          document.body.style.setProperty("--secondary-text-color", "currentColor");
          document.body.style.setProperty("--mdc-text-field-ink-color", "transparent");
          document.body.style.setProperty("--mdc-text-field-fill-color", "rgba(255,255,255,.08)");
        }, bg);
        for (const field of FIELDS) {
          await inField(page, field, "focus");
          const seen = await read(page, field);
          expect(seen.ink).toBeGreaterThanOrEqual(4.5);
          expect(seen.line).toBeGreaterThanOrEqual(3);
          expect(seen.outlineContrast).toBeGreaterThanOrEqual(3);
        }
      }
    } finally { await page.close(); }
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

/** Text colours for the colour fields (#348): a value that is not a colour, or one that is (almost) invisible. */
const TEXT: [string, string | undefined][] = [
  ["the default", undefined], ["an invalid", "not-a-colour"], ["an empty", " "], ["a currentColor", "currentColor"],
  ["a transparent", "transparent"], ["a 10% alpha", "rgba(128, 128, 128, 0.1)"],
];
const RING_THEMES = TEXT.flatMap(([name, value]) => [["light", LIGHT], ["dark", DARK]].map(([base, theme]): [string, Theme] => [
  `${base as string} with ${name} text colour`,
  { ...(theme as Theme), ...(value === undefined ? {} : { "--primary-text-color": value }) },
]));
const COLOR_INK_THEMES: [string, Theme][] = [
  ["light defaults", LIGHT],
  ["dark defaults", DARK],
  ["cream fill only on a dark dialog", { ...DARK, "--dialog": "#fff3d6", "--card-background-color": "#fff3d6", "--primary-text-color": "#3b2a00", "--mdc-text-field-fill-color": "#ffe9b0", "--mdc-text-field-ink-color": "" }],
  ["cream fill in a dark dialog", { ...DARK, "--dialog": "#fff3d6", "--card-background-color": "#fff3d6", "--primary-text-color": "#3b2a00", "--mdc-text-field-fill-color": "#ffe9b0", "--mdc-text-field-ink-color": "rgba(255,255,255,0.87)" }],
  ["high contrast", { ...DARK, "--dialog": "#000000", "--card-background-color": "#000000", "--primary-text-color": "#ffffff", "--mdc-text-field-fill-color": "#000000", "--mdc-text-field-ink-color": "#ffffff" }],
];

async function applyTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate((variables: Theme) => {
    for (const [name, value] of Object.entries(variables)) document.documentElement.style.setProperty(name, value);
    document.body.style.background = "var(--dialog)";
    const editor = document.querySelector("abc-emergency-map-card-editor") as HTMLElement & { requestUpdate(): void; updateComplete: Promise<boolean> };
    editor.requestUpdate();
    return editor.updateComplete;
  }, theme);
}

async function nestEditorUnderHome(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = document.querySelector("abc-emergency-map-card-editor") as HTMLElement & { updateComplete: Promise<boolean> };
    const home = document.createElement("home-assistant");
    const shadow = home.attachShadow({ mode: "open" });
    const wrapper = document.createElement("div");
    const section = document.createElement("section");
    section.append(editor);
    wrapper.append(section);
    shadow.append(wrapper);
    document.body.append(home);
    await editor.updateComplete;
  });
}

function readNestedHexInk(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector("home-assistant")!.shadowRoot!.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(".color-input")!;
    const style = getComputedStyle(input);
    const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const lum = (value: string) => rgb(value).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const a = lum(style.backgroundColor), b = lum(style.color);
    return { contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), ink: style.color, fill: style.backgroundColor, inlineInk: input.style.color };
  });
}

function readHexInk(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(".color-input")!;
    const style = getComputedStyle(input);
    const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const lum = (value: string) => rgb(value).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const a = lum(style.backgroundColor), b = lum(style.color);
    return { contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), ink: style.color, fill: style.backgroundColor };
  });
}

describe("hex input text and fill contrast (#348)", () => {
  beforeAll(start, 60000);
  afterAll(stop);

  it.each(COLOR_INK_THEMES)("keeps readable hex text and caret in %s", async (_name, theme) => {
    const page = await openColours(theme);
    try {
      const seen = await read(page, ".color-input");
      expect(seen.ink).toBeGreaterThanOrEqual(4.5);
    } finally {
      await page.close();
    }
  });

  it("clears inline ink when the same editor switches from opaque cream to translucent dark fields and back", async () => {
    const page = await openColours(COLOR_INK_THEMES[2]![1]);
    try {
      const input = ".color-input";
      const state = () => page.evaluate((selector: string) => {
        const field = document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(selector)!;
        return { ink: getComputedStyle(field).color, inlineInk: field.style.color, fill: getComputedStyle(field).backgroundColor };
      }, input);
      expect((await state()).inlineInk).toBe("rgb(0, 0, 0)");
      await applyTheme(page, DARK);
      const dark = await state();
      expect(dark.inlineInk).toBe("");
      expect(dark.ink).not.toBe("rgb(0, 0, 0)");
      await applyTheme(page, COLOR_INK_THEMES[2]![1]);
      expect((await state()).inlineInk).toBe("rgb(0, 0, 0)");
    } finally {
      await page.close();
    }
  });

  it("applies paired ink when cream fill arrives after the editor has mounted", async () => {
    const page = await openColours(DARK);
    try {
      await applyTheme(page, { ...COLOR_INK_THEMES[2]![1], "--mdc-text-field-ink-color": "" });
      const seen = await readHexInk(page);
      expect(seen.contrast).toBeGreaterThanOrEqual(4.5);
      expect(seen.ink).toBe("rgb(0, 0, 0)");
      expect(seen.fill).toBe("rgb(255, 233, 176)");
    } finally {
      await page.close();
    }
  });

  it("keeps cream fill readable when only fill is themed after editor mount", async () => {
    const page = await openColours(DARK);
    try {
      await applyTheme(page, COLOR_INK_THEMES[2]![1]);
      const seen = await readHexInk(page);
      expect(seen.contrast).toBeGreaterThanOrEqual(4.5);
      expect(seen.ink).toBe("rgb(0, 0, 0)");
      expect(seen.fill).toBe("rgb(255, 233, 176)");
    } finally {
      await page.close();
    }
  });

  it("tracks a fill-only theme change on an intermediate HA shadow ancestor without an editor update", async () => {
    const page = await openColours(DARK);
    try {
      await nestEditorUnderHome(page);
      const before = await readNestedHexInk(page);
      expect(before.ink).toBe("rgba(255, 255, 255, 0.87)");
      await page.evaluate(() => {
        // Change only the intermediate div in HA's shadow tree to translucent dark fields.
        const outer = document.querySelector("home-assistant")!.shadowRoot!.querySelector("div") as HTMLElement;
        outer.style.setProperty("--dialog", "#1c1c1c");
        outer.style.setProperty("--card-background-color", "#1c1c1c");
        outer.style.setProperty("--mdc-text-field-fill-color", "rgba(255,255,255,0.05)");
        outer.style.setProperty("--mdc-text-field-ink-color", "rgba(255,255,255,0.87)");
      });
      await page.waitForFunction(() => {
        const input = document.querySelector("home-assistant")!.shadowRoot!.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(".color-input")!;
        return input.style.color === "" && getComputedStyle(input).backgroundColor === "rgba(255, 255, 255, 0.05)";
      });
      await page.evaluate(() => {
        const outer = document.querySelector("home-assistant")!.shadowRoot!.querySelector("div") as HTMLElement;
        outer.style.setProperty("--dialog", "#fff3d6");
        outer.style.setProperty("--card-background-color", "#fff3d6");
        outer.style.setProperty("--primary-text-color", "#3b2a00");
        outer.style.setProperty("--mdc-text-field-fill-color", "#ffe9b0");
        outer.style.removeProperty("--mdc-text-field-ink-color");
      });
      await page.waitForFunction(() => {
        const input = document.querySelector("home-assistant")!.shadowRoot!.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLInputElement>(".color-input")!;
        return input.style.color === "rgb(0, 0, 0)";
      });
      const after = await readNestedHexInk(page);
      expect(after.ink).toBe("rgb(0, 0, 0)");
      expect(after.fill).toBe("rgb(255, 233, 176)");
    } finally {
      await page.close();
    }
  });
});

/** Customised colours: the editor then shows the four pickers and hex fields. */
async function openColours(theme: Theme): Promise<Page> {
  const page = await open(theme);
  await page.evaluate(async () => {
    const editor = document.querySelector("abc-emergency-map-card-editor") as HTMLElement & { setConfig(config: unknown): void; updateComplete: Promise<boolean> };
    editor.setConfig({ type: "custom:abc-emergency-map-card", tile_provider: "cartodb", alert_colors: { extreme: "#cc0000" } });
    await editor.updateComplete;
  });
  return page;
}

/** The outline of an element and its contrast against the dialog. */
const ring = (page: Page, selector: string) => page.evaluate((target: string) => {
  const element = document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLElement>(target)!;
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
  const dialog = getComputedStyle(document.body).backgroundColor;
  const [a, b] = [luminance(dialog, style.outlineColor), luminance(dialog)];
  return {
    style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, radius: style.borderTopLeftRadius,
    contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
  };
}, selector);

/** Keyboard focus, so that :focus-visible applies as it does for the user. */
async function tabTo(page: Page, selector: string): Promise<void> {
  await page.evaluate((target: string) => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector<HTMLElement>(target)!.focus(), selector);
  await page.keyboard.down("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Tab");
}

describe("editor colour fields and focus rings (#348)", () => {
  beforeAll(start, 60000);
  afterAll(stop);

  it.each(RING_THEMES)("marks every field, picker and help link in the %s theme", async (_name, theme) => {
    const page = await openColours(theme);
    try {
      const poor: string[] = [];
      const check = (what: string, ok: boolean, seen: object) => { if (!ok) poor.push(`${what}: ${JSON.stringify(seen)}`); };
      const visible = (seen: Colours) => seen.line >= 3 && seen.lineWidth >= 1 && seen.lineStyle !== "none";
      for (const field of [".color-input", ...FIELDS]) {
        const rest = await read(page, field);
        check(`${field} rest`, visible(rest) && (field !== ".color-input" || rest.height === 32), rest);
        const handle = await page.evaluateHandle((selector: string) => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector(selector)!, field);
        await handle.hover();
        const hover = await read(page, field);
        check(`${field} hover`, visible(hover) && hover.lineWidth === 2, hover);
        await page.mouse.move(0, 0);
        await tabTo(page, field);
        const focus = await read(page, field);
        check(`${field} focus`, visible(focus) && focus.lineWidth === 2 && focus.outline === "solid" && focus.outlineContrast >= 3, focus);
      }

      const resting = await ring(page, ".color-picker");
      check("picker rest", resting.style === "none", resting);
      await (await page.evaluateHandle(() => document.querySelector("abc-emergency-map-card-editor")!.shadowRoot!.querySelector(".color-picker")!)).hover();
      const hovered = await ring(page, ".color-picker");
      check("picker hover", hovered.style === "none", hovered);
      await page.mouse.move(0, 0);
      await tabTo(page, ".color-picker");
      const picked = await ring(page, ".color-picker");
      check("picker focus", picked.style === "solid" && picked.width === "2px" && picked.offset === "2px" && picked.contrast >= 3, picked);

      await tabTo(page, ".native-control-help a");
      const link = await ring(page, ".native-control-help a");
      check("help link focus", link.style === "solid" && link.width === "2px" && link.radius === "2px" && link.contrast >= 3, link);
      expect(poor).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
