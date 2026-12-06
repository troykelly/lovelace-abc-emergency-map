/**
 * Card-level regression test for #115 marker visibility (F2).
 *
 * Drives ABCEmergencyMapCard._updateMapData with the real IncidentPolygonManager
 * and the real isMarkerHiddenByPolygon wiring. Only the Leaflet layer factory
 * and the marker manager are stubbed; the spy marker manager records which
 * entity IDs are given a point marker.
 *
 * Covers:
 * - show_warning_levels: false keeps every incident marker and draws no polygon.
 * - show_warning_levels: true hides a polygon incident's marker only when its
 *   polygon is actually drawn.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

// The marker manager is a spy so the test can read the entity IDs given markers.
const markerUpdates: Array<Array<{ entityId: string }>> = [];
vi.mock("./entity-markers", () => ({
  getBadgeEntityIds: () => [],
  EntityMarkerManager: class {
    updateMarkers(entities: Array<{ entityId: string }>) {
      markerUpdates.push(entities);
    }
    get markerCount() {
      return 0;
    }
    setZoomVisibility() {}
    destroy() {}
    getMarkerPositions() {
      return [];
    }
  },
  getAllEntities: (hass: { states: Record<string, unknown> }) =>
    Object.keys(hass.states).map((entityId) => ({ entityId })),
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
vi.mock("./bounds-manager", () => ({
  BoundsManager: class {
    addFitControl() {}
    destroy() {}
    updateConfig() {}
    fitToPositions() {}
  },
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
  _markerManager?: unknown;
  _incidentManager?: { isPolygonDrawn(id: string): boolean; polygonCount: number };
  _updateMapData: () => void;
  hass: unknown;
};

const POLYGON = {
  type: "Polygon",
  coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
};

function entity(id: string, geojson: unknown | undefined) {
  return {
    entity_id: id,
    state: "active",
    attributes: {
      friendly_name: id,
      latitude: -33.5,
      longitude: 151.5,
      alert_level: "severe",
      ...(geojson === undefined ? {} : { geojson }),
    },
    last_changed: "2026-01-01T00:00:00Z",
    last_updated: "2026-01-01T00:00:00Z",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

/** Leaflet layer stub: records every polygon drawn on the map. */
function installLeafletStub() {
  const drawn: unknown[] = [];
  (globalThis as unknown as { L: unknown }).L = {
    geoJSON: () => {
      const layer = {
        remove: vi.fn(),
        addData: vi.fn(),
        clearLayers: vi.fn(),
        setStyle: vi.fn(),
        bindPopup: vi.fn(),
        eachLayer: vi.fn(),
        getBounds: vi.fn(() => ({ isValid: () => true, extend: vi.fn() })),
        addTo() {
          drawn.push(layer);
          return layer;
        },
      };
      return layer;
    },
    map: vi.fn(() => ({ on: () => {}, off: () => {}, remove: () => {} })),
    tileLayer: vi.fn(() => ({ addTo: () => ({ remove: () => {} }), remove: () => {} })),
    latLng: (lat: number, lng: number) => ({ lat, lng, distanceTo: () => 0 }),
  };
  return drawn;
}

describe("ABCEmergencyMapCard marker visibility with polygons (#115 F2)", () => {
  let card: ABCEmergencyMapCard;
  let drawn: unknown[];

  beforeEach(async () => {
    markerUpdates.length = 0;
    drawn = installLeafletStub();
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
    vi.restoreAllMocks();
  });

  /** Wires the card to a map, marker and polygon manager, then renders once. */
  async function render(config: Record<string, unknown>, states: Record<string, unknown>) {
    const internals = card as unknown as Internals;
    const { IncidentPolygonManager } = await import("./incident-polygons");
    const { EntityMarkerManager } = await import("./entity-markers");

    card.setConfig({ type: "custom:abc-emergency-map-card", ...config } as never);
    internals.hass = { states } as never;
    internals._map = { on: () => {}, off: () => {}, remove: () => {}, invalidateSize: () => {}, setView: () => {} };
    internals._markerManager = new EntityMarkerManager(internals._map as never);
    internals._incidentManager = new IncidentPolygonManager(
      internals._map as never,
      { type: "custom:abc-emergency-map-card", ...config } as never
    ) as never;

    internals._updateMapData();
    return internals;
  }

  /** Entity IDs the card gave point markers in the most recent render. */
  function lastMarkerIds(): string[] {
    return (markerUpdates.at(-1) ?? []).map((e) => e.entityId).sort();
  }

  it("show_warning_levels false: every incident keeps its marker and no polygon is drawn", async () => {
    const states = {
      "geo_location.poly": entity("geo_location.poly", POLYGON),
      "geo_location.point": entity("geo_location.point", { type: "Point", coordinates: [151, -33] }),
    };

    const internals = await render({ show_warning_levels: false }, states);

    expect(lastMarkerIds()).toEqual(["geo_location.point", "geo_location.poly"]);
    expect(internals._incidentManager?.polygonCount).toBe(0);
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.poly")).toBe(false);
    expect(drawn).toHaveLength(0);
  });

  it("show_warning_levels true: a polygon incident's marker is hidden only when its polygon is drawn", async () => {
    const states = {
      "geo_location.poly": entity("geo_location.poly", POLYGON),
      "geo_location.point": entity("geo_location.point", { type: "Point", coordinates: [151, -33] }),
    };

    const internals = await render({ show_warning_levels: true }, states);

    // The polygon is drawn, so its marker is hidden; the point keeps its marker.
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.poly")).toBe(true);
    expect(lastMarkerIds()).toEqual(["geo_location.point"]);
    expect(drawn).toHaveLength(1);
  });

  it("show_warning_levels true: a polygon Leaflet refuses to draw keeps its marker", async () => {
    // Structurally valid, so the predicate alone would hide the marker, but the
    // layer throws on creation. The card must keep the marker since no polygon
    // is drawn (the drawn-polygon gate, #115 F2).
    const states = {
      "geo_location.refused": entity("geo_location.refused", POLYGON),
    };
    (globalThis as unknown as { L: { geoJSON: (...a: unknown[]) => unknown } }).L.geoJSON = () => {
      throw new Error("Invalid LatLng object");
    };

    const internals = await render({ show_warning_levels: true }, states);

    expect(internals._incidentManager?.isPolygonDrawn("geo_location.refused")).toBe(false);
    expect(lastMarkerIds()).toEqual(["geo_location.refused"]);
  });

  it("show_warning_levels true: a malformed polygon keeps its marker because nothing is drawn", async () => {
    const states = {
      "geo_location.bad": entity("geo_location.bad", {
        type: "Polygon",
        coordinates: [[["a", "b"], ["c", "d"], ["e", "f"]]],
      }),
    };

    const internals = await render({ show_warning_levels: true }, states);

    expect(internals._incidentManager?.isPolygonDrawn("geo_location.bad")).toBe(false);
    expect(lastMarkerIds()).toEqual(["geo_location.bad"]);
    expect(drawn).toHaveLength(0);
  });
});
