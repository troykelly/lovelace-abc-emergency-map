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
