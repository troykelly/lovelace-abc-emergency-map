import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const HA_URL = "/static/images/leaflet/leaflet.css";
const PRIMARY_URL = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const FALLBACK_URL = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css";
const CDN_CSS = [PRIMARY_URL, FALLBACK_URL];

type LoaderModule = typeof import("./leaflet-loader");

function linksFor(href: string): HTMLLinkElement[] {
  return Array.from(document.querySelectorAll<HTMLLinkElement>(`link[href="${href}"]`));
}

describe("leaflet-loader bundled CSS fallback", () => {
  let loader: LoaderModule;

  beforeEach(async () => {
    const settings = (window as unknown as { happyDOM: { settings: Record<string, unknown> } }).happyDOM.settings;
    settings.enableCSSFileLoading = true;
    document.head.innerHTML = "";
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Local HA CSS and both CDNs fail, as in an offline dashboard.
    // Keep happy-dom from fetching real files; the test fires the link events itself.
    vi.spyOn(window, "fetch").mockImplementation(async () => ({ ok: false, status: 404, text: async () => "" }) as unknown as Response);
    vi.resetModules();
    loader = await import("./leaflet-loader");
  });

  afterEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("injects the bundled Leaflet CSS into a shadow root when HA and both CDNs fail", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });

    await loader.injectLeafletCSS(root);

    const style = root.querySelector<HTMLStyleElement>("style[data-leaflet-css]");
    expect(style).not.toBeNull();
    expect(style!.textContent).toContain(".leaflet-container");
    host.remove();
  });

  it("resolves the document CSS with the bundled stylesheet and creates no CDN or failed link", async () => {
    await expect(loader.loadCSSWithFallback()).resolves.toBeUndefined();
    expect(linksFor(HA_URL)).toHaveLength(0);
    expect(linksFor(PRIMARY_URL)).toHaveLength(0);
    expect(linksFor(FALLBACK_URL)).toHaveLength(0);
    const inlined = Array.from(document.querySelectorAll<HTMLStyleElement>("style[data-leaflet-css-bundled]"));
    expect(inlined).toHaveLength(1);
    expect(inlined[0]!.textContent).toContain(".leaflet-container");
  });

  it("does not request the CDN CSS URLs when the bundled CSS loads", async () => {
    const fetchSpy = vi.spyOn(window, "fetch");
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });

    await loader.injectLeafletCSS(root);

    const requested = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(requested.filter((url) => CDN_CSS.includes(url))).toEqual([]);
    expect(requested).toContain(HA_URL);
    expect(root.querySelectorAll("style[data-leaflet-css]")).toHaveLength(1);
    host.remove();
  });
});
