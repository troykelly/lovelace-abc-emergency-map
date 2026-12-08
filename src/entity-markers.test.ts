import { describe, expect, it, vi } from "vitest";
import { EntityMarkerManager, extractEntityMarkerData, getAllEntities, getBadgeEntityIds, getEntityIdsFromNativeSources, NativeGeoLocationSourceIndex } from "./entity-markers";
import type { HassEntity } from "home-assistant-js-websocket";
import type { ABCEmergencyMapCardConfig } from "./types";
import type { HomeAssistant } from "custom-card-helpers";
type State = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_updated: string;
};

function hassWith(states: Record<string, State>): HomeAssistant {
  return { states } as unknown as HomeAssistant;
}

const baseConfig: ABCEmergencyMapCardConfig = {
  type: "custom:abc-emergency-map-card",
};

function geo(source: string, latitude: number, longitude: number): State {
  return {
    entity_id: "",
    state: "active",
    attributes: { source, latitude, longitude },
    last_updated: "2026-01-01T00:00:00Z",
  };
}

describe("native geolocation sources", () => {
  it("matches exact source values across two instances and resolves same-name collisions", () => {
    const hass = hassWith({
      "geo_location.instance_a_incident": geo("ABC Emergency", -33.86, 151.2),
      "geo_location.instance_b_incident": geo("ABC Emergency", -37.81, 144.96),
      "geo_location.other_instance_incident": geo("Other provider", -27.47, 153.02),
    });
    const index = new NativeGeoLocationSourceIndex(hass.states);

    expect(getEntityIdsFromNativeSources(index, ["ABC Emergency"])).toEqual([
      "geo_location.instance_a_incident",
      "geo_location.instance_b_incident",
    ]);
    expect(getEntityIdsFromNativeSources(index, ["Other provider"])).toEqual([
      "geo_location.other_instance_incident",
    ]);
    expect(getEntityIdsFromNativeSources(index, ["ABC Emergency", "Other provider"])).toHaveLength(3);
  });

  it("returns no matches for empty or missing source selections", () => {
    const hass = hassWith({ "geo_location.a": geo("Present", -33, 151) });
    const index = new NativeGeoLocationSourceIndex(hass.states);
    expect(getEntityIdsFromNativeSources(index, [])).toEqual([]);
    expect(getEntityIdsFromNativeSources(index, ["Missing"])).toEqual([]);
  });

  it("deduplicates native discoveries against explicit and legacy entities", () => {
    const target = geo("ABC Emergency", -33.86, 151.2);
    const source = {
      entity_id: "sensor.list",
      state: "1",
      attributes: { entity_ids: ["geo_location.incident"] },
      last_updated: "2026-01-01T00:00:00Z",
    };
    const hass = hassWith({
      "geo_location.incident": target,
      "sensor.list": source,
    });
    const result = getAllEntities(hass, {
      ...baseConfig,
      entity: "geo_location.incident",
      geo_location_sources: ["sensor.list"],
      native_geo_location_sources: ["ABC Emergency"],
    }, new NativeGeoLocationSourceIndex(hass.states));
    expect(result.map((entity) => entity.entityId)).toEqual(["geo_location.incident"]);
  });

  it("reflects source membership changes from current HA states", () => {
    const first = hassWith({ "geo_location.old": geo("ABC Emergency", -33, 151) });
    const second = hassWith({ "geo_location.new": geo("ABC Emergency", -34, 150) });
    const firstIndex = new NativeGeoLocationSourceIndex(first.states);
    const secondIndex = new NativeGeoLocationSourceIndex(first.states);
    secondIndex.apply({ entity_id: "geo_location.old", new_state: null });
    secondIndex.apply({ entity_id: "geo_location.new", new_state: second.states["geo_location.new"] });
    expect(getEntityIdsFromNativeSources(firstIndex, ["ABC Emergency"])).toEqual(["geo_location.old"]);
    expect(getEntityIdsFromNativeSources(secondIndex, ["ABC Emergency"])).toEqual(["geo_location.new"]);
  });

  it("draws live ABC Emergency incidents whose distance state is unknown (#196)", () => {
    // Shape observed on the live HA test instance: every NSW incident has
    // state "unknown" (no distance from home) and valid coordinates.
    const source = "ABC Emergency (New South Wales)";
    const hass = hassWith({
      "geo_location.abc_emergency_new_south_wales_a": {
        ...geo(source, -32.46067, 149.06434),
        state: "unknown",
        attributes: { source, latitude: -32.46067, longitude: 149.06434, has_polygon: false, geometry_type: "Point" },
      },
      "geo_location.abc_emergency_new_south_wales_b": { ...geo(source, -33.7, 150.3), state: "unknown" },
      "geo_location.abc_emergency_new_south_wales_gone": { ...geo(source, -34, 151), state: "unavailable" },
    });
    const result = getAllEntities(
      hass,
      { ...baseConfig, native_geo_location_sources: [source] },
      new NativeGeoLocationSourceIndex(hass.states)
    );
    expect(result.map((entity) => entity.entityId)).toEqual([
      "geo_location.abc_emergency_new_south_wales_a",
      "geo_location.abc_emergency_new_south_wales_b",
    ]);
  });

  it("does not match non-geolocation entities with the same source attribute", () => {
    const hass = hassWith({
      "sensor.abc_source": {
        ...geo("ABC Emergency", -33.86, 151.2),
        attributes: { source: "ABC Emergency", latitude: -33.86, longitude: 151.2 },
      },
    });
    expect(getEntityIdsFromNativeSources(new NativeGeoLocationSourceIndex(hass.states), ["ABC Emergency"])).toEqual([]);
  });
});

