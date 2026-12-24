import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const HA_URL = "/static/images/leaflet/leaflet.css";
const CDN_HOST_PATTERN = /unpkg\.com|jsdelivr\.net/;

type LoaderModule = typeof import("./leaflet-loader");

function cdnScripts(): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>("script")).filter((s) =>
    CDN_HOST_PATTERN.test(s.getAttribute("src") ?? "")
  );
}

function cdnLinks(): HTMLLinkElement[] {
  return Array.from(document.querySelectorAll<HTMLLinkElement>("link")).filter((l) =>
    CDN_HOST_PATTERN.test(l.getAttribute("href") ?? "")
  );
}

function fakeCSSResponse(body: string): Response {
  return { ok: true, status: 200, text: async () => body } as unknown as Response;
}

describe("leaflet-loader bundled Leaflet and CSS sharing", () => {
  let loader: LoaderModule;

  beforeEach(async () => {
    const settings = (window as unknown as { happyDOM: { settings: Record<string, unknown> } }).happyDOM.settings;
    settings.enableCSSFileLoading = true;
    settings.disableJavaScriptFileLoading = false;
    settings.enableJavaScriptEvaluation = true;
    settings.suppressInsecureJavaScriptEnvironmentWarning = true;
    document.head.innerHTML = "";
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    delete (window as unknown as { L?: unknown }).L;
    // Fresh module state (singleton promise and CSS cache) for each test.
    vi.resetModules();
    loader = await import("./leaflet-loader");
  });

  afterEach(() => {
    document.head.innerHTML = "";
    delete (window as unknown as { L?: unknown }).L;
    vi.restoreAllMocks();
  });

  it("uses the bundled leaflet package before any public CDN when window.L is absent", async () => {
    // Keep happy-dom from fetching real files; fire the HA CSS link load ourselves.
    vi.spyOn(window, "fetch").mockImplementation(() => new Promise(() => {}));
    const timer = setInterval(() => {
      document
        .querySelector<HTMLLinkElement>(`link[href="${HA_URL}"]`)
        ?.dispatchEvent(new Event("load"));
    }, 5);

    const pending = loader.loadLeaflet();
    try {
      await pending;
    } finally {
      clearInterval(timer);
    }

    expect(cdnScripts()).toHaveLength(0);
    expect(cdnLinks()).toHaveLength(0);
    const globalL = (window as unknown as { L?: { version?: unknown } }).L;
    expect(typeof globalL?.version).toBe("string");
    await expect(pending).resolves.toBeDefined();
  });

  it("fetches Leaflet CSS once per document when two shadow roots inject concurrently", async () => {
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => fakeCSSResponse(".leaflet-container{}"));

    const hostA = document.createElement("div");
    const hostB = document.createElement("div");
    document.body.append(hostA, hostB);
    const rootA = hostA.attachShadow({ mode: "open" });
    const rootB = hostB.attachShadow({ mode: "open" });

    await Promise.all([loader.injectLeafletCSS(rootA), loader.injectLeafletCSS(rootB)]);

    const cssFetches = fetchSpy.mock.calls.filter(([input]) => String(input) === HA_URL);
    expect(cssFetches).toHaveLength(1);
    expect(rootA.querySelectorAll("style[data-leaflet-css]")).toHaveLength(1);
    expect(rootB.querySelectorAll("style[data-leaflet-css]")).toHaveLength(1);
    hostA.remove();
    hostB.remove();
  });

  it("injects the CSS once when two calls for one card run at the same time (#337)", async () => {
    vi.spyOn(window, "fetch").mockImplementation(async () => fakeCSSResponse(".leaflet-container{}"));
    const root = document.createElement("div").attachShadow({ mode: "open" });

    await Promise.all([loader.injectLeafletCSS(root), loader.injectLeafletCSS(root)]);

    expect(root.querySelectorAll("style[data-leaflet-css]")).toHaveLength(1);
  });
});
