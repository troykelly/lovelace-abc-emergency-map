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

  it("does not remove an unchanged incident layer when a different incident updates (#98)", () => {
    const map = {} as never;
    const manager = new IncidentPolygonManager(map, { type: "custom:abc-emergency-map-card" } as never);
    const before = makeHass({
      "geo_location.a": makeEntity("geo_location.a", "Fire A"),
      "geo_location.b": makeEntity("geo_location.b", "Fire B"),
    });
    manager.updatePolygonsForEntities(before, ["geo_location.a", "geo_location.b"]);
    expect(layers).toHaveLength(2);
    const unchangedLayer = layers[0];

    // Only incident B changes. Incident A's popup must stay open, so its layer
    // must not be removed (Leaflet closes a popup when its layer is removed).
    const after = makeHass({
      "geo_location.a": makeEntity("geo_location.a", "Fire A"),
      "geo_location.b": makeEntity("geo_location.b", "Fire B (updated)"),
    });
    manager.updatePolygonsForEntities(after, ["geo_location.a", "geo_location.b"]);

    expect(unchangedLayer.remove).not.toHaveBeenCalled();
  });

  it("keeps severity order when a less severe incident changes beside a more severe one (#98)", () => {
    // Every layer records the entity it was drawn for, in call order, so the
    // test can assert the final stacking order regardless of re-creation.
    const raised: string[] = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: { properties?: { id?: string } }) => {
        const id = feature?.properties?.id ?? "";
        const layer = {
          id,
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn(),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          bringToFront: vi.fn(() => raised.push(id)),
          addTo() {
            return layer;
          },
        };
        layers.push(layer as never);
        return layer;
      },
    });

    const map = {} as never;
    const manager = new IncidentPolygonManager(map, { type: "custom:abc-emergency-map-card" } as never);
    const extreme = makeEntity("geo_location.extreme", "Extreme");
    extreme.attributes.alert_level = "extreme";
    const minor = makeEntity("geo_location.minor", "Minor");
    minor.attributes.alert_level = "minor";
    const before = makeHass({ "geo_location.extreme": extreme, "geo_location.minor": minor });
    manager.updatePolygonsForEntities(before, ["geo_location.extreme", "geo_location.minor"]);
    raised.length = 0;

    // Only the minor incident changes; the extreme incident must stay above it.
    const minorChanged = makeEntity("geo_location.minor", "Minor (updated)");
    minorChanged.attributes.alert_level = "minor";
    const after = makeHass({ "geo_location.extreme": extreme, "geo_location.minor": minorChanged });
    manager.updatePolygonsForEntities(after, ["geo_location.extreme", "geo_location.minor"]);

    // The most severe layer is raised last, so it finishes on top.
    expect(raised[raised.length - 1]).toBe("geo_location.extreme");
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

  // F1 (#115): a throw while drawing one incident must not abort the update for
  // other incidents, and must leave that incident with no footprint.
  it("does not let a throwing layer update abort other incidents, and leaves no footprint", () => {
    const manager = makeManager();
    const a = "geo_location.a";
    const b = "geo_location.b";
    // Both incidents draw normally at first.
    const first = {
      states: {
        [a]: makeEntity(a, polygon),
        [b]: makeEntity(b, polygon),
      },
    };
    manager.updatePolygonsForEntities(first as never, [a, b]);
    expect(manager.polygonCount).toBe(2);

    // From now on Leaflet rejects incident `a` (the review's non-numeric
    // geometry path); `b` must still draw. The incident data changes so every
    // layer is rebuilt in the next pass.
    const original = (globalThis as unknown as { L: { geoJSON: (...args: unknown[]) => unknown } }).L.geoJSON;
    vi.stubGlobal("L", {
      geoJSON: (feature: { properties?: { id?: string } }, options: unknown) => {
        if (feature.properties?.id === a) {
          throw new Error("Invalid LatLng object");
        }
        return original(feature, options);
      },
    });

    // friendly_name feeds the incident headline, which is part of the change hash.
    const changed = {
      states: {
        [a]: makeEntity(a, polygon, { friendly_name: "Fire A (updated)" }),
        [b]: makeEntity(b, polygon, { friendly_name: "Fire B (updated)" }),
      },
    };
    expect(() =>
      manager.updatePolygonsForEntities(changed as never, [a, b])
    ).not.toThrow();

    // `a` has no footprint; `b` was still drawn.
    expect(manager.isPolygonDrawn(a)).toBe(false);
    expect(manager.isPolygonDrawn(b)).toBe(true);
    expect(manager.polygonCount).toBe(1);
    expect(manager.getPolygonBounds()).not.toBeNull();
  });

  // F1 (#115): no layer is ever drawn for a geometry Leaflet cannot render, and
  // the marker-hiding predicate agrees with what is drawn.
  it("draws no footprint for non-numeric polygon coordinates and reports it as not drawn", () => {
    const manager = makeManager();
    const id = "geo_location.nonnumeric";
    const bad = { type: "Polygon", coordinates: [[["a", "b"], ["c", "d"], ["e", "f"]]] };

    expect(() =>
      manager.updatePolygonsForEntities({ states: { [id]: makeEntity(id, bad) } } as never, [id])
    ).not.toThrow();

    expect(manager.polygonCount).toBe(0);
    expect(manager.isPolygonDrawn(id)).toBe(false);
    expect(manager.getPolygonBounds()).toBeNull();
    expect(layers).toHaveLength(0);
  });
});

