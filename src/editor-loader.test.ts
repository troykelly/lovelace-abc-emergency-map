/**
 * Lazy editor loader for #137: the card returns a small element synchronously
 * from getConfigElement(). The real editor loads on first use and receives the
 * hass object and config that Home Assistant sets on the loader.
 */
import { describe, it, expect } from "vitest";
import { EDITOR_LOADER_TAG, ABCEmergencyMapCardEditorLoader } from "./editor-loader";

const CONFIG = {
  type: "custom:abc-emergency-map-card",
  geometry_transitions: true,
  transition_duration: 500,
};

/** Waits until the lazy import has mounted the real editor, or fails after the timeout. */
async function waitForEditor(loader: HTMLElement, timeoutMs = 5000): Promise<HTMLElement> {
  const start = Date.now();
  for (;;) {
    const editor = loader.querySelector("abc-emergency-map-card-editor");
    if (editor) return editor as HTMLElement;
    if (Date.now() - start > timeoutMs) throw new Error("editor was not mounted");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("lazy editor loader (#137)", () => {
  it("is defined as a custom element with the loader tag", () => {
    expect(customElements.get(EDITOR_LOADER_TAG)).toBe(ABCEmergencyMapCardEditorLoader);
  });

  it("mounts the real editor and forwards hass and config once loaded", async () => {
    const loader = document.createElement(EDITOR_LOADER_TAG) as ABCEmergencyMapCardEditorLoader;
    const hass = { states: {}, localize: (k: string) => k };
    loader.hass = hass as never;
    loader.setConfig(CONFIG as never);
    document.body.appendChild(loader);

    const editor = (await waitForEditor(loader)) as HTMLElement & {
      hass: unknown;
      _config: unknown;
    };
    expect(editor.hass).toBe(hass);
    expect(editor._config).toMatchObject({ type: "custom:abc-emergency-map-card" });

    loader.remove();
  });

  it("forwards a later hass update to the mounted editor", async () => {
    const loader = document.createElement(EDITOR_LOADER_TAG) as ABCEmergencyMapCardEditorLoader;
    loader.setConfig(CONFIG as never);
    document.body.appendChild(loader);
    const editor = (await waitForEditor(loader)) as HTMLElement & { hass: unknown };

    const next = { states: { "geo_location.x": {} }, localize: (k: string) => k };
    loader.hass = next as never;

    expect(editor.hass).toBe(next);
    loader.remove();
  });
});
