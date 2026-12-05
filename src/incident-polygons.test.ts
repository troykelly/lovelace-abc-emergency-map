/**
 * Unit tests for incident-polygons.ts - hasPolygonData function
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { hasPolygonData, IncidentPolygonManager } from "./incident-polygons";
import type { HassEntity } from "home-assistant-js-websocket";

/**
 * Helper to create a mock HassEntity with specific attributes
 */
function createMockEntity(
  attributes: Record<string, unknown>
): HassEntity {
  return {
    entity_id: "geo_location.test",
    state: "active",
    attributes: {
      friendly_name: "Test Entity",
      ...attributes,
    },
    last_changed: new Date().toISOString(),
    last_updated: new Date().toISOString(),
    context: {
      id: "test",
      parent_id: null,
      user_id: null,
    },
  };
}

describe("hasPolygonData", () => {
  describe("polygon geometry types", () => {
    it("should return true for Polygon geometry in geojson attribute", () => {
      const entity = createMockEntity({
        geojson: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              [0, 0],
            ],
          ],
        },
      });

      expect(hasPolygonData(entity)).toBe(true);
    });

    it("should return true for MultiPolygon geometry", () => {
      const entity = createMockEntity({
        geojson: {
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
                [0, 0],
              ],
            ],
          ],
        },
      });

      expect(hasPolygonData(entity)).toBe(true);
    });

    it("should return true for GeometryCollection", () => {
      const entity = createMockEntity({
        geojson: {
          type: "GeometryCollection",
          geometries: [],
        },
      });

      expect(hasPolygonData(entity)).toBe(true);
    });

    it("should return true for Polygon in geometry attribute", () => {
      const entity = createMockEntity({
        geometry: {
          type: "Polygon",
          coordinates: [],
        },
      });

      expect(hasPolygonData(entity)).toBe(true);
    });
  });

  describe("point geometry types", () => {
    it("should return false for Point geometry", () => {
      const entity = createMockEntity({
        geojson: {
          type: "Point",
          coordinates: [0, 0],
        },
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should return false for Point in geometry attribute", () => {
      const entity = createMockEntity({
        geometry: {
          type: "Point",
          coordinates: [0, 0],
        },
      });

      expect(hasPolygonData(entity)).toBe(false);
    });
  });

  describe("geometry_type attribute fallback", () => {
    it("should use geometry_type when geojson has no type", () => {
      const entity = createMockEntity({
        geojson: { coordinates: [] },
        geometry_type: "Polygon",
      });

      expect(hasPolygonData(entity)).toBe(true);
    });

    it("should return false when geometry_type is Point", () => {
      const entity = createMockEntity({
        geojson: { coordinates: [] },
        geometry_type: "Point",
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should prefer geojson.type over geometry_type", () => {
      const entity = createMockEntity({
        geojson: {
          type: "Point",
          coordinates: [0, 0],
        },
        geometry_type: "Polygon",
      });

      // Should use geojson.type (Point), not geometry_type (Polygon)
      expect(hasPolygonData(entity)).toBe(false);
    });
  });

  describe("missing geometry", () => {
    it("should return false when no geometry attributes present", () => {
      const entity = createMockEntity({
        latitude: 0,
        longitude: 0,
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should return false when geojson is null", () => {
      const entity = createMockEntity({
        geojson: null,
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should return false when geojson is undefined", () => {
      const entity = createMockEntity({
        geojson: undefined,
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should return false when both geojson and geometry are empty objects", () => {
      const entity = createMockEntity({
        geojson: {},
        geometry: {},
      });

      expect(hasPolygonData(entity)).toBe(false);
    });
  });

  describe("line geometry types", () => {
    it("should return false for LineString geometry", () => {
      const entity = createMockEntity({
        geojson: {
          type: "LineString",
          coordinates: [
            [0, 0],
            [1, 1],
          ],
        },
      });

      expect(hasPolygonData(entity)).toBe(false);
    });

    it("should return false for MultiLineString geometry", () => {
      const entity = createMockEntity({
        geojson: {
          type: "MultiLineString",
          coordinates: [
            [
              [0, 0],
              [1, 1],
            ],
          ],
        },
      });

      expect(hasPolygonData(entity)).toBe(false);
    });
  });

  describe("edge cases", () => {
    it("should handle geojson attribute preference over geometry", () => {
      const entity = createMockEntity({
        geojson: {
          type: "Polygon",
          coordinates: [],
        },
        geometry: {
          type: "Point",
          coordinates: [0, 0],
        },
      });

      // Should use geojson (Polygon), not geometry (Point)
      expect(hasPolygonData(entity)).toBe(true);
    });

    it("should handle unknown geometry types", () => {
      const entity = createMockEntity({
        geojson: {
          type: "CustomType",
          coordinates: [],
        },
      });

      expect(hasPolygonData(entity)).toBe(false);
    });
  });
});

/**
 * Regression test for #98: an unrelated refresh must not remove and re-create
 * an unchanged incident layer, because Leaflet closes a popup bound to a layer
 * when that layer is removed.
 */
describe("IncidentPolygonManager keeps unchanged popups open (#98)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string, headline: string, geojson: unknown = polygon) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: headline,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        geojson,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  function makeHass(states: Record<string, unknown>) {
    return { states } as never;
  }

  let layers: Array<{ remove: ReturnType<typeof vi.fn>; addData: ReturnType<typeof vi.fn> }>;

  beforeEach(() => {
    layers = [];
    vi.stubGlobal("L", {
      geoJSON: () => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn(),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            return layer;
          },
        };
        layers.push(layer);
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not remove an incident layer on an unrelated refresh", () => {
    const map = {} as never;
    const manager = new IncidentPolygonManager(map, { type: "custom:abc-emergency-map-card" } as never);
    const hass = makeHass({ "geo_location.a": makeEntity("geo_location.a", "Fire A") });

    manager.updatePolygonsForEntities(hass, ["geo_location.a"]);
    expect(layers).toHaveLength(1);

    // Same incident data again (an unrelated state change elsewhere triggered it).
    manager.updatePolygonsForEntities(hass, ["geo_location.a"]);

    expect(layers).toHaveLength(1);
    expect(layers[0].remove).not.toHaveBeenCalled();
  });

  it("still rebuilds an incident whose data actually changed", () => {
    const map = {} as never;
    const manager = new IncidentPolygonManager(map, { type: "custom:abc-emergency-map-card" } as never);
    const before = makeHass({ "geo_location.a": makeEntity("geo_location.a", "Fire A") });
    manager.updatePolygonsForEntities(before, ["geo_location.a"]);

    const after = makeHass({ "geo_location.a": makeEntity("geo_location.a", "Fire A (updated)") });
    manager.updatePolygonsForEntities(after, ["geo_location.a"]);

    expect(layers[0].remove).toHaveBeenCalled();
    expect(layers.length).toBeGreaterThan(1);
  });
});

/**
 * Regression test for #115: an incident boundary that is replaced by a point
 * under the same entity ID must not leave its old footprint on the map or in
 * the fit bounds.
 */
describe("IncidentPolygonManager keeps one representation per incident (#115)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string, geojson: unknown, extra: Record<string, unknown> = {}) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: "Fire A",
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        ...(geojson === undefined ? {} : { geojson }),
        ...extra,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let layers: Array<{
    remove: ReturnType<typeof vi.fn>;
    addData: ReturnType<typeof vi.fn>;
    clearLayers: ReturnType<typeof vi.fn>;
    setStyle: ReturnType<typeof vi.fn>;
    bindPopup: ReturnType<typeof vi.fn>;
    eachLayer: ReturnType<typeof vi.fn>;
    getBounds: ReturnType<typeof vi.fn>;
    addTo: () => unknown;
  }>;

  beforeEach(() => {
    layers = [];
    vi.stubGlobal("L", {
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
        layers.push(layer);
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function makeManager() {
    return new IncidentPolygonManager(
      {} as never,
      { type: "custom:abc-emergency-map-card" } as never
    );
  }

  it("removes the old footprint when a polygon is replaced by a point under the same ID", () => {
    const manager = makeManager();
    const id = "geo_location.a";
    manager.updatePolygonsForEntities(
      { states: { [id]: makeEntity(id, polygon) } } as never,
      [id]
    );
    expect(layers).toHaveLength(1);
    expect(manager.polygonCount).toBe(1);

    // Same ID now carries only a point geometry.
    manager.updatePolygonsForEntities(
      {
        states: {
          [id]: makeEntity(id, { type: "Point", coordinates: [151.5, -33.5] }),
        },
      } as never,
      [id]
    );

    expect(layers[0].remove).toHaveBeenCalled();
    expect(manager.polygonCount).toBe(0);
    expect(manager.getPolygonBounds()).toBeNull();
  });

  it("removes the old footprint when the polygon is replaced by empty geometry", () => {
    const manager = makeManager();
    const id = "geo_location.a";
    manager.updatePolygonsForEntities(
      { states: { [id]: makeEntity(id, polygon) } } as never,
      [id]
    );

    manager.updatePolygonsForEntities(
      { states: { [id]: makeEntity(id, { type: "Polygon", coordinates: [] }) } } as never,
      [id]
    );

    expect(layers[0].remove).toHaveBeenCalled();
    expect(manager.polygonCount).toBe(0);
  });

  it("does not let one malformed incident abort the update for other incidents", () => {
    const manager = makeManager();
    const good = "geo_location.good";
    const bad = "geo_location.bad";
    const hass = {
      states: {
        [good]: makeEntity(good, polygon),
        [bad]: makeEntity(bad, { type: "Polygon", coordinates: [] }),
      },
    };

    expect(() =>
      manager.updatePolygonsForEntities(hass as never, [good, bad])
    ).not.toThrow();
    expect(manager.polygonCount).toBe(1);
  });
});
