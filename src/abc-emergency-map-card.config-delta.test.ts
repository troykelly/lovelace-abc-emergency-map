/**
 * Card-level coverage for #124: config deltas applied on an existing card with
 * one fixed hass object. No hass update is sent between the setConfig calls.
 *
 * Covers:
 * - adding an entity to `entities` adds its marker without a hass update;
 * - removing an entity removes its marker;
 * - show_warning_levels turning off and on toggles the polygon layer;
 * - a camera the user moved is kept across a config delta;
 * - the Leaflet layer for an unchanged polygon is the same object after a delta.
 *
 * Uses the real Leaflet map, as the zoom-config test does.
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
import { CARD_STRINGS, cardFormat } from "./card-strings";

type Internals = {
  _map: { getCenter(): { lat: number; lng: number }; getZoom(): number; setView(c: [number, number], z: number): void } | undefined;
  _markerManager?: { markerCount: number; getMarkerPositions(): [number, number][] };
  _incidentManager?: { isPolygonDrawn(id: string): boolean; polygonCount: number; _layers: Map<string, unknown> };
  _zoneManager?: { updateLocale(locale: { language: string }): void };
  _previousMarkerCount: number;
  _boundsManager: import("./bounds-manager").BoundsManager;
  _updateMapData: () => void;
  hass: unknown;
};

const POLYGON = {
  type: "Polygon",
  coordinates: [[[150, -33], [151, -33], [151, -34], [150, -34], [150, -33]]],
};

function entity(id: string, lat: number, lng: number, geojson?: unknown) {
  return {
    entity_id: id,
    state: "active",
    attributes: {
      friendly_name: id,
      latitude: lat,
      longitude: lng,
      alert_level: "severe",
      ...(geojson === undefined ? {} : { geojson }),
    },
    last_changed: "2026-01-01T00:00:00+00:00",
    last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

/** Stable Home Assistant fixture for config-delta tests. */
function fixedHass() {
  return {
    states: {
      "geo_location.fire_a": entity("geo_location.fire_a", -33.5, 150.5, POLYGON),
      "geo_location.fire_b": entity("geo_location.fire_b", -33.8, 150.8),
    },
    connection: {
      subscribeEvents: () => Promise.resolve(() => {}),
      subscribeMessage: () => Promise.resolve(() => {}),
    },
    locale: { language: "en" },
    config: { latitude: -33.5, longitude: 150.5 },
    themes: { darkMode: false },
  };
}

