/**
 * Card-level test for #124 acceptance "Apply source, tile, visibility and
 * warning-layer config deltas on the existing card without waiting for HA
 * state traffic."
 *
 * Path under test (src/abc-emergency-map-card.ts):
 *   setConfig(config) -> _updateTileLayer() (when the map exists), so a
 *   tile_provider change applies immediately, with the same hass object.
 *
 * The real card creates the real Leaflet map through _initializeMap. Tile
 * layers are counted on the live map (layers that are Leaflet TileLayers).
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
  _tileLayer?: unknown;
  _currentTileConfig?: { url: string };
  _updateTileLayer: () => void;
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
 * Counts Leaflet tile layers currently attached to the live map. Tile layers
 * are identified by their Leaflet class name (_url + _tiles present).
 */
function tileLayerCount(map: unknown): number {
  const layers = (map as { _layers?: Record<string, unknown> })._layers ?? {};
  return Object.values(layers).filter((layer) => {
    const l = layer as { _url?: unknown; _tiles?: unknown };
    return typeof l._url === "string" && l._tiles !== undefined;
  }).length;
}

function tileLayerUrls(map: unknown): string[] {
  const layers = (map as { _layers?: Record<string, unknown> })._layers ?? {};
  return Object.values(layers)
    .filter((layer) => {
      const l = layer as { _url?: unknown; _tiles?: unknown };
      return typeof l._url === "string" && l._tiles !== undefined;
    })
    .map((layer) => (layer as { _url: string })._url);
}

const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CARTO_HINT = "cartocdn";

describe("ABCEmergencyMapCard tile config applies on setConfig (#124)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  function baseConfig(extra: Record<string, unknown>) {
    return {
      type: "custom:abc-emergency-map-card",
      show_incident_list: false,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a"],
      ...extra,
    };
  }

  async function mountCard(extra: Record<string, unknown>): Promise<void> {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig(baseConfig(extra) as never);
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

  it("swaps to the new tile provider on setConfig with the same hass (A removed, B added)", async () => {
    await mountCard({ tile_provider: "osm" });
    expect(tileLayerCount(internals._map)).toBe(1);
    expect(tileLayerUrls(internals._map)).toEqual([OSM_URL]);
    const spy = vi.spyOn(internals, "_updateTileLayer");

    card.setConfig(baseConfig({ tile_provider: "cartodb" }) as never);

    expect(spy).toHaveBeenCalled();
    expect(tileLayerCount(internals._map)).toBe(1);
    const urls = tileLayerUrls(internals._map);
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toBe(OSM_URL);
    expect(urls[0]).toContain(CARTO_HINT);
    expect(internals._currentTileConfig?.url).toBe(urls[0]);
  });

  it("applies the OSM-only opt-in as a Leaflet layer option without extra layers", async () => {
    const leaflet = await import("leaflet");
    const L = (leaflet.default ?? leaflet) as typeof leaflet & { tileLayer: typeof leaflet.tileLayer };
    const tileLayerSpy = vi.spyOn(L, "tileLayer");
    (globalThis as unknown as { L: unknown }).L = L;
    await mountCard({ tile_provider: "osm", osm_send_origin_referer: true });
    expect(tileLayerCount(internals._map)).toBe(1);
    expect(tileLayerSpy).toHaveBeenCalledOnce();
    expect(tileLayerSpy.mock.calls[0]?.[1]).toMatchObject({ referrerPolicy: "strict-origin" });
    expect(tileLayerSpy.mock.calls[0]?.[1]).not.toHaveProperty("headers");
    expect(tileLayerSpy.mock.calls[0]?.[1]).not.toHaveProperty("cacheControl");
    expect(tileLayerSpy.mock.calls[0]?.[1]).not.toHaveProperty("pragma");
  });

  it("replaces the OSM layer when the origin Referer opt-in changes both ways", async () => {
    await mountCard({ tile_provider: "osm", osm_send_origin_referer: false });
    const initialLayer = internals._tileLayer as { options: { referrerPolicy?: string } };
    expect(initialLayer.options.referrerPolicy).not.toBe("strict-origin");
    card.setConfig(baseConfig({ tile_provider: "osm", osm_send_origin_referer: true }) as never);
    expect(tileLayerCount(internals._map)).toBe(1);
    expect((internals._tileLayer as { options: { referrerPolicy?: string } }).options.referrerPolicy).toBe("strict-origin");
    const privateLayer = internals._tileLayer;
    card.setConfig(baseConfig({ tile_provider: "osm", osm_send_origin_referer: false }) as never);
    expect(tileLayerCount(internals._map)).toBe(1);
    expect((internals._tileLayer as { options: { referrerPolicy?: string } }).options.referrerPolicy).not.toBe("strict-origin");
    expect(internals._tileLayer).not.toBe(privateLayer);
  });

  it("retries a failed OSM layer when the origin Referer policy changes", async () => {
    await mountCard({ tile_provider: "osm", osm_send_origin_referer: false });
    const failedLayer = internals._tileLayer as { fire: (event: string) => void };
    failedLayer.fire("tileerror");
    failedLayer.fire("tileerror");
    expect(tileLayerCount(internals._map)).toBe(0);

    card.setConfig(baseConfig({ tile_provider: "osm", osm_send_origin_referer: true }) as never);
    expect(tileLayerCount(internals._map)).toBe(1);
    expect((internals._tileLayer as { options: { referrerPolicy?: string } }).options.referrerPolicy).toBe("strict-origin");
    const optedInLayer = internals._tileLayer as { fire: (event: string) => void };
    optedInLayer.fire("tileerror");
    optedInLayer.fire("tileerror");
    expect(tileLayerCount(internals._map)).toBe(0);

    card.setConfig(baseConfig({ tile_provider: "osm", osm_send_origin_referer: false }) as never);
    expect(tileLayerCount(internals._map)).toBe(1);
    expect((internals._tileLayer as { options: { referrerPolicy?: string } }).options.referrerPolicy).not.toBe("strict-origin");
  });

  it("does not add a second tile layer when setConfig repeats the same provider", async () => {
    await mountCard({ tile_provider: "cartodb" });
    expect(tileLayerCount(internals._map)).toBe(1);
    const before = tileLayerUrls(internals._map);
    const layerBefore = internals._tileLayer;

    card.setConfig(baseConfig({ tile_provider: "cartodb" }) as never);
    card.setConfig(baseConfig({ tile_provider: "cartodb" }) as never);

    expect(tileLayerCount(internals._map)).toBe(1);
    expect(tileLayerUrls(internals._map)).toEqual(before);
    expect(internals._tileLayer).toBe(layerBefore);
  });
});