/**
 * Regression test for #127: incident popup content is a DOM node. Untrusted
 * labels are text only; links are set only for allowed protocols; invalid links
 * are omitted while the textual details remain.
 */
describe("IncidentPolygonManager popup DOM (#127)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(extra: Record<string, unknown>) {
    return {
      entity_id: "geo_location.a",
      state: "active",
      attributes: {
        friendly_name: `Fire "A" <i>x</i>`,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        alert_text: `Leave "now" & <b>act</b>`,
        event_type: "Bushfire",
        geojson: polygon,
        ...extra,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let popups: unknown[];

  beforeEach(() => {
    popups = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((content: unknown) => popups.push(content)),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            // Mirror Leaflet: onEachFeature runs once per feature on creation.
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function popupFor(extra: Record<string, unknown>): HTMLElement {
    const manager = new IncidentPolygonManager(
      {} as never,
      { type: "custom:abc-emergency-map-card" } as never
    );
    const hass = { states: { "geo_location.a": makeEntity(extra) } };
    manager.updatePolygonsForEntities(hass as never, ["geo_location.a"]);
    expect(popups).toHaveLength(1);
    return popups[0] as HTMLElement;
  }

  it("builds the popup as a DOM element with textContent labels", () => {
    const el = popupFor({});
    expect(el).toBeInstanceOf(HTMLElement);
    const title = el.querySelector(".incident-popup-title") as HTMLElement;
    expect(title.textContent).toBe(`Fire "A" <i>x</i>`);
    expect(title.querySelector("i")).toBeNull();
    const advice = el.querySelector(".incident-popup-advice") as HTMLElement;
    expect(advice.textContent).toBe(`Leave "now" & <b>act</b>`);
    expect(advice.querySelector("b")).toBeNull();
  });

  it("sets an https link href as a DOM property", () => {
    const el = popupFor({ external_link: "https://example.com/incident/1" });
    const link = el.querySelector(".incident-popup-link a") as HTMLAnchorElement;
    expect(link.href).toBe("https://example.com/incident/1");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("accepts a relative Home Assistant path link", () => {
    const el = popupFor({ external_link: "/local/incident.html" });
    const link = el.querySelector(".incident-popup-link a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/local/incident.html");
  });

  it("omits a javascript: link but keeps the textual details", () => {
    const el = popupFor({ external_link: "javascript:alert(1)" });
    expect(el.querySelector(".incident-popup-link")).toBeNull();
    expect(el.querySelector(".incident-popup-title")?.textContent).toContain("Fire");
    expect(el.querySelector(".incident-popup-advice")?.textContent).toContain("Leave");
  });

  it("omits a protocol-relative link", () => {
    const el = popupFor({ external_link: "//evil.example/x" });
    expect(el.querySelector("a")).toBeNull();
  });
});

describe("IncidentPolygonManager polygon enable/disable (#115)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: "Fire",
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        geojson: polygon,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let created: Array<{ remove: ReturnType<typeof vi.fn>; addTo: () => unknown }>;

  beforeEach(() => {
    created = [];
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
            created.push(layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes footprints when polygons are disabled at runtime", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const id = "geo_location.a";
    const hass = { states: { [id]: makeEntity(id) } } as never;
    manager.updatePolygonsForEntities(hass, [id]);
    expect(manager.polygonCount).toBe(1);

    manager.setPolygonsEnabled(false);
    expect(created[0].remove).toHaveBeenCalled();
    expect(manager.polygonCount).toBe(0);
    expect(manager.getPolygonBounds()).toBeNull();
  });

  it("creates no duplicate footprint when polygons are re-enabled", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const id = "geo_location.a";
    const hass = { states: { [id]: makeEntity(id) } } as never;
    manager.updatePolygonsForEntities(hass, [id]);
    manager.setPolygonsEnabled(false);
    manager.updatePolygonsForEntities(hass, [id]); // disabled: no drawing
    expect(manager.polygonCount).toBe(0);

    manager.setPolygonsEnabled(true);
    manager.updatePolygonsForEntities(hass, [id]);
    expect(manager.polygonCount).toBe(1);
  });

  it("never draws a footprint while polygons are disabled from startup", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.setPolygonsEnabled(false);
    const id = "geo_location.a";
    manager.updatePolygonsForEntities({ states: { [id]: makeEntity(id) } } as never, [id]);
    expect(created).toHaveLength(0);
    expect(manager.polygonCount).toBe(0);
    expect(manager.getIncidentPositions()).toEqual([]);
  });
});

describe("IncidentPolygonManager unknown severity (#179)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(extra: Record<string, unknown>) {
    const attributes: Record<string, unknown> = {
      friendly_name: "Unlevelled fire",
      latitude: -33.5,
      longitude: 151.5,
      alert_text: "Check local advice",
      event_type: "Bushfire",
      geojson: polygon,
      ...extra,
    };
    return {
      entity_id: "geo_location.a",
      state: "active",
      attributes,
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let popups: unknown[];

  beforeEach(() => {
    popups = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((content: unknown) => popups.push(content)),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function badgeFor(extra: Record<string, unknown>): HTMLElement {
    popups.length = 0;
    const manager = new IncidentPolygonManager(
      {} as never,
      { type: "custom:abc-emergency-map-card" } as never
    );
    const hass = { states: { "geo_location.a": makeEntity(extra) } };
    manager.updatePolygonsForEntities(hass as never, ["geo_location.a"]);
    expect(popups).toHaveLength(1);
    return (popups[0] as HTMLElement).querySelector(".incident-alert-badge") as HTMLElement;
  }

  it("polygon: a missing alert_level is labelled Unknown, not Information", () => {
    const badge = badgeFor({});
    expect(badge.textContent).toBe("Unknown");
    expect(badge.textContent).not.toBe("Information");
    expect(badge.getAttribute("aria-label")).toBe("Alert level: Unknown");
  });

  it("polygon: an unrecognised alert_level is labelled Unknown, not Information", () => {
    const badge = badgeFor({ alert_level: "catastrophic" });
    expect(badge.textContent).toBe("Unknown");
    expect(badge.getAttribute("aria-label")).toBe("Alert level: Unknown");
  });

  it("polygon: unknown severity is drawn neutral grey, not Information blue (#116 Gate 2)", () => {
    const styles: unknown[] = [];
    const orig = (globalThis as unknown as { L: { geoJSON: (f: unknown, o: unknown) => unknown } }).L.geoJSON;
    (globalThis as unknown as { L: { geoJSON: (f: unknown, o: unknown) => unknown } }).L.geoJSON = (f, o) => {
      styles.push((o as { style?: unknown }).style);
      return orig(f, o);
    };
    const badge = badgeFor({ alert_level: "catastrophic" });
    expect(badge.style.background).toMatch(/616161|rgb\(97, 97, 97\)/i);
    const style = (styles[0] as () => { color: string; fillColor: string })();
    expect(style.color).toBe("#616161");
    expect(style.fillColor).toBe("#616161");
  });

  it("polygon: a known alert_level keeps its own label", () => {
    expect(badgeFor({ alert_level: "minor" }).textContent).toBe("Information");
    expect(badgeFor({ alert_level: "severe" }).textContent).toBe("Watch and Act");
  });

  it("point: a point-only entity with no alert_level draws no polygon and no severity label", () => {
    const manager = new IncidentPolygonManager(
      {} as never,
      { type: "custom:abc-emergency-map-card" } as never
    );
    const point = makeEntity({ geojson: { type: "Point", coordinates: [151.5, -33.5] } });
    manager.updatePolygonsForEntities({ states: { "geo_location.a": point } } as never, ["geo_location.a"]);
    expect(popups).toHaveLength(0);
  });
});

/**
 * Regression test for #179: an unknown-severity polygon must not be layered as
 * minor by default. Layers are added in severity order (first added = bottom),
 * so unknown must be added strictly before a minor polygon.
 */
describe("IncidentPolygonManager layers unknown severity below minor (#179)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string, alertLevel: unknown) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: id,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: alertLevel,
        geojson: polygon,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  // Records the alert_level of each feature in the order layers are added.
  let addedLevels: string[];

  beforeEach(() => {
    addedLevels = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: { properties: { alert_level: string } }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn(),
          eachLayer: vi.fn(),
          getBounds: vi.fn(() => ({ isValid: () => true, extend: vi.fn() })),
          addTo() {
            addedLevels.push(feature.properties.alert_level);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds an unknown polygon strictly before a minor polygon (unknown renders underneath)", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const hass = {
      states: {
        "geo_location.minor": makeEntity("geo_location.minor", "minor"),
        "geo_location.unknown": makeEntity("geo_location.unknown", undefined),
      },
    } as never;

    manager.updatePolygonsForEntities(hass, ["geo_location.minor", "geo_location.unknown"]);

    expect(addedLevels).toEqual(["unknown", "minor"]);
  });

  it("keeps a known minor polygon's order unchanged relative to the known levels", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const ids = ["geo_location.extreme", "geo_location.minor", "geo_location.severe", "geo_location.moderate"];
    const hass = {
      states: {
        "geo_location.extreme": makeEntity("geo_location.extreme", "extreme"),
        "geo_location.minor": makeEntity("geo_location.minor", "minor"),
        "geo_location.severe": makeEntity("geo_location.severe", "severe"),
        "geo_location.moderate": makeEntity("geo_location.moderate", "moderate"),
      },
    } as never;

    manager.updatePolygonsForEntities(hass, ids);

    expect(addedLevels).toEqual(["minor", "moderate", "severe", "extreme"]);
  });
});

/**
 * Repair for #97/#98 (PR #201 design gate round 1): an open incident popup must
 * stay on screen clear of the map controls, and must survive a state update to
 * a different incident.
 */
describe("IncidentPolygonManager popup placement (#98 repair)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string, headline: string) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: headline,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        geojson: polygon,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let popupOptions: Array<Record<string, unknown>>;

  beforeEach(() => {
    popupOptions = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((_content: unknown, opts: Record<string, unknown>) => {
            popupOptions.push(opts);
          }),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            // Mirror Leaflet: onEachFeature runs once per feature on creation.
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("leaves placement to the card: no Leaflet keepInView re-pans (#129)", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("geo_location.a", "Fire A") } } as never,
      ["geo_location.a"]
    );
    expect(popupOptions).toHaveLength(1);
    expect(popupOptions[0].keepInView).toBeUndefined();
    expect(popupOptions[0].autoPan).toBe(false);
  });

  it("pads the auto-pan clear of the zoom and fit control column (findings 1-2)", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("geo_location.a", "Fire A") } } as never,
      ["geo_location.a"]
    );
    const tl = popupOptions[0].autoPanPaddingTopLeft as [number, number];
    const br = popupOptions[0].autoPanPaddingBottomRight as [number, number];
    // Left padding must clear the 30px zoom/fit control column plus its margin.
    expect(tl[0]).toBeGreaterThanOrEqual(48);
    expect(br[0]).toBeGreaterThanOrEqual(8);
    expect(br[1]).toBeGreaterThanOrEqual(8);
  });
});