function state(domain: string, entityState: string, latitude = -33.86, longitude = 151.2): HassEntity {
  return {
    entity_id: `${domain}.sample`,
    state: entityState,
    last_changed: "2026-12-04T00:00:00Z",
    last_updated: "2026-12-04T00:00:00Z",
    context: { id: "ctx", user_id: null, parent_id: null },
    attributes: { latitude, longitude, friendly_name: "Sample" },
  };
}

describe("Home Assistant display names (#135)", () => {
  it("uses contextual names for two same-name trackers and retains agency incident headlines", () => {
    const first = state("device_tracker", "home");
    const second = { ...state("person", "home"), entity_id: "person.sample" };
    const incident = { ...state("geo_location", "unknown"), entity_id: "geo_location.fire" };
    const formatEntityName = vi.fn((entity: HassEntity) =>
      entity.entity_id === "device_tracker.sample" ? "Kitchen Sample" :
      entity.entity_id === "person.sample" ? "Office Sample" : "Registry Fire");
    const hass = { ...hassWith({
      "device_tracker.sample": first, "person.sample": second, "geo_location.fire": incident,
    }), formatEntityName };
    const names = getAllEntities(hass, { ...baseConfig, entities: Object.keys(hass.states) });
    expect(names.map(({ name }) => name)).toEqual(["Kitchen Sample", "Office Sample", "Sample"]);
    expect(formatEntityName).toHaveBeenCalledTimes(2);
  });

  it("falls back to friendly names and IDs on older Home Assistant", () => {
    const tracker = state("device_tracker", "home");
    expect(getAllEntities(hassWith({ "device_tracker.sample": tracker }), {
      ...baseConfig, entity: "device_tracker.sample",
    })[0].name).toBe("Sample");
    expect(extractEntityMarkerData("person.sample", { ...tracker, attributes: { ...tracker.attributes, friendly_name: "" } })?.name).toBe("person.sample");
  });
});

describe("geo_location marker availability", () => {
  it("does not render retained coordinates when geo_location is unavailable", () => {
    expect(extractEntityMarkerData("geo_location.sample", state("geo_location", "unavailable"))).toBeNull();
  });

  // A geo_location state is the distance from home. The ABC Emergency
  // integration reports it as "unknown" for every incident when no distance is
  // available, so "unknown" must not hide the incident (#196).
  it("renders a geo_location whose distance state is unknown", () => {
    expect(extractEntityMarkerData("geo_location.sample", state("geo_location", "unknown"))).toMatchObject({
      entityId: "geo_location.sample",
      latitude: -33.86,
      longitude: 151.2,
      state: "unknown",
    });
  });

  it("renders an available geo_location with valid coordinates", () => {
    expect(extractEntityMarkerData("geo_location.sample", state("geo_location", "active"))).toMatchObject({
      entityId: "geo_location.sample",
      latitude: -33.86,
      longitude: 151.2,
    });
  });

  it("preserves existing person and device_tracker behavior when state is unavailable", () => {
    expect(extractEntityMarkerData("person.sample", state("person", "unavailable"))).not.toBeNull();
    expect(extractEntityMarkerData("device_tracker.sample", state("device_tracker", "unavailable"))).not.toBeNull();
  });
});

