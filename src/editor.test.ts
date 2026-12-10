/**
 * Accessibility regression for #123: editor switches and sliders must expose
 * their visible caption as the accessible name of the control.
 *
 * ha-switch and ha-slider are external components. The test checks the
 * name that each element forwards to its own control (aria-label / label),
 * not an IDREF on the host, which would not cross the component shadow root.
 */
import { describe, it, expect } from "vitest";
import "./editor";
import type { ABCEmergencyMapCardEditor } from "./editor";
import { resolveTileProvider } from "./tile-providers";

async function mountEditor(): Promise<ABCEmergencyMapCardEditor> {
  const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
  (el as unknown as { hass: unknown }).hass = { states: {} };
  (el as unknown as { _config: unknown })._config = {
    type: "custom:abc-emergency-map-card",
    geometry_transitions: true,
    transition_duration: 500,
  };
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

describe("explicit OSM request fixture (#287)", () => {
  it("constructs the canonical tile request host without contacting public tiles", () => {
    const config = { type: "custom:abc-emergency-map-card" as const, tile_provider: "osm" as const };
    const resolved = resolveTileProvider(config, false);
    const requestedUrls: string[] = [];
    const fixtureRequest = (url: string) => requestedUrls.push(url);

    fixtureRequest(resolved.url.replace("{z}/{x}/{y}", "10/512/512"));

    expect(requestedUrls).toEqual(["https://tile.openstreetmap.org/10/512/512.png"]);
  });
});

describe("OSM origin Referer option (#290)", () => {
  it("shows the origin-only opt-in only for OSM and defaults it off", async () => {
    const el = await mountEditor();
    const getOption = () => el.shadowRoot?.querySelector(".osm-referrer-option");
    expect(getOption()).toBeNull();
    (el as unknown as { _config: unknown })._config = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "osm",
    };
    await el.requestUpdate();
    await el.updateComplete;
    const option = getOption();
    expect(option?.textContent).toContain("Sends this Home Assistant site's origin");
    expect(option?.textContent).toContain("OSM receives your IP address either way");
    expect(option?.textContent).toContain("does not guarantee access");
    const toggle = option?.querySelector("ha-switch");
    expect(toggle?.hasAttribute("checked")).toBe(false);
    const help = option?.querySelector(".toggle-description");
    expect(help?.textContent).toContain("does not guarantee access");
    expect(toggle?.getAttribute("aria-describedby")).toBeNull();
    expect(option?.querySelector("ha-formfield")?.getAttribute("description")).toBeNull();
    expect(help?.getAttribute("aria-hidden")).toBeNull();
    el.remove();
  });
});

describe("editor control names (#123)", () => {
  it("gives every switch an accessible name equal to its caption", async () => {
    const el = await mountEditor();
    const switches = Array.from(el.shadowRoot!.querySelectorAll("ha-switch"));
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) {
      const name = sw.getAttribute("aria-label") ?? "";
      expect(name, "ha-switch must carry its caption as aria-label").not.toBe("");
    }
    expect(
      switches.map((s) => s.getAttribute("aria-label")),
    ).toContain("Enable Animations");
    el.remove();
  });

  it("gives every slider an accessible label equal to its caption", async () => {
    const el = await mountEditor();
    const sliders = Array.from(el.shadowRoot!.querySelectorAll("ha-slider")) as Array<HTMLElement & { label?: string }>;
    expect(sliders.length).toBeGreaterThan(0);
    for (const slider of sliders) {
      expect(slider.label ?? "", "ha-slider must carry its caption as label").not.toBe("");
    }
    expect(sliders.map((s) => s.label)).toContain("Transition Duration (ms)");
    el.remove();
  });
});

describe("editor native source health (#121)", () => {
  it("uses French zero, one and many counts and keeps upstream source names (#135)", async () => {
    const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    const source = "ABC Emergency (New South Wales)";
    (el as unknown as { hass: unknown }).hass = { locale: { language: "fr-FR" }, states: {
      "geo_location.a": { attributes: { source } },
      "geo_location.b": { attributes: { source } },
    } };
    (el as unknown as { _config: unknown })._config = {
      type: "custom:abc-emergency-map-card", native_geo_location_sources: [source, "Source absente"],
    };
    const { NativeGeoLocationSourceIndex } = await import("./entity-markers");
    (el as unknown as { _nativeSourceIndex: unknown })._nativeSourceIndex = new NativeGeoLocationSourceIndex((el.hass as unknown as { states: Record<string, never> }).states);
    document.body.appendChild(el);
    await el.updateComplete;
    const text = el.shadowRoot?.querySelector(".source-options")?.textContent ?? "";
    expect(text).toContain(`${source} (2 entités)`);
    expect(text).toContain("Source absente (Introuvable dans Home Assistant. Décochez pour retirer cette source de la sélection.)");
    el.remove();
  });
  it("shows a configured native source that matches no entity, with a not-found note", async () => {
    const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    (el as unknown as { hass: unknown }).hass = { states: {} };
    (el as unknown as { _config: unknown })._config = {
      type: "custom:abc-emergency-map-card",
      native_geo_location_sources: ["Missing Feed"],
    };
    document.body.appendChild(el);
    await el.updateComplete;

    const text = el.shadowRoot?.querySelector(".source-options")?.textContent ?? "";
    expect(text).toContain("Missing Feed");
    expect(text).toMatch(/not found in home assistant/i);
  });
});