describe("IncidentPolygonManager popup survives an update to another incident (#98 repair)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(id: string, headline: string) {
    return {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: headline,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        geojson: polygon,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  let layers: Array<{ remove: ReturnType<typeof vi.fn>; id?: string }>;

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

  it("leaves the open incident's layer in place when another incident's state changes", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const before = {
      states: {
        "geo_location.a": makeEntity("geo_location.a", "Fire A"),
        "geo_location.b": makeEntity("geo_location.b", "Fire B"),
      },
    };
    manager.updatePolygonsForEntities(before as never, ["geo_location.a", "geo_location.b"]);
    // Layers are created in severity order; both are "severe", so index 0 is A.
    const openLayer = layers[0];

    const after = {
      states: {
        "geo_location.a": makeEntity("geo_location.a", "Fire A"),
        "geo_location.b": { ...makeEntity("geo_location.b", "Fire B (moved)") },
      },
    };
    manager.updatePolygonsForEntities(after as never, ["geo_location.a", "geo_location.b"]);

    expect(openLayer.remove).not.toHaveBeenCalled();
  });
});

/**
 * Regression test for #98 (PR #201 design gate round 3, finding 1): an update
 * to the open incident must not close its popup. Leaflet binds the popup to the
 * feature sub-layer of a GeoJSON group and closes it when the group is removed,
 * so a rebuilt layer must re-open the popup on the replacement feature layer.
 */