describe("zoom-hidden marker keyboard focus (#123)", () => {
  function fakeMarkerManager(elements: HTMLElement[]) {
    const manager = new EntityMarkerManager({} as never) as unknown as {
      _markers: Map<string, { getElement: () => HTMLElement }>;
      setZoomVisibility: (visible: boolean) => void;
    };
    elements.forEach((el, i) => manager._markers.set(`geo_location.m${i}`, { getElement: () => el }));
    return manager as unknown as EntityMarkerManager;
  }

  it("removes a zoom-hidden marker from the tab order and restores it when visible", () => {
    const el = document.createElement("div");
    el.setAttribute("tabindex", "0");
    const manager = fakeMarkerManager([el]);

    manager.setZoomVisibility(false);
    expect(el.classList.contains("zoom-hidden")).toBe(true);
    expect(el.getAttribute("tabindex")).toBe("-1");
    expect(el.getAttribute("aria-hidden")).toBe("true");

    manager.setZoomVisibility(true);
    expect(el.classList.contains("zoom-hidden")).toBe(false);
    expect(el.getAttribute("tabindex")).toBe("0");
    expect(el.hasAttribute("aria-hidden")).toBe(false);
  });

  it("does not add a tabindex to a marker that Leaflet left non-focusable", () => {
    const el = document.createElement("div");
    const manager = fakeMarkerManager([el]);

    manager.setZoomVisibility(false);
    manager.setZoomVisibility(true);
    expect(el.hasAttribute("tabindex")).toBe(false);
  });
});

describe("zoom-hidden marker survives an entity icon update (#123)", () => {
  // A Leaflet-like marker: setIcon reuses the icon element and, like Leaflet
  // 1.9 Marker._initIcon, sets tabIndex "0" on it again (keyboard enabled).
  class FakeMarker {
    el: HTMLElement;
    constructor(el: HTMLElement) {
      this.el = el;
    }
    getElement(): HTMLElement {
      return this.el;
    }
    setIcon(): void {
      this.el.tabIndex = 0;
      this.el.setAttribute("role", "button");
    }
    setLatLng(): void {}
    setPopupContent(): void {}
    setTooltipContent(content: string): void { this.tooltip = content; }
    tooltip?: string;
    on(): this {
      return this;
    }
    remove(): void {}
    getLatLng(): { lat: number; lng: number } {
      return { lat: 0, lng: 0 };
    }
  }

  function markerEl(): HTMLElement {
    const el = document.createElement("div");
    el.setAttribute("tabindex", "0");
    return el;
  }

  it("updates an existing tracker tooltip after its entity is renamed", () => {
    const fake = new FakeMarker(markerEl());
    const originalL = (globalThis as { L?: unknown }).L;
    const chain = Object.assign(fake, { bindPopup: () => chain, bindTooltip: () => chain, addTo: () => chain });
    (globalThis as { L?: unknown }).L = { divIcon: () => ({}), marker: () => chain };
    try {
      const manager = new EntityMarkerManager({} as never);
      const initial = { entityId: "device_tracker.phone", name: "Old phone", latitude: 0, longitude: 0, domain: "device_tracker", state: "home" } as { entityId: string; name: string; latitude: number; longitude: number; domain: string; state: string };
      manager.updateMarkers([initial as never]);
      const renamed = { ...initial, name: "Family phone" };
      manager.updateMarkers([renamed as never]);
      expect(fake.tooltip).toBe("Family phone");
    } finally {
      (globalThis as { L?: unknown }).L = originalL;
    }
  });

  it("keeps a zoom-hidden marker out of the tab order after an entity update", () => {
    const el = markerEl();
    const fake = new FakeMarker(el);
    const originalL = (globalThis as { L?: unknown }).L;
    const chain = Object.assign(fake, {
      bindPopup: () => chain,
      bindTooltip: () => chain,
      addTo: () => chain,
    });
    (globalThis as { L?: unknown }).L = {
      divIcon: () => ({}),
      marker: () => chain,
    };
    try {
      const manager = new EntityMarkerManager({} as never);
      const data = { entityId: "geo_location.u", name: "u", latitude: 0, longitude: 0, domain: "geo_location", state: "active" } as never;
      manager.updateMarkers([data]);
      manager.setZoomVisibility(false);

      // Entity update while hidden: setIcon makes Leaflet set tabindex "0".
      manager.updateMarkers([data]);
      expect(el.getAttribute("tabindex")).toBe("-1");
      expect(el.getAttribute("aria-hidden")).toBe("true");

      manager.setZoomVisibility(true);
      expect(el.getAttribute("tabindex")).toBe("0");
      expect(el.hasAttribute("aria-hidden")).toBe(false);
    } finally {
      (globalThis as { L?: unknown }).L = originalL;
    }
  });
});

