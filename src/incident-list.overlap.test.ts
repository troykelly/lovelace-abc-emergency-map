/**
 * Card-level test for #122: selecting one of two overlapping polygon incidents
 * from the list opens the popup of that incident's own polygon.
 *
 * Path under test (src/abc-emergency-map-card.ts):
 *   list row click -> renderIncidentList onSelect -> _selectIncident(id)
 *   -> _markerManager.openMarkerPopup(id) (false for a polygon-only incident)
 *   -> _incidentManager.openPolygonPopup(id)
 *
 * The polygon manager is real; openPolygonPopup is spied so the test records
 * the entity id it was called with. Leaflet and the marker manager are stubbed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "lit";
import type { HassEntity } from "home-assistant-js-websocket";
import type { HomeAssistant } from "custom-card-helpers";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

vi.mock("./entity-markers", () => ({
  getBadgeEntityIds: (hass: { states: Record<string, unknown> }) => Object.keys(hass.states),
  EntityMarkerManager: class {
    updateMarkers() {}
    get markerCount() {
      return 0;
    }
    setZoomVisibility() {}
    destroy() {}
    getMarkerPositions() {
      return [];
    }
    openMarkerPopup(): boolean {
      return false;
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
import { IncidentPolygonManager } from "./incident-polygons";
import { buildIncidentRows, renderIncidentList } from "./incident-list";
import type { ABCEmergencyMapCardConfig } from "./types";

type Internals = {
  _map: unknown;
  _markerManager?: unknown;
  _incidentManager?: IncidentPolygonManager;
  _selectIncident: (id: string) => void;
  _updateMapData: () => void;
  hass: unknown;
};

// Both incidents share the same polygon, so they overlap exactly.
const POLYGON = {
  type: "Polygon",
  coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
};

function entity(id: string, geojson: unknown): HassEntity {
  return {
    entity_id: id,
    state: "active",
    attributes: {
      friendly_name: id,
      latitude: -33.5,
      longitude: 151.5,
      alert_level: "severe",
      geojson,
    },
    last_changed: "2026-01-01T00:00:00Z",
    last_updated: "2026-01-01T00:00:00Z",
    context: { id: "t", parent_id: null, user_id: null },
  } as unknown as HassEntity;
}

/** Leaflet stub: enough for the polygon manager to create and store layers. */
function installLeafletStub() {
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
          return layer;
        },
      };
      return layer;
    },
    map: vi.fn(() => ({ on: () => {}, off: () => {}, remove: () => {} })),
    tileLayer: vi.fn(() => ({ addTo: () => ({ remove: () => {} }), remove: () => {} })),
    latLng: (lat: number, lng: number) => ({ lat, lng, distanceTo: () => 0 }),
  };
}

describe("card selection of overlapping polygon incidents (#122)", () => {
  let card: ABCEmergencyMapCard;
  let container: HTMLElement;

  beforeEach(async () => {
    installLeafletStub();
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
    vi.restoreAllMocks();
  });

  it("activating the row for fire_b opens the popup for geo_location.fire_b, not fire_a", async () => {
    const config = {
      type: "custom:abc-emergency-map-card",
      show_warning_levels: true,
      show_incident_list: true,
      entities: ["geo_location.fire_a", "geo_location.fire_b"],
    } as ABCEmergencyMapCardConfig;
    const states = {
      "geo_location.fire_a": entity("geo_location.fire_a", POLYGON),
      "geo_location.fire_b": entity("geo_location.fire_b", POLYGON),
    };
    const internals = card as unknown as Internals;
    card.setConfig(config as never);
    internals.hass = { states } as unknown as HomeAssistant;
    internals._map = { on: () => {}, off: () => {}, remove: () => {}, invalidateSize: () => {}, setView: () => {},
      getBounds: () => ({ contains: () => true }) };
    const { EntityMarkerManager } = await import("./entity-markers");
    internals._markerManager = new EntityMarkerManager(internals._map as never);
    internals._incidentManager = new IncidentPolygonManager(internals._map as never, config);
    internals._updateMapData();

    // Both polygons are drawn, so both overlap on the map.
    expect(internals._incidentManager.isPolygonDrawn("geo_location.fire_a")).toBe(true);
    expect(internals._incidentManager.isPolygonDrawn("geo_location.fire_b")).toBe(true);

    // Record the id each popup open is called with (call-through to the real method).
    const openSpy = vi.spyOn(IncidentPolygonManager.prototype, "openPolygonPopup");

    // Render the list the card renders, with the card's own selection callback.
    const rows = buildIncidentRows(internals.hass as HomeAssistant, ["geo_location.fire_a", "geo_location.fire_b"]);
    render(
      renderIncidentList(config, rows, (id) => internals._selectIncident(id)),
      container
    );

    const rowB = container.querySelector<HTMLButtonElement>('[data-incident-id="geo_location.fire_b"]');
    expect(rowB).not.toBeNull();
    rowB!.click();

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith("geo_location.fire_b");
    expect(openSpy).not.toHaveBeenCalledWith("geo_location.fire_a");
  });
});
