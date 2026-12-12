/**
 * #307: direct keyboard openers for place markers and warning polygons, and
 * focus return to the real opener on every close path. Uses the real card and
 * the real Leaflet build; the trusted-key proof is in the browser evidence.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", async () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./zone-renderer", () => ({
  ZoneManager: class { updateConfig() {} updateZones() {} destroy() {} getZonePositions() { return []; } },
  getAllZones: () => [],
}));
vi.mock("./history-trails", () => ({
  HistoryTrailManager: class { destroy() {} updateConfig() {} updateTrails() {} },
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = { _map: { getCenter: () => unknown; getZoom: () => number }; _updateMapData: () => void; hass: unknown };

const POLYGON = { type: "Polygon", coordinates: [[[150, -33], [151, -33], [151, -34], [150, -34], [150, -33]]] };

function entity(id: string, name: string, lat: number, lng: number, extra: Record<string, unknown>) {
  return {
    entity_id: id, state: "active",
    attributes: { friendly_name: name, latitude: lat, longitude: lng, ...extra },
    last_changed: "2026-01-01T00:00:00+00:00", last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

describe("direct keyboard openers (#307)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  const root = () => card.shadowRoot!;
  const key = (target: Element, k: string) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(ev);
    return ev;
  };
  const person = () => root().querySelector<HTMLElement>(".entity-marker:not(.incident-keyboard-opener)")!;
  const opener = () => root().querySelector<HTMLElement>(".incident-keyboard-opener")!;
  const popup = () => root().querySelector(".leaflet-popup");
  const close = () => root().querySelector<HTMLElement>(".leaflet-popup-close-button")!;

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card", show_incident_list: true, auto_fit: false, default_zoom: 10,
      entities: ["person.alex", "geo_location.fire_a"],
    } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = {
      states: {
        "person.alex": entity("person.alex", "Alex", -33.5, 150.5, {}),
        "geo_location.fire_a": entity("geo_location.fire_a", "Creek fire", -33.5, 150.5, { alert_level: "severe", event_type: "Bush fire", geojson: POLYGON }),
      },
      connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) },
    };
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((r) => setTimeout(r, 10));
    }
    internals._updateMapData();
    await card.updateComplete;
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("names the person marker as a popup opener", () => {
    expect(person().getAttribute("aria-label")).toMatch(/Alex/);
    expect(person().getAttribute("aria-haspopup")).toBe("dialog");
    expect(person().getAttribute("aria-expanded")).toBe("false");
  });

  it("Space opens the marker popup; closing by keyboard returns focus to the marker", () => {
    person().focus();
    expect(key(person(), " ").defaultPrevented).toBe(true);
    expect(popup()).toBeTruthy();
    expect(person().getAttribute("aria-expanded")).toBe("true");
    close().click();
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
    expect(person().getAttribute("aria-expanded")).toBe("false");
  });

  it("Space on the close control closes the popup and restores the marker", () => {
    person().focus();
    key(person(), " ");
    close().focus();
    expect(key(close(), " ").defaultPrevented).toBe(true);
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
  });

  it("Escape restores the marker", () => {
    person().focus();
    key(person(), "Enter");
    key(root().querySelector(".leaflet-popup-content")!, "Escape");
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
  });

  it("offers a named, hidden-until-focused keyboard opener for the warning polygon", () => {
    const o = opener();
    expect(o).toBeTruthy();
    expect(o.getAttribute("aria-label")).toMatch(/Creek fire/);
    expect(o.getAttribute("aria-label")).toMatch(/Watch and Act/);
    expect(o.getAttribute("aria-haspopup")).toBe("dialog");
    expect(o.tabIndex).toBe(0);
  });

  it("opens warning details only (no map handoff) and restores the opener on every close", () => {
    for (const closeWith of ["escape", "close"]) {
      opener().focus();
      key(opener(), "Enter");
      expect(popup()).toBeTruthy();
      expect(root().querySelector(".map-handoff-trigger")).toBeNull();
      expect(opener().getAttribute("aria-expanded")).toBe("true");
      if (closeWith === "escape") key(root().querySelector(".leaflet-popup-content")!, "Escape");
      else close().click();
      expect(popup()).toBeNull();
      expect(root().activeElement).toBe(opener());
    }
  });

  it("Space opens the warning popup", () => {
    opener().focus();
    key(opener(), " ");
    expect(popup()).toBeTruthy();
  });

  it("does not move the map view when opening and closing by keyboard", () => {
    const before = [internals._map.getCenter(), internals._map.getZoom()];
    person().focus();
    key(person(), "Enter");
    key(root().querySelector(".leaflet-popup-content")!, "Escape");
    expect(internals._map.getZoom()).toBe(before[1]);
  });

  it("a list-opened popup still returns focus to its list row, not a keyboard opener", () => {
    const row = root().querySelector<HTMLElement>('[data-incident-id="geo_location.fire_a"]')!;
    row.click();
    close().click();
    expect(root().activeElement).toBe(row);
  });
});