describe("IncidentPolygonManager update keeps the open popup open (#98 r3)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };

  function makeEntity(headline: string, alertText: string) {
    return {
      entity_id: "geo_location.a",
      state: "active",
      attributes: {
        friendly_name: headline,
        latitude: -33.5,
        longitude: 151.5,
        alert_level: "severe",
        alert_text: alertText,
        geojson: polygon,
      },
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }

  type Feature = {
    bindPopup: ReturnType<typeof vi.fn>;
    openPopup: ReturnType<typeof vi.fn>;
    isPopupOpen: ReturnType<typeof vi.fn>;
    getPopup: ReturnType<typeof vi.fn>;
  };
  type Group = {
    remove: ReturnType<typeof vi.fn>;
    addData: ReturnType<typeof vi.fn>;
    clearLayers: ReturnType<typeof vi.fn>;
    setStyle: ReturnType<typeof vi.fn>;
    eachLayer: (fn: (l: Feature) => void) => void;
    getBounds: ReturnType<typeof vi.fn>;
    addTo: () => Group;
    feature: Feature;
  };
  let groups: Group[];
  // Feature layers whose popup Leaflet currently shows.
  let openFeatures: Set<Feature>;

  beforeEach(() => {
    groups = [];
    openFeatures = new Set();
    vi.stubGlobal("L", {
      geoJSON: (_feature: unknown, options: { onEachFeature?: (f: unknown, l: Feature) => void }) => {
        const feature: Feature = {
          bindPopup: vi.fn(),
          openPopup: vi.fn(() => openFeatures.add(feature)),
          isPopupOpen: vi.fn(() => openFeatures.has(feature)),
          getPopup: vi.fn(() => ({ getLatLng: () => ({ lat: -33.5, lng: 151.5 }) })),
        };
        const group: Group = {
          // Removing the group closes the popup bound to its feature layer.
          remove: vi.fn(() => openFeatures.delete(feature)),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          eachLayer: (fn) => fn(feature),
          getBounds: vi.fn(),
          feature,
          addTo() {
            options?.onEachFeature?.(_feature, feature);
            return group;
          },
        };
        groups.push(group);
        return group;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-opens the popup on the rebuilt layer when the open incident updates", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("Fire A", "Leave now") } } as never,
      ["geo_location.a"]
    );
    // The user has the popup of the first layer open.
    const first = groups[0];
    openFeatures.add(first.feature);

    // The incident's data changes (new alert text), so its layer is rebuilt.
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("Fire A", "Leave now. Road closed") } } as never,
      ["geo_location.a"]
    );

    // The old layer was removed (closing its popup). The popup must be open on
    // the replacement layer, with the new content.
    expect(first.remove).toHaveBeenCalled();
    const current = groups[groups.length - 1];
    expect(current).not.toBe(first);
    expect(current.feature.openPopup).toHaveBeenCalled();
    expect(openFeatures.has(current.feature)).toBe(true);
  });

  it("does not re-open a popup the user had already closed", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("Fire A", "Leave now") } } as never,
      ["geo_location.a"]
    );
    // The popup is closed (never opened, or dismissed by the user).
    manager.updatePolygonsForEntities(
      { states: { "geo_location.a": makeEntity("Fire A", "Leave now. Road closed") } } as never,
      ["geo_location.a"]
    );
    const current = groups[groups.length - 1];
    expect(current.feature.openPopup).not.toHaveBeenCalled();
  });
});

