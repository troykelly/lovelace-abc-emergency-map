/**
 * Headless Chromium interaction proof for the actual candidate editor source.
 * No Home Assistant runtime or public tile service is involved.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch, type Browser } from "puppeteer-core";
import { fileURLToPath } from "node:url";
import { createServer as createHttpServer } from "node:http";
import { createViteServer as createServer, type ViteDevServer } from "vitest/node";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let browser: Browser;
let vite: ViteDevServer;
let origin: string;

describe("native provider selector in Chromium (#131)", () => {
  beforeAll(async () => {
    const chromePath = process.env.CHROME_PATH;
    if (!chromePath) throw new Error("CHROME_PATH must point to Chromium; this browser suite does not skip");
    browser = await launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
    vite = await createServer({ root: ROOT, configFile: false, appType: "spa", server: { host: "127.0.0.1", port: 0 }, logLevel: "error",
      plugins: [{ name: "selector-browser-fixture", configureServer(server) {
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

  it("supports keyboard and mouse provider selection with one config event each and visible accessible focus", async () => {
    const page = await browser.newPage();
    await page.goto(origin);
    await page.addScriptTag({ type: "module", url: `${origin}/src/editor.ts` });
    await page.evaluate(async () => {
      const editor = document.createElement("abc-emergency-map-card-editor") as HTMLElement & { hass: unknown; setConfig(config: unknown): void; updateComplete: Promise<void> };
      editor.hass = { states: {} };
      editor.setConfig({ type: "custom:abc-emergency-map-card" });
      document.body.append(editor);
      await editor.updateComplete;
      (window as unknown as { editor: typeof editor }).editor = editor;
      (window as unknown as { changes: unknown[] }).changes = [];
      editor.addEventListener("config-changed", (event) => (window as unknown as { changes: unknown[] }).changes.push((event as CustomEvent).detail.config));
    });

    await page.evaluate(() => (window as unknown as { editor: HTMLElement }).editor.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!.focus());
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => (window as unknown as { changes: unknown[] }).changes.length === 1);
    const keyboard = await page.evaluate(() => {
      const editor = (window as unknown as { editor: HTMLElement }).editor;
      const select = editor.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!;
      return {
        value: select.value,
        configValue: ((window as unknown as { changes: Array<{ tile_provider: string }> }).changes[0]).tile_provider,
        eventCount: (window as unknown as { changes: unknown[] }).changes.length,
        label: editor.shadowRoot!.querySelector('label[for="tile-provider"]')?.textContent?.trim(),
        focusVisible: select.matches(":focus-visible"),
        outlineStyle: getComputedStyle(select).outlineStyle,
      };
    });
    expect(keyboard.value).toBe("osm");
    expect(keyboard.configValue).toBe("osm");
    expect(keyboard.eventCount).toBe(1);
    expect(keyboard.label).toBe("Tile Provider");
    expect(keyboard.focusVisible).toBe(true);
    expect(keyboard.outlineStyle).not.toBe("none");

    const selectHandle = await page.evaluateHandle(() => (window as unknown as { editor: HTMLElement }).editor.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider"));
    const select = selectHandle.asElement();
    if (!select) throw new Error("Provider selector not found");
    await page.evaluate((element) => { (element as HTMLSelectElement).size = 5; }, select);
    const option = await page.evaluateHandle(() => (window as unknown as { editor: HTMLElement }).editor.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!.options[2]);
    const optionElement = option.asElement();
    if (!optionElement) throw new Error("CARTO option not found");
    const bounds = await optionElement.boundingBox();
    if (!bounds) throw new Error("CARTO option has no visible bounds");
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.waitForFunction(() => (window as unknown as { changes: unknown[] }).changes.length === 2);
    const pointer = await page.evaluate(() => {
      const editor = (window as unknown as { editor: HTMLElement }).editor;
      const select = editor.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!;
      const changes = (window as unknown as { changes: Array<{ tile_provider: string }> }).changes;
      return { value: select.value, configValue: changes[1].tile_provider, eventCount: changes.length };
    });
    expect(pointer).toEqual({ value: "cartodb", configValue: "cartodb", eventCount: 2 });
    await page.close();
  });
});
