import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { loadCSS, loadCSSWithFallback } from "./leaflet-loader";

const HA_URL = "/static/images/leaflet/leaflet.css";
const PRIMARY_URL = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const FALLBACK_URL = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css";

function linksFor(href: string): HTMLLinkElement[] {
  return Array.from(document.querySelectorAll<HTMLLinkElement>(`link[href="${href}"]`));
}

function latestLink(href: string): HTMLLinkElement {
  const links = linksFor(href);
  const link = links[links.length - 1];
  if (!link) throw new Error(`no link for ${href}`);
  return link;
}

describe("leaflet-loader CSS fallback", () => {
  beforeEach(() => {
    // happy-dom fetches and fires load/error for <link> itself. Keep its
    // fetch pending so each test fires the events it controls.
    const settings = (window as unknown as { happyDOM: { settings: Record<string, unknown> } }).happyDOM.settings;
    settings.enableCSSFileLoading = true;
    vi.spyOn(window, "fetch").mockImplementation(() => new Promise(() => {}));
    document.head.innerHTML = "";
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("(a) removes a failed local link and resolves from the bundled CSS before any CDN", async () => {
    const done = loadCSSWithFallback();
    // HA local link fails
    latestLink(HA_URL).dispatchEvent(new Event("error"));
    await expect(done).resolves.toBeUndefined();

    // The failed HA link must be gone, not counted as success
    expect(linksFor(HA_URL)).toHaveLength(0);
    // Bundled CSS (second in order) satisfies the load; no CDN link is created
    expect(linksFor(PRIMARY_URL)).toHaveLength(0);
    expect(linksFor(FALLBACK_URL)).toHaveLength(0);
    expect(document.querySelectorAll("style[data-leaflet-css-bundled]")).toHaveLength(1);
  });

  it("(b) resolves an already-loaded link without appending a new one", async () => {
    const first = loadCSS(HA_URL, "", true);
    latestLink(HA_URL).dispatchEvent(new Event("load"));
    await expect(first).resolves.toBeUndefined();
    expect(linksFor(HA_URL)).toHaveLength(1);

    const second = loadCSS(HA_URL, "", true);
    await expect(second).resolves.toBeUndefined();
    expect(linksFor(HA_URL)).toHaveLength(1);
  });

  it("(c) a retry after failure leaves at most one link per href", async () => {
    const first = loadCSS(HA_URL, "", true);
    latestLink(HA_URL).dispatchEvent(new Event("error"));
    await expect(first).rejects.toThrow("Failed to load Leaflet CSS");
    expect(linksFor(HA_URL)).toHaveLength(0);

    const retry = loadCSS(HA_URL, "", true);
    expect(linksFor(HA_URL)).toHaveLength(1);
    latestLink(HA_URL).dispatchEvent(new Event("load"));
    await expect(retry).resolves.toBeUndefined();
    expect(linksFor(HA_URL)).toHaveLength(1);
  });
});
