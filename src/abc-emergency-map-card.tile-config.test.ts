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
import type { TileLayer } from "leaflet";

type Internals = {
  _map: unknown;
  _tileLayer?: TileLayer;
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
    hassUrl: () => "",
    connection: {
      sendMessagePromise: vi.fn().mockRejectedValue(new Error("unsupported")),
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

const OSM_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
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

  async function mountCard(extra: Record<string, unknown>, hass = hassFor()): Promise<void> {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig(baseConfig(extra) as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = hass;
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

  describe("Home Assistant tile readiness (#132)", () => {
    const haProvider = { tile_provider: "homeassistant" };
    const loadingChip = () => card.shadowRoot!.querySelector(".ha-tile-loading");
    const errorBanner = () => card.shadowRoot!.querySelector(".ha-tile-error");

    function currentHaTile(): HTMLImageElement {
      const tile = card.shadowRoot!.querySelector<HTMLImageElement>(
        'img.leaflet-tile[src*="/api/map_tiles/raster/"]',
      );
      expect(tile).not.toBeNull();
      return tile!;
    }

    async function mountHaCard() {
      const hass = hassFor();
      hass.connection.sendMessagePromise.mockResolvedValue({ token: "test-token" });
      await mountCard(haProvider, hass);
      return hass.connection.sendMessagePromise;
    }

    it("keeps the status visible until a current tile image loads", async () => {
      await mountHaCard();
      const tile = currentHaTile();
      expect(loadingChip()?.getAttribute("role")).toBe("status");

      card.setConfig(baseConfig(haProvider) as never);
      await card.updateComplete;
      expect(loadingChip()).not.toBeNull();

      tile.dispatchEvent(new Event("load"));
      await card.updateComplete;
      expect(loadingChip()).toBeNull();
      expect(errorBanner()).toBeNull();
    });

    it("ignores late events from a removed HA layer after a provider switch", async () => {
      const send = await mountHaCard();
      const oldLayer = internals._tileLayer!;
      const oldTile = currentHaTile();

      card.setConfig(baseConfig({ tile_provider: "osm" }) as never);
      card.setConfig(baseConfig(haProvider) as never);
      await vi.waitFor(() => expect(tileLayerUrls(internals._map)[0]).toContain("/api/map_tiles/raster/"));
      await card.updateComplete;
      expect(internals._tileLayer).not.toBe(oldLayer);

      const sentBefore = send.mock.calls.length;
      // Emit a late layer event directly so Leaflet's own image-abort handling
      // cannot hide a missing guard in the card's event handlers.
      oldLayer.fire("tileerror", { tile: oldTile });
      oldLayer.fire("tileload", { tile: oldTile });
      await card.updateComplete;
      expect(loadingChip()).not.toBeNull();
      expect(errorBanner()).toBeNull();
      expect(send).toHaveBeenCalledTimes(sentBefore);

      currentHaTile().dispatchEvent(new Event("error"));
      await card.updateComplete;
      expect(loadingChip()).toBeNull();
      expect(errorBanner()?.textContent).toContain("Some map tiles could not load.");

      oldLayer.fire("tileload", { tile: oldTile });
      await card.updateComplete;
      expect(errorBanner()?.textContent).toContain("Some map tiles could not load.");
    });

    it("ignores late tile events after a token refresh redraws the same layer", async () => {
      const send = await mountHaCard();
      const layer = internals._tileLayer!;
      const oldTile = currentHaTile();

      send.mockResolvedValue({ token: "refreshed-test-token" });
      oldTile.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(currentHaTile().src).toContain("token=refreshed-test-token"));
      await card.updateComplete;
      expect(internals._tileLayer).toBe(layer);
      expect(errorBanner()).not.toBeNull();

      layer.fire("tileload", { tile: oldTile });
      await card.updateComplete;
      expect(errorBanner()).not.toBeNull();

      currentHaTile().dispatchEvent(new Event("load"));
      await card.updateComplete;
      expect(errorBanner()).toBeNull();
    });
  });
});