/**
 * Repair for #98 (PR #201 round 2): the popup must open clear of the top-left
 * zoom/fit control column at open time, not only after an auto-pan. The column
 * is x 19..67 at 390 px, so the popup's left edge must start right of x=67.
 */
describe("IncidentPolygonManager popup opens clear of the control column (#98 repair r2)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };
  let popupOptions: Array<Record<string, unknown>>;

  beforeEach(() => {
    popupOptions = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((_c: unknown, opts: Record<string, unknown>) => popupOptions.push(opts)),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("offsets the popup right of the control column and caps its width to the map", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      {
        states: {
          "geo_location.a": {
            entity_id: "geo_location.a",
            state: "active",
            attributes: { friendly_name: "Fire A", latitude: -33.5, longitude: 151.5, alert_level: "severe", geojson: polygon },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
            context: { id: "t", parent_id: null, user_id: null },
          },
        },
      } as never,
      ["geo_location.a"]
    );
    expect(popupOptions).toHaveLength(1);
    const opts = popupOptions[0];

    // The popup tip must stay on the clicked point: no open-time shift. The
    // column is cleared by auto-pan padding and a post-open pan instead (#98 r3).
    const offset = opts.offset as [number, number] | undefined;
    expect(offset === undefined || (offset[0] === 0 && offset[1] === 0)).toBe(true);

    // Width cap: the popup may not be wider than the map less the control column,
    // so text wraps instead of sliding under the controls.
    expect(opts.maxWidth as number).toBeLessThanOrEqual(300);
    expect(opts.minWidth as number).toBeLessThanOrEqual(opts.maxWidth as number);

    // Earlier repair options stay in place.
    expect(opts.keepInView).toBeUndefined();
    expect(opts.autoPanPaddingTopLeft).toBeDefined();
  });
});