describe("ABCEmergencyMapCard config deltas on an existing card (#124)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  let hass: ReturnType<typeof fixedHass>;

  const base = {
    type: "custom:abc-emergency-map-card",
    show_incident_list: false,
    auto_fit: false,
    default_zoom: 10,
    show_warning_levels: true,
  };

  async function mountCard(extra: Record<string, unknown>): Promise<void> {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ ...base, entities: ["geo_location.fire_a"], ...extra } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    hass = fixedHass();
    internals.hass = hass;
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    expect(internals._map).toBeTruthy();
    internals._updateMapData();
    await card.updateComplete;
  }

  /** Applies a config delta to the same card with the same hass object. No hass update. */
  function applyDelta(extra: Record<string, unknown>): void {
    card.setConfig({ ...base, entities: ["geo_location.fire_a"], ...extra } as never);
    expect(internals.hass).toBe(hass);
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

  it("preserves the default initial zoom with no eligible geometry (#94)", async () => {
    await mountCard({ entities: [], default_zoom: undefined, fit_excluded_event_types: ["Heat"] });
    expect(internals._map!.getZoom()).toBe(10);
    const local = card.shadowRoot!.querySelector<HTMLButtonElement>('[data-fit="local"]')!;
    expect(local.disabled).toBe(true);
    expect(local.title).toContain("No eligible geometry");
    expect(card.shadowRoot!.querySelector<HTMLElement>(".fit-control-status")?.hidden).toBe(false);
    applyDelta({ entities: [], default_zoom: undefined });
    expect(card.shadowRoot!.querySelector('[data-fit="local"]')).toBeNull();
    expect(card.shadowRoot!.querySelectorAll(".fit-control-button").length).toBe(1);
  });

  it("keeps the French all-control compact without losing the action name (#324)", async () => {
    await mountCard({ default_zoom: undefined });
    const manager = internals._boundsManager as unknown as { updateLocale(locale: { language: string }): void };
    manager.updateLocale({ language: "fr" });
    const button = card.shadowRoot!.querySelector<HTMLButtonElement>('[data-fit="all"]')!;
    expect(button.textContent).toBe("Tout");
    expect(button.title).toBe("Cadrer toutes les entités");
    expect(button.getAttribute("aria-label")).toBe(`Tout\u00a0: ${button.title}`);
    manager.updateLocale({ language: "en" });
    expect(card.shadowRoot!.querySelector('[data-fit="all"]')?.textContent).toBe("Fit all");
  });

  it("relocalizes an existing Fit control when HA changes locale", async () => {
    await mountCard({ fit_excluded_event_types: ["Heat"] });
    (internals as unknown as { hass: ReturnType<typeof fixedHass> }).hass = { ...hass, locale: { language: "fr" } } as ReturnType<typeof fixedHass>;
    (internals as unknown as { _updateMapData(): void })._updateMapData();
    card.requestUpdate("hass");
    await card.updateComplete;
    (internals as unknown as { updated(changed: Map<PropertyKey, unknown>): void }).updated(new Map([["hass", { ...hass, locale: { language: "en" } }]]));
    const local = card.shadowRoot!.querySelector<HTMLButtonElement>('[data-fit="local"]')!;
    expect(local.querySelector(".fit-local-full")!.textContent).toBe("Cadrer la vue locale");
    expect(local.title).toBe("Types exclus du cadrage local\u00a0: chaleur. Ce réglage ne masque pas les incidents.");
    expect(local.getAttribute("aria-label")).toBe(`Cadrer la vue locale. ${local.title}`);
  });

  it("localizes known configured event types but preserves unknown identifiers", async () => {
    await mountCard({ fit_excluded_event_types: ["rain", "bushfire", "ABC-42"] });
    (internals as unknown as { hass: ReturnType<typeof fixedHass> }).hass = { ...hass, locale: { language: "fr" } } as ReturnType<typeof fixedHass>;
    (internals as unknown as { _updateMapData(): void })._updateMapData();
    card.requestUpdate("hass");
    await card.updateComplete;
    (internals as unknown as { updated(changed: Map<PropertyKey, unknown>): void }).updated(new Map([["hass", { ...hass, locale: { language: "en" } }]]));
    const local = card.shadowRoot!.querySelector<HTMLButtonElement>('[data-fit="local"]')!;
    expect(local.title).toBe("Types exclus du cadrage local\u00a0: pluie, feu de forêt, ABC-42. Ce réglage ne masque pas les incidents.");
    expect(local.title).toContain("\u00a0:");
    expect(local.getAttribute("aria-label")).toBe(`Cadrer la vue locale. ${local.title}`);
    // The exact same helper used by the visible explanation formats the ARIA copy.
    const visible = card.shadowRoot!.querySelector(".fit-control-explanation")!.textContent!;
    expect(visible).toContain("pluie, feu de forêt, ABC-42");
  });

  it("uses the new HA locale for the next marker-count announcement", async () => {
    await mountCard({});
    const messages = ["en", "fr"].map((language) => cardFormat(CARD_STRINGS.map.markerCountMany, { language } as never, { count: "2" }));
    expect(messages).toEqual(["2 entity markers displayed", "2 repères affichés"]);
  });

  it("rejects a scalar policy instead of matching substrings (#94)", async () => {
    await mountCard({});
    expect(() => card.setConfig({ ...base, fit_excluded_event_types: "Extreme Heat" } as never)).toThrow("must be a list");
  });

  it("fits all bounds with auto_fit off when no zoom was explicitly configured (#94)", async () => {
    await mountCard({ default_zoom: undefined, fit_excluded_event_types: ["Heat"] });
    const map = internals._map!;
    const fit = vi.spyOn(map as never as { fitBounds: () => void }, "fitBounds");
    expect(card.shadowRoot!.querySelector('[data-fit="all"]')?.textContent).toBe("Fit all");
    internals._boundsManager.fitCurrent(true);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fit).toHaveBeenCalledOnce();
    applyDelta({ default_zoom: 12, fit_excluded_event_types: ["Heat"] });
    const manager = internals._boundsManager as unknown as { updateLocale(locale: { language: string }): void };
    manager.updateLocale({ language: "fr" });
    expect(card.shadowRoot!.querySelector('[data-fit="all"]')?.textContent).toBe("Tout");
    expect(card.shadowRoot!.querySelector<HTMLButtonElement>('[data-fit="all"]')?.title).toBe("Cadrer toutes les entités");
  });

  it("excludes configured heat polygons and points from camera inputs only (#94)", async () => {
    await mountCard({ entities: ["geo_location.fire_a", "geo_location.fire_b"], fit_excluded_event_types: ["Heat"] });
    Object.assign(hass.states["geo_location.fire_a"].attributes, { event_type: "Heat" });
    Object.assign(hass.states["geo_location.fire_b"].attributes, { event_type: "Heat" });
    const inputs = vi.spyOn(internals._boundsManager, "updateFitInputs");
    internals._updateMapData();
    const [local, localBounds, all, allBounds] = inputs.mock.calls[0];
    expect(local).toEqual([]);
    expect(localBounds).toBeNull();
    expect(all.length).toBeGreaterThan(0);
    expect(allBounds?.isValid()).toBe(true);
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.fire_a")).toBe(true);
    expect(internals._markerManager?.markerCount).toBe(1);
    Object.assign(hass.states["geo_location.fire_a"].attributes, { event_type: "Extreme Heat" });
    internals._updateMapData();
    expect(inputs.mock.calls[1][1]?.isValid()).toBe(true);
  });

  it("adding an entity to the config adds its marker, and removing it removes the marker", async () => {
    await mountCard({});
    const before = internals._markerManager?.markerCount ?? 0;

    applyDelta({ entities: ["geo_location.fire_a", "geo_location.fire_b"] });
    expect(internals._markerManager?.markerCount).toBe(before + 1);

    applyDelta({ entities: ["geo_location.fire_a"] });
    expect(internals._markerManager?.markerCount).toBe(before);
  });

  it("turning show_warning_levels off removes the polygon layer and turning it on draws it again", async () => {
    await mountCard({ show_warning_levels: true });
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.fire_a")).toBe(true);

    applyDelta({ show_warning_levels: false });
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.fire_a")).toBe(false);

    applyDelta({ show_warning_levels: true });
    expect(internals._incidentManager?.isPolygonDrawn("geo_location.fire_a")).toBe(true);
  });

  it("keeps the user's camera across a config delta", async () => {
    await mountCard({});
    const map = internals._map!;
    map.setView([-20, 130], 5);
    const center = map.getCenter();
    const zoom = map.getZoom();

    applyDelta({ title: "Renamed" });
    applyDelta({ entities: ["geo_location.fire_a", "geo_location.fire_b"] });

    expect(map.getZoom()).toBe(zoom);
    expect(map.getCenter().lat).toBeCloseTo(center.lat, 6);
    expect(map.getCenter().lng).toBeCloseTo(center.lng, 6);
  });

  it("keeps the same Leaflet layer object for an unchanged polygon across config deltas", async () => {
    await mountCard({});
    const layer = internals._incidentManager?._layers.get("geo_location.fire_a");
    expect(layer).toBeDefined();

    applyDelta({ title: "Renamed" });
    applyDelta({ entities: ["geo_location.fire_a", "geo_location.fire_b"] });

    expect(internals._incidentManager?._layers.get("geo_location.fire_a")).toBe(layer);
  });
});
