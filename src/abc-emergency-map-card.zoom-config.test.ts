/**
 * Card-level test for #124 acceptance "Adding, changing and removing
 * marker_min_zoom updates current markers and listener ownership immediately;
 * no duplicate listeners."
 *
 * Path under test (src/abc-emergency-map-card.ts):
 *   setConfig(config) -> reconcile zoomend listener ownership with
 *   config.marker_min_zoom (when the map exists).
 *
 * The real card creates the real Leaflet map through _initializeMap. Listener
 * counts are read from the live map's own registry (map._events.zoomend), so
 * the listeners Leaflet actually holds are what the assertions check.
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
  _boundZoomHandler?: () => void;
  _updateMapData: () => void;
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
    },
    connection: {
      subscribeEvents: () => Promise.resolve(() => {}),
      subscribeMessage: () => Promise.resolve(() => {}),
    },
  };
}

/**
 * Number of zoomend listeners on the live Leaflet map that are the card's own
 * handler. Leaflet's internals also register zoomend listeners, so the raw
 * count is not used; only entries whose fn is the card's handler are counted.
 */
function zoomendCount(map: unknown, handler: (() => void) | undefined): number {
  if (!handler) return 0;
  const events = (map as { _events?: Record<string, { fn: unknown }[] | undefined> })._events;
  return events?.zoomend?.filter((l) => l.fn === handler).length ?? 0;
}

describe("ABCEmergencyMapCard zoomend ownership follows marker_min_zoom (#124)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  async function mountCard(extra: Record<string, unknown>): Promise<void> {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: false,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a"],
      ...extra,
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
  }

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
  });

  afterEach(() => {
    card?.remove();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("attaches the zoomend listener when marker_min_zoom is added at runtime", async () => {
    await mountCard({});
    // Initialised without marker_min_zoom: no zoom listener yet.
    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(0);
    expect(internals._boundZoomHandler).toBeUndefined();

    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: false,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a"],
      marker_min_zoom: 12,
    } as never);

    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(1);
    expect(internals._boundZoomHandler).toBeTypeOf("function");
  });

  it("detaches the zoomend listener when marker_min_zoom is removed at runtime", async () => {
    await mountCard({ marker_min_zoom: 12 });
    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(1);

    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: false,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a"],
    } as never);

    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(0);
    expect(internals._boundZoomHandler).toBeUndefined();
  });

  it("keeps exactly one zoomend listener when marker_min_zoom changes repeatedly", async () => {
    await mountCard({ marker_min_zoom: 12 });
    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(1);

    const base = {
      type: "custom:abc-emergency-map-card",
      show_incident_list: false,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a"],
    };
    card.setConfig({ ...base, marker_min_zoom: 13 } as never);
    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(1);

    card.setConfig({ ...base, marker_min_zoom: 14 } as never);
    expect(zoomendCount(internals._map, internals._boundZoomHandler)).toBe(1);
  });
});