/**
 * Repair for #98 (round 2, lead decision): the open-time offset is overridden,
 * so the popup must also be panned clear of the zoom/fit control column once it
 * opens, and autopan must respect the same clearance.
 */
describe("IncidentPolygonManager popup pan clears the control column (#98 repair r3)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };
  let popupOptions: Array<Record<string, unknown>>;
  let openHandlers: Array<(e: unknown) => void>;

  beforeEach(() => {
    popupOptions = [];
    openHandlers = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((_c: unknown, opts: Record<string, unknown>) => popupOptions.push(opts)),
          on: vi.fn((ev: string, fn: (e: unknown) => void) => {
            if (ev === "popupopen") openHandlers.push(fn);
          }),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pads autopan clear of the control column and pans the popup right on open", () => {
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      {
        states: {
          "geo_location.a": {
            entity_id: "geo_location.a",
            state: "active",
            attributes: { friendly_name: "Fire A", latitude: -33.5, longitude: 151.5, alert_level: "severe", geojson: polygon },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
            context: { id: "t", parent_id: null, user_id: null },
          },
        },
      } as never,
      ["geo_location.a"]
    );
    expect(popupOptions).toHaveLength(1);
    const opts = popupOptions[0];

    // Autopan top-left padding is the control column's right edge (67) plus 12.
    const tl = opts.autoPanPaddingTopLeft as [number, number];
    expect(tl[0]).toBeGreaterThanOrEqual(67 + 12);

    // A popupopen handler must exist to measure and pan the popup after it opens.
    expect(openHandlers.length).toBeGreaterThanOrEqual(1);
  });
});

/**
 * Repair for #97/#98 (review repair 1): at narrow width (390px) the popup tip
 * overlaps the top-left fit control by about 4px. The top-left autopan padding
 * must push the popup further down at narrow width only; desktop is unchanged.
 */
