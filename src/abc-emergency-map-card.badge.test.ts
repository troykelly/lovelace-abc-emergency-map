/**
 * Card-level regression test for #128.
 *
 * Drives ABCEmergencyMapCard._updateMapData with a stubbed marker manager that
 * returns the configured entities. Checks that the badge counts only
 * geo_location incidents and that incidents present at first render are not
 * new.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

vi.mock("./entity-markers", () => ({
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
  _updateMapData: () => void;
  _badgeState: { count: number; newCount: number };
  hass: unknown;
  _config: unknown;
};

describe("ABCEmergencyMapCard incident badge (#128)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  beforeEach(async () => {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card" } as never);
    internals = card as unknown as Internals;
    internals._map = {};
    // Entity collection runs only when the marker manager exists (set at map init).
    internals._markerManager = {
      updateMarkers() {},
      setZoomVisibility() {},
      destroy() {},
      getMarkerPositions() {
        return [];
      },
    };
  });

  afterEach(() => {
    card.remove();
  });

  function setStates(ids: string[] | Record<string, unknown>): void {
    const list = Array.isArray(ids) ? ids : Object.keys(ids);
    const states: Record<string, unknown> = {};
    for (const id of list) {
      states[id] = { entity_id: id, state: "active", attributes: {} };
    }
    internals.hass = { states, connection: {} };
  }

  it("does not count device trackers as incidents", () => {
    setStates(["geo_location.fire_a", "device_tracker.phone"]);
    internals._updateMapData();
    expect(internals._badgeState.count).toBe(1);
  });

  it("does not mark incidents present at first render as new", () => {
    setStates(["geo_location.fire_a", "geo_location.flood_b"]);
    internals._updateMapData();
    expect(internals._badgeState.count).toBe(2);
    expect(internals._badgeState.newCount).toBe(0);
  });

  it("marks an incident that appears after first render as new", () => {
    setStates(["geo_location.fire_a"]);
    internals._updateMapData();

    setStates(["geo_location.fire_a", "geo_location.flood_c"]);
    internals._updateMapData();
    expect(internals._badgeState.count).toBe(2);
    expect(internals._badgeState.newCount).toBe(1);
  });
});
