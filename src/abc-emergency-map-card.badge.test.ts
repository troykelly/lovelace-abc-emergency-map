/**
 * Card-level regression test for #128.
 *
 * Drives ABCEmergencyMapCard._updateMapData and the rendered badge through the
 * real badge ID-set path (getBadgeEntityIds). Only Leaflet, the zone renderer,
 * bounds and history modules are stubbed; the entity-marker module is real.
 *
 * Covers:
 * - a polygon-only incident (no coordinates) is counted, while an unavailable
 *   incident is withheld because HA retains stale coordinates;
 * - device trackers and zones are not counted;
 * - incidents present at first render are not new;
 * - show_badge false renders nothing, every badge_position renders its class,
 *   and show_new_indicator false hides the "new" text.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", () => ({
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

type StateInput = { state?: string; attributes?: Record<string, unknown> };

describe("ABCEmergencyMapCard incident badge (#128)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  beforeEach(async () => {
    (globalThis as unknown as { L: unknown }).L = {
      geoJSON: () => ({ remove() {}, addData() {}, clearLayers() {}, setStyle() {}, bindPopup() {}, eachLayer() {}, getBounds: () => ({ isValid: () => true, extend() {} }), addTo() { return this; } }),
      map: () => ({ on() {}, off() {}, remove() {} }),
      tileLayer: () => ({ addTo: () => ({ remove() {} }), remove() {} }),
      latLng: (lat: number, lng: number) => ({ lat, lng, distanceTo: () => 0 }),
    };
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card" } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals._map = { on() {}, off() {}, remove() {}, invalidateSize() {}, setView() {} };
    // The badge ID path runs only when the marker manager exists (set at map init).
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
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  /** Incident with valid coordinates. */
  const point: StateInput = {
    state: "active",
    attributes: { latitude: -33.8, longitude: 151.2 },
  };
  /** Polygon-only incident: geometry, no point coordinates. */
  const polygonOnly: StateInput = {
    state: "active",
    attributes: { geojson: { type: "Polygon", coordinates: [] } },
  };
  /** Incident whose state is unavailable. */
  const unavailable: StateInput = {
    state: "unavailable",
    attributes: { latitude: -33.9, longitude: 151.3 },
  };

  function setup(config: Record<string, unknown>, states: Record<string, StateInput>): void {
    const hassStates: Record<string, unknown> = {};
    for (const [id, input] of Object.entries(states)) {
      hassStates[id] = { entity_id: id, state: input.state ?? "active", attributes: input.attributes ?? {} };
    }
    internals._config = { type: "custom:abc-emergency-map-card", ...config };
    internals.hass = { states: hassStates, connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) } };
  }

  function setStates(states: Record<string, StateInput>): void {
    const hassStates: Record<string, unknown> = {};
    for (const [id, input] of Object.entries(states)) {
      hassStates[id] = { entity_id: id, state: input.state ?? "active", attributes: input.attributes ?? {} };
    }
    internals.hass = { states: hassStates, connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) } };
  }

  async function badgeEl(): Promise<HTMLElement | null> {
    await card.updateComplete;
    return card.shadowRoot?.querySelector(".incident-badge") as HTMLElement | null;
  }

  const mixedStates = (): Record<string, StateInput> => ({
    "geo_location.point": point,
    "geo_location.poly_fire": polygonOnly,
    "geo_location.gone": unavailable,
    "device_tracker.phone": point,
    "zone.home": point,
  });

  it("renders English singular and plural counts in the accessible badge (#135)", async () => {
    setup({ entities: ["geo_location.point"], show_new_indicator: false }, { "geo_location.point": point });
    internals._updateMapData();
    expect((await badgeEl())?.getAttribute("aria-label")).toBe("1 incident");
    setup({ entities: ["geo_location.point", "geo_location.poly_fire"], show_new_indicator: false }, { "geo_location.point": point, "geo_location.poly_fire": polygonOnly });
    internals._updateMapData();
    expect((await badgeEl())?.getAttribute("aria-label")).toBe("2 incidents");
  });

  it("formats the English accessible badge count with the locale number format (#135)", async () => {
    setup({ entities: ["geo_location.point"] }, { "geo_location.point": point });
    internals._updateMapData();
    (card as unknown as { _badgeState: unknown })._badgeState = { count: 1234, newCount: 0 };
    expect((await badgeEl())?.getAttribute("aria-label")).toBe("1,234 incidents");
  });

  it("renders French singular and plural incident counts in the accessible badge (#135)", async () => {
    setup({ entities: ["geo_location.point", "geo_location.poly_fire"] }, { "geo_location.point": point });
    (internals.hass as { locale: unknown }).locale = { language: "fr-FR" };
    internals._updateMapData();
    expect((await badgeEl())?.getAttribute("aria-label")).toBe("1 incident");
    setStates({ "geo_location.point": point, "geo_location.poly_fire": polygonOnly });
    (internals.hass as { locale: unknown }).locale = { language: "fr-FR" };
    internals._updateMapData();
    expect((await badgeEl())?.getAttribute("aria-label")).toBe("2 incidents, +1 nouveau");
  });

  it("counts a polygon-only incident, but not unavailable incidents, trackers or zones", async () => {
    setup({ entities: ["geo_location.point", "geo_location.poly_fire", "geo_location.gone", "device_tracker.phone", "zone.home"] }, mixedStates());
    internals._updateMapData();
    expect(internals._badgeState.count).toBe(2);
    expect(internals._badgeState.newCount).toBe(0);
    const badge = await badgeEl();
    expect(badge).not.toBeNull();
    expect(badge?.querySelector(".badge-count")?.textContent?.trim()).toBe("2");
  });

  it("does not mark incidents present at first render as new", async () => {
    setup({ entities: ["geo_location.point", "geo_location.poly_fire"] }, mixedStates());
    internals._updateMapData();
    expect(internals._badgeState.newCount).toBe(0);
    expect(await badgeEl()).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".badge-new")).toBeNull();
  });

  it("marks a polygon-only incident that appears after first render as new", async () => {
    setup({ entities: ["geo_location.point", "geo_location.poly_fire"], show_new_indicator: true }, {
      "geo_location.point": point,
    });
    internals._updateMapData();

    setStates({ "geo_location.point": point, "geo_location.poly_fire": polygonOnly });
    internals._updateMapData();
    expect(internals._badgeState.count).toBe(2);
    expect(internals._badgeState.newCount).toBe(1);
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".badge-new")?.textContent).toContain("+1 new");
  });

  it("does not render the badge when show_badge is false", async () => {
    setup({ entities: ["geo_location.point"], show_badge: false }, { "geo_location.point": point });
    internals._updateMapData();
    expect(await badgeEl()).toBeNull();
  });

  it.each(["top-left", "top-right", "bottom-left", "bottom-right"] as const)(
    "renders the badge at badge_position %s",
    async (position) => {
      setup({ entities: ["geo_location.point"], badge_position: position }, { "geo_location.point": point });
      internals._updateMapData();
      const badge = await badgeEl();
      expect(badge).not.toBeNull();
      expect(badge?.classList.contains(`badge-${position}`)).toBe(true);
    }
  );

  it("hides the new text when show_new_indicator is false", async () => {
    setup({ entities: ["geo_location.point", "geo_location.poly_fire"], show_new_indicator: false }, {
      "geo_location.point": point,
    });
    internals._updateMapData();

    setStates({ "geo_location.point": point, "geo_location.poly_fire": polygonOnly });
    internals._updateMapData();
    const badge = await badgeEl();
    expect(badge?.querySelector(".badge-count")?.textContent?.trim()).toBe("2");
    expect(card.shadowRoot?.querySelector(".badge-new")).toBeNull();
  });
});