describe("IncidentPolygonManager autopan top padding by map width (#98 repair narrow)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };
  let popupOptions: Array<Record<string, unknown>>;

  beforeEach(() => {
    popupOptions = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((_c: unknown, opts: Record<string, unknown>) => popupOptions.push(opts)),
          on: vi.fn(),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function openWithMapWidth(width: number): Record<string, unknown> {
    const map = { getSize: () => ({ x: width, y: 600 }) };
    const manager = new IncidentPolygonManager(map as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      {
        states: {
          "geo_location.a": {
            entity_id: "geo_location.a",
            state: "active",
            attributes: { friendly_name: "Fire A", latitude: -33.5, longitude: 151.5, alert_level: "severe", geojson: polygon },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
            context: { id: "t", parent_id: null, user_id: null },
          },
        },
      } as never,
      ["geo_location.a"]
    );
    expect(popupOptions).toHaveLength(1);
    return popupOptions[0];
  }

  it("pads the top further down at 390px so the popup tip clears the fit control", () => {
    const opts = openWithMapWidth(372);
    const tl = opts.autoPanPaddingTopLeft as [number, number];
    // Narrow top padding must clear the ~4px overlap: greater than the old 16.
    expect(tl[1]).toBeGreaterThanOrEqual(20);
  });

  it("keeps the desktop top padding unchanged", () => {
    const opts = openWithMapWidth(900);
    const tl = opts.autoPanPaddingTopLeft as [number, number];
    expect(tl[1]).toBe(16);
    expect(tl[0]).toBeGreaterThanOrEqual(67 + 12);
  });

  it("turns Leaflet popup autoPan off at 390px so the card's vertical clear is the only pan (#209)", () => {
    const opts = openWithMapWidth(390);
    expect(opts.autoPan).toBe(false);
  });

  it("turns Leaflet popup autoPan off at 1280px: one placement owner (#129)", () => {
    const opts = openWithMapWidth(1280);
    expect(opts.autoPan).toBe(false);
  });
});

/**
 * Repair for #97/#98 (review repair 2): long text in the incident popup must wrap
 * instead of clipping at the popup's right edge. The popup title falls back to
 * the entity id when no friendly name is set, so the wrap rule sits on the popup.
 */
describe("IncidentPolygonManager popup wraps long entity text (#98 repair wrap)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };
  let popupContents: HTMLElement[];

  beforeEach(() => {
    popupContents = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn((content: HTMLElement) => popupContents.push(content)),
          on: vi.fn(),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets a wrap rule on the popup so a long entity id breaks inside the popup", () => {
    const longId = "geo_location.abc_emergency_new_south_wales_very_long_incident_identifier_0123456789";
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      {
        states: {
          [longId]: {
            entity_id: longId,
            state: "active",
            // No friendly_name: the popup title falls back to the entity id.
            attributes: { latitude: -33.5, longitude: 151.5, alert_level: "severe", geojson: polygon },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
            context: { id: "t", parent_id: null, user_id: null },
          },
        },
      } as never,
      [longId]
    );
    expect(popupContents).toHaveLength(1);
    const article = popupContents[0];
    expect(article.style.overflowWrap).toBe("anywhere");
    expect(article.style.wordBreak).toBe("break-word");
  });
});

/**
 * Repair for #97/#98 (vertical clear): at narrow width (390px) the open popup
 * top sits 5px above the bottom of the top-left fit control. After open, the map
 * pans down so the popup top clears the control bottom by 12px. Desktop is unchanged.
 */