describe("zoom-hidden focus inside a shadow root (#123)", () => {
  it("blurs a focused marker that becomes zoom-hidden", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    const el = document.createElement("div");
    el.setAttribute("tabindex", "0");
    shadow.appendChild(el);
    el.focus();
    expect(shadow.activeElement).toBe(el);

    const manager = new EntityMarkerManager({} as never) as unknown as {
      _markers: Map<string, { getElement: () => HTMLElement }>;
      setZoomVisibility: (visible: boolean) => void;
    };
    manager._markers.set("geo_location.s", { getElement: () => el });
    manager.setZoomVisibility(false);

    expect(shadow.activeElement).not.toBe(el);
    expect(el.getAttribute("tabindex")).toBe("-1");
    host.remove();
  });
});

describe("badge entity IDs (#128)", () => {
  function geoState(source: string, extra: Record<string, unknown> = {}, state = "active"): State {
    return { entity_id: "", state, attributes: { source, ...extra }, last_updated: "2026-01-01T00:00:00Z" };
  }

  it("includes a geo_location with no coordinates (polygon-only incident)", () => {
    const hass = hassWith({
      "geo_location.poly_fire": geoState("ABC", { geojson: { type: "Polygon", coordinates: [] } }),
    });
    const ids = getBadgeEntityIds(hass, { ...baseConfig, entities: ["geo_location.poly_fire"] });
    expect(ids).toEqual(["geo_location.poly_fire"]);
  });

  it("includes a geo_location whose state is unavailable", () => {
    const hass = hassWith({
      "geo_location.gone": geoState("ABC", { latitude: -33.8, longitude: 151.2 }, "unavailable"),
    });
    const ids = getBadgeEntityIds(hass, { ...baseConfig, entities: ["geo_location.gone"] });
    expect(ids).toEqual(["geo_location.gone"]);
  });

  it("excludes zones and device trackers", () => {
    const hass = hassWith({
      "geo_location.fire": geoState("ABC", { latitude: -33.8, longitude: 151.2 }),
      "device_tracker.phone": { entity_id: "", state: "home", attributes: { latitude: -33.8, longitude: 151.2 }, last_updated: "" },
      "zone.home": { entity_id: "", state: "zoning", attributes: { latitude: -33.8, longitude: 151.2 }, last_updated: "" },
    });
    const ids = getBadgeEntityIds(hass, {
      ...baseConfig,
      entities: ["geo_location.fire", "device_tracker.phone", "zone.home"],
    });
    expect(ids).toEqual(["geo_location.fire"]);
  });

  it("deduplicates IDs across static, legacy source and native sources", () => {
    const hass = hassWith({
      "geo_location.a": geoState("ABC", { latitude: -33.8, longitude: 151.2 }),
      "geo_location.b": geoState("ABC", { geojson: {} }, "unavailable"),
      "sensor.legacy": { entity_id: "", state: "1", attributes: { entity_ids: ["geo_location.a", "geo_location.b"] }, last_updated: "" },
    });
    const index = new NativeGeoLocationSourceIndex(hass.states);
    const ids = getBadgeEntityIds(
      hass,
      {
        ...baseConfig,
        entities: ["geo_location.a"],
        geo_location_sources: ["sensor.legacy"],
        native_geo_location_sources: ["ABC"],
      },
      index
    ).sort();
    expect(ids).toEqual(["geo_location.a", "geo_location.b"]);
  });

  it("counts an incident reachable only through its native source name", () => {
    const hass = hassWith({
      "geo_location.native_only": geoState("ABC", { latitude: -33.9, longitude: 151.1 }),
    });
    const index = new NativeGeoLocationSourceIndex(hass.states);
    const ids = getBadgeEntityIds(
      hass,
      { ...baseConfig, native_geo_location_sources: ["ABC"] },
      index
    );
    expect(ids).toEqual(["geo_location.native_only"]);
  });

  it("ignores configured IDs that are not in hass.states", () => {
    const hass = hassWith({});
    expect(getBadgeEntityIds(hass, { ...baseConfig, entities: ["geo_location.missing"] })).toEqual([]);
  });
});

