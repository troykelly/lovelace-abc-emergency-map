/**
 * Card-level test for #122 acceptance "return focus predictably on close".
 *
 * Path under test (src/abc-emergency-map-card.ts):
 *   list row activation -> _selectIncident(id) (records _listOpenerId)
 *   -> map "popupclose" event -> handler registered in _initializeMap
 *   -> _restoreListFocus() (focuses the opener row in the shadow root)
 *
 * The real card creates the real Leaflet map through _initializeMap. The
 * popupclose event is fired on that live map with Leaflet's own fire(), so the
 * listener the production code registered is the one that runs.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", async () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./zone-renderer", () => ({
  ZoneManager: class {
    updateConfig() {}
    updateZones() {}
    destroy() {}
    getZonePositions() {
      return [];
    }
  },
  getAllZones: () => [],
}));
vi.mock("./history-trails", () => ({
  HistoryTrailManager: class {
    destroy() {}
    updateConfig() {}
    updateTrails() {}
  },
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  _map: unknown;
  _updateMapData: () => void;
  _selectIncident: (id: string) => void;
  hass: unknown;
};

const POLYGON = {
  type: "Polygon",
  coordinates: [[[150, -33], [151, -33], [151, -34], [150, -34], [150, -33]]],
};

function entity(id: string, lat: number, lng: number, geojson: unknown) {
  return {
    entity_id: id,
    state: "active",
    attributes: {
      friendly_name: id,
      latitude: lat,
      longitude: lng,
      alert_level: "severe",
      geojson,
    },
    last_changed: "2026-01-01T00:00:00+00:00",
    last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

function hassFor() {
  return {
    states: {
      "geo_location.fire_a": entity("geo_location.fire_a", -33.5, 150.5, POLYGON),
      "geo_location.fire_b": entity("geo_location.fire_b", -33.6, 150.6, POLYGON),
    },
    connection: {
      subscribeEvents: () => Promise.resolve(() => {}),
      subscribeMessage: () => Promise.resolve(() => {}),
    },
  };
}

describe("ABCEmergencyMapCard focus return on popup close (#122)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;

    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: true,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a", "geo_location.fire_b"],
    } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = hassFor();
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    expect(internals._map).toBeTruthy();
    internals._updateMapData();
    await card.updateComplete;
  });

  afterEach(() => {
    card.remove();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  function rowFor(id: string): HTMLButtonElement {
    const row = card.shadowRoot?.querySelector<HTMLButtonElement>(`[data-incident-id="${id}"]`);
    expect(row).toBeTruthy();
    return row!;
  }

  it("after a list row opens a popup, popupclose moves focus to that incident's row", () => {
    const rowB = rowFor("geo_location.fire_b");
    const rowA = rowFor("geo_location.fire_a");

    // Focus starts on another row, so a move to rowB is observable.
    rowA.focus();
    expect(card.shadowRoot?.activeElement).toBe(rowA);

    // Activate the row for fire_b through the card's selection path.
    rowB.click();

    // Simulate the map closing the popup: the real popupclose listener runs.
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});

    expect(card.shadowRoot?.activeElement).toBe(rowB);
    expect(card.shadowRoot?.activeElement).not.toBe(rowA);
  });

  it("popupclose for a popup not opened from the list does not move focus to any row", () => {
    const rowA = rowFor("geo_location.fire_a");
    const rowB = rowFor("geo_location.fire_b");

    // No row was activated, so _listOpenerId is unset. Focus sits on rowA.
    rowA.focus();
    expect(card.shadowRoot?.activeElement).toBe(rowA);

    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});

    // Focus stays where it was; no row was moved to.
    expect(card.shadowRoot?.activeElement).toBe(rowA);
    expect(card.shadowRoot?.activeElement).not.toBe(rowB);
    const focusedIsRow = card.shadowRoot?.activeElement?.hasAttribute("data-incident-id") ?? false;
    expect(focusedIsRow).toBe(true); // rowA, the pre-existing focus, not a restored row
  });

  it("a second popupclose after restore does not move focus again", () => {
    const rowB = rowFor("geo_location.fire_b");
    const rowA = rowFor("geo_location.fire_a");

    rowB.click();
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});
    expect(card.shadowRoot?.activeElement).toBe(rowB);

    // Opener is consumed by the first close; a later close must not re-focus rowB.
    rowA.focus();
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});
    expect(card.shadowRoot?.activeElement).toBe(rowA);
  });
});