describe("IncidentPolygonManager popup pan clears the fit control vertically (#208)", () => {
  const polygon = {
    type: "Polygon",
    coordinates: [[[151, -33], [152, -33], [152, -34], [151, -34], [151, -33]]],
  };
  let openHandlers: Array<(e: unknown) => void>;

  beforeEach(() => {
    openHandlers = [];
    vi.stubGlobal("L", {
      geoJSON: (feature: unknown, options: { onEachFeature?: (f: unknown, l: unknown) => void }) => {
        const layer = {
          remove: vi.fn(),
          addData: vi.fn(),
          clearLayers: vi.fn(),
          setStyle: vi.fn(),
          bindPopup: vi.fn(),
          on: vi.fn((ev: string, fn: (e: unknown) => void) => {
            if (ev === "popupopen") openHandlers.push(fn);
          }),
          eachLayer: vi.fn(),
          getBounds: vi.fn(),
          addTo() {
            options?.onEachFeature?.(feature, layer);
            return layer;
          },
        };
        return layer;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Builds a map whose fit control bottom is 222px and whose popup top is popupTop. */
  function openAtWidth(width: number, popupTop: number) {
    const panBy = vi.fn();
    const control = { getBoundingClientRect: () => ({ left: 19, right: 67, top: 190, bottom: 222 }) };
    const container = {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: 600 }),
      querySelector: (sel: string) => (sel === ".fit-control" ? control : null),
    };
    const map = {
      getSize: () => ({ x: width, y: 600 }),
      getContainer: () => container,
      panBy,
    };
    const manager = new IncidentPolygonManager(map as never, { type: "custom:abc-emergency-map-card" } as never);
    manager.updatePolygonsForEntities(
      {
        states: {
          "geo_location.a": {
            entity_id: "geo_location.a",
            state: "active",
            attributes: { friendly_name: "Fire A", latitude: -33.5, longitude: 151.5, alert_level: "severe", geojson: polygon },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
            context: { id: "t", parent_id: null, user_id: null },
          },
        },
      } as never,
      ["geo_location.a"]
    );
    // Popup left edge is 80px, clear of the column horizontally, so only vertical clear can pan.
    const popup = {
      getElement: () => ({ getBoundingClientRect: () => ({ left: 80, right: 300, top: popupTop, bottom: 400 }) }),
    };
    expect(openHandlers.length).toBeGreaterThanOrEqual(1);
    for (const fn of openHandlers) fn({ popup });
    return panBy;
  }

  it("pans the map down by at least 17px at 390px when the popup top is 5px above the control bottom", () => {
    const panBy = openAtWidth(390, 217);
    expect(panBy).toHaveBeenCalledTimes(1);
    const [offset] = panBy.mock.calls[0] as [[number, number]];
    expect(offset[0]).toBe(0);
    // Downward correction: popup top 217 must reach control bottom 222 + 12 = 234.
    expect(-offset[1]).toBeGreaterThanOrEqual(17);
  });

  it("pans vertically at 1280px desktop width when the popup overlaps the fit control (#202)", () => {
    const panBy = openAtWidth(1280, 217);
    expect(panBy).toHaveBeenCalledTimes(1);
    const [offset] = panBy.mock.calls[0] as [[number, number]];
    expect(offset[0]).toBe(0);
    expect(offset[1]).toBeLessThan(0);
  });

  it("does not pan vertically at 1280px when the popup is already clear of the fit control (#202)", () => {
    const panBy = openAtWidth(1280, 300);
    expect(panBy).not.toHaveBeenCalled();
  });
});


describe("polygon context runs on a user open, not on a refresh reopen (#116 Gate 2)", () => {
  it("skips the pan while the manager re-opens an already open popup", async () => {
    const context = await import("./polygon-context");
    const spy = vi.spyOn(context, "keepPolygonContext").mockReturnValue(true);
    const handlers: Array<(e: unknown) => void> = [];
    const sub = {
      on: (_: string, fn: (e: unknown) => void) => handlers.push(fn),
      bindPopup: vi.fn(),
      getBounds: () => "bounds",
      openPopup: vi.fn(() => handlers.forEach((fn) => fn({ popup: { getElement: () => undefined } }))),
    };
    const manager = new IncidentPolygonManager({} as never, { type: "custom:abc-emergency-map-card" } as never);
    const internal = manager as unknown as {
      _bindPopup: (l: unknown, i: unknown) => void;
      _reopenPopup: (l: unknown, ll: unknown) => void;
    };
    internal._bindPopup(sub, { id: "geo_location.a", headline: "A", alert_level: "severe" });
    sub.openPopup();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "bounds");
    const clearance = await import("./control-clearance");
    const clear = vi.spyOn(clearance, "clearControlColumn").mockImplementation(() => {});
    (manager as unknown as { _map: unknown })._map = { getSize: () => ({ x: 364, y: 400 }) };
    internal._reopenPopup({ eachLayer: (cb: (s: unknown) => void) => cb(sub) }, { lat: 0, lng: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    // A narrow-map refresh must not pan the view at all.
    expect(clear).not.toHaveBeenCalled();
    // A wide map keeps the existing control clearance on reopen.
    (manager as unknown as { _map: unknown })._map = { getSize: () => ({ x: 1240, y: 400 }) };
    internal._reopenPopup({ eachLayer: (cb: (s: unknown) => void) => cb(sub) }, { lat: 0, lng: 0 });
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
    spy.mockRestore();
  });
});