describe("marker popup control-column clearance (#202)", () => {
  type Handler = (e: { popup: unknown }) => void;

  function fakeLeafletForMarker() {
    const captured: { popupOptions?: Record<string, unknown>; openHandlers: Handler[] } = { openHandlers: [] };
    const chain = {
      setLatLng: () => chain,
      setIcon: () => chain,
      setPopupContent: () => chain,
      getElement: () => undefined,
      getLatLng: () => ({ lat: 0, lng: 0 }),
      bindTooltip: () => chain,
      addTo: () => chain,
      remove: () => undefined,
      on: (ev: string, fn: Handler) => {
        if (ev === "popupopen") captured.openHandlers.push(fn);
        return chain;
      },
      bindPopup: (_content: unknown, opts?: Record<string, unknown>) => {
        captured.popupOptions = opts;
        return chain;
      },
    };
    return {
      captured,
      L: {
        divIcon: () => ({}),
        marker: () => chain,
      },
    };
  }

  function bindMarkerAtWidth(width: number) {
    const fake = fakeLeafletForMarker();
    const originalL = (globalThis as { L?: unknown }).L;
    (globalThis as { L?: unknown }).L = fake.L;
    try {
      const map = { getSize: () => ({ x: width, y: 600 }), getContainer: () => ({}), panBy: () => undefined };
      const manager = new EntityMarkerManager(map as never);
      manager.updateMarkers([
        { entityId: "geo_location.m", name: "m", latitude: 0, longitude: 0, domain: "geo_location", state: "active" } as never,
      ]);
      return fake.captured;
    } finally {
      (globalThis as { L?: unknown }).L = originalL;
    }
  }

  it("turns marker popup autoPan off at 390px", () => {
    const captured = bindMarkerAtWidth(390);
    expect(captured.popupOptions?.autoPan).toBe(false);
  });

  it("caps marker popup width like the polygon popup (maxWidth 260, minWidth 200)", () => {
    const captured = bindMarkerAtWidth(390);
    expect(captured.popupOptions?.maxWidth).toBe(260);
    expect(captured.popupOptions?.minWidth).toBe(200);
  });

  it("binds the marker popup with the incident-popup-container class so the card popup rules apply (#202)", () => {
    const captured = bindMarkerAtWidth(390);
    expect(captured.popupOptions?.className).toBe("incident-popup-container");
  });

  it("does not turn marker popup autoPan off at 1280px", () => {
    const captured = bindMarkerAtWidth(1280);
    expect(captured.popupOptions?.autoPan).not.toBe(false);
  });

  it("runs the shared control clear on the marker popupopen event", async () => {
    const helper = await import("./control-clearance");
    const spy = vi.spyOn(helper, "clearControlColumn");
    const captured = bindMarkerAtWidth(390);
    expect(captured.openHandlers.length).toBeGreaterThanOrEqual(1);
    const popup = { getElement: () => undefined };
    for (const fn of captured.openHandlers) fn({ popup });
    expect(spy).toHaveBeenCalledWith(expect.anything(), popup);
    spy.mockRestore();
  });
});
