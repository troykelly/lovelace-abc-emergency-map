import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { loadScript } from "./leaflet-loader";

const URL_A = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
const URL_B = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js";

function scriptsFor(src: string): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>("script")).filter(
    (s) => s.src === src
  );
}

function latestScript(src: string): HTMLScriptElement {
  const scripts = scriptsFor(src);
  const script = scripts[scripts.length - 1];
  if (!script) throw new Error(`no script for ${src}`);
  return script;
}

describe("leaflet-loader script leak", () => {
  beforeEach(() => {
    // happy-dom loads <script> src itself. Keep its fetch pending so the
    // test fires the load/error events it controls, as the CSS test does.
    const settings = (window as unknown as { happyDOM: { settings: Record<string, unknown> } }).happyDOM.settings;
    settings.disableJavaScriptFileLoading = false;
    settings.enableJavaScriptEvaluation = true;
    settings.suppressInsecureJavaScriptEnvironmentWarning = true;
    vi.spyOn(window, "fetch").mockImplementation(() => new Promise(() => {}));
    document.head.innerHTML = "";
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Ensure window.L is absent so loadScript does not short-circuit.
    delete (window as unknown as { L?: unknown }).L;
  });

  afterEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("(a) removes a failed script from document.head before rejecting", async () => {
    const pending = loadScript(URL_A, "");
    const failed = latestScript(URL_A);
    failed.dispatchEvent(new Event("error"));
    await expect(pending).rejects.toThrow("Failed to load Leaflet JS");
    expect(scriptsFor(URL_A)).toHaveLength(0);
    expect(failed.isConnected).toBe(false);
  });

  it("(b) keeps a successfully loaded script and resolves", async () => {
    const pending = loadScript(URL_A, "");
    latestScript(URL_A).dispatchEvent(new Event("load"));
    await expect(pending).resolves.toBeUndefined();
    expect(scriptsFor(URL_A)).toHaveLength(1);
  });

  it("(c) a retry after failure leaves at most one script for the URL", async () => {
    const first = loadScript(URL_A, "");
    latestScript(URL_A).dispatchEvent(new Event("error"));
    await expect(first).rejects.toThrow("Failed to load Leaflet JS");

    const retry = loadScript(URL_B, "");
    latestScript(URL_B).dispatchEvent(new Event("load"));
    await expect(retry).resolves.toBeUndefined();

    expect(scriptsFor(URL_A)).toHaveLength(0);
    expect(scriptsFor(URL_B)).toHaveLength(1);
    expect(document.querySelectorAll("script").length).toBe(1);
  });
});
