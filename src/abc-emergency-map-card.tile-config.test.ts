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
import type { Map as LeafletMap, TileLayer } from "leaflet";

type Internals = {
  _map: LeafletMap;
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

    function haTiles(): HTMLImageElement[] {
      return [...card.shadowRoot!.querySelectorAll<HTMLImageElement>(
        'img.leaflet-tile[src*="/api/map_tiles/raster/"]',
      )];
    }

    function currentHaTile(): HTMLImageElement {
      expect(haTiles().length).toBeGreaterThan(0);
      return haTiles()[0];
    }

    function tilePath(tile: HTMLImageElement) {
      return new URL(tile.src).pathname;
    }

    function tileCoords(tile: HTMLImageElement) {
      const [, , , , z, x, png] = tilePath(tile).split("/");
      return { z: Number(z), x: Number(x), y: Number(png.replace(".png", "")) };
    }

    function sizeMap() {
      Object.defineProperties(internals._map.getContainer(), {
        clientWidth: { value: 360, configurable: true },
        clientHeight: { value: 300, configurable: true },
      });
      internals._map.invalidateSize({ pan: false });
      expect(haTiles().length).toBeGreaterThan(1);
    }

    function loadTiles(tiles: HTMLImageElement[]) {
      tiles.forEach((tile) => tile.dispatchEvent(new Event("load")));
    }

    async function mountHaCard() {
      const hass = hassFor();
      hass.connection.sendMessagePromise.mockResolvedValue({ token: "test-token" });
      await mountCard(haProvider, hass);
      return hass.connection.sendMessagePromise;
    }

    it("keeps the status visible until all current viewport tile images load", async () => {
      await mountHaCard();
      sizeMap();
      const [first, ...remaining] = haTiles();
      await vi.waitFor(() => expect(loadingChip()?.getAttribute("role")).toBe("status"));

      card.setConfig(baseConfig(haProvider) as never);
      await vi.waitFor(() => expect(loadingChip()).not.toBeNull());

      first.dispatchEvent(new Event("load"));
      await card.updateComplete;
      expect(loadingChip()).not.toBeNull();
      loadTiles(remaining);
      await vi.waitFor(() => expect(loadingChip()).toBeNull());
      expect(errorBanner()).toBeNull();
    });

    it("does not wait for a still-pending buffered tile after panning", async () => {
      await mountHaCard();
      sizeMap();
      const original = haTiles();
      const leftmostX = Math.min(...original.map((tile) => tileCoords(tile).x));
      const buffered = original.filter((tile) => tileCoords(tile).x === leftmostX);

      internals._map.panBy([256, 0], { animate: false });
      expect(haTiles()).toContain(buffered[0]);
      loadTiles(haTiles().filter((tile) => !buffered.includes(tile)));
      await vi.waitFor(() => expect(loadingChip()).toBeNull());
      expect(internals._tileLayer!.isLoading()).toBe(true);
      expect(errorBanner()).toBeNull();
    });

    it("ignores late events from a removed HA layer after a provider switch", async () => {
      const send = await mountHaCard();
      const oldLayer = internals._tileLayer!;
      const oldTile = currentHaTile();
      const oldEvent = { tile: oldTile, coords: tileCoords(oldTile) };

      card.setConfig(baseConfig({ tile_provider: "osm" }) as never);
      card.setConfig(baseConfig(haProvider) as never);
      await vi.waitFor(() => expect(tileLayerUrls(internals._map)[0]).toContain("/api/map_tiles/raster/"));
      await vi.waitFor(() => expect(loadingChip()).not.toBeNull());
      expect(internals._tileLayer).not.toBe(oldLayer);

      const sentBefore = send.mock.calls.length;
      // Emit a late layer event directly so Leaflet's own image-abort handling
      // cannot hide a missing guard in the card's event handlers.
      oldLayer.fire("tileerror", oldEvent);
      oldLayer.fire("tileload", oldEvent);
      await card.updateComplete;
      expect(loadingChip()).not.toBeNull();
      expect(errorBanner()).toBeNull();
      expect(send).toHaveBeenCalledTimes(sentBefore);

      currentHaTile().dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(errorBanner()?.textContent).toContain("Some map tiles could not load."));
      expect(loadingChip()).toBeNull();

      oldLayer.fire("tileload", oldEvent);
      await card.updateComplete;
      expect(errorBanner()?.textContent).toContain("Some map tiles could not load.");
    });

    it("ignores late tile events after a token refresh redraws the same layer", async () => {
      const send = await mountHaCard();
      sizeMap();
      const layer = internals._tileLayer!;
      const oldTile = currentHaTile();
      const secondOldTile = haTiles()[1];
      const secondFailedPath = tilePath(secondOldTile);
      const oldCoords = tileCoords(oldTile);

      send.mockResolvedValue({ token: "refreshed-test-token" });
      oldTile.dispatchEvent(new Event("error"));
      secondOldTile.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(currentHaTile().src).toContain("token=refreshed-test-token"));
      await card.updateComplete;
      expect(internals._tileLayer).toBe(layer);
      expect(errorBanner()).not.toBeNull();

      layer.fire("tileload", { tile: oldTile, coords: oldCoords });
      await card.updateComplete;
      expect(errorBanner()).not.toBeNull();

      loadTiles(haTiles().filter((tile) => tilePath(tile) !== secondFailedPath));
      await card.updateComplete;
      expect(errorBanner()).not.toBeNull();

      const pendingReplacement = haTiles().find((tile) => tilePath(tile) === secondFailedPath)!;
      pendingReplacement.dispatchEvent(new Event("load"));
      await vi.waitFor(() => expect(errorBanner()).toBeNull());
      expect(loadingChip()).toBeNull();

      layer.fire("tileerror", { tile: oldTile, coords: oldCoords });
      await card.updateComplete;
      expect(errorBanner()).toBeNull();
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("ignores retained off-viewport errors, then tracks errors when panned back", async () => {
      const send = await mountHaCard();
      sizeMap();
      const oldTiles = haTiles();
      const leftmost = oldTiles.reduce((left, tile) =>
        tileCoords(tile).x < tileCoords(left).x ? tile : left);
      const sentBefore = send.mock.calls.length;

      internals._map.panBy([256, 0], { animate: false });
      expect(haTiles()).toContain(leftmost); // Leaflet's keepBuffer retains the tile.
      leftmost.dispatchEvent(new Event("error"));
      loadTiles(haTiles().filter((tile) => tile !== leftmost));
      await vi.waitFor(() => expect(loadingChip()).toBeNull());
      expect(errorBanner()).toBeNull();
      expect(send).toHaveBeenCalledTimes(sentBefore);

      internals._map.panBy([-256, 0], { animate: false });
      await vi.waitFor(() => expect(errorBanner()).not.toBeNull());
      expect(send).toHaveBeenCalledTimes(sentBefore + 1);
      await vi.waitFor(() => expect(haTiles()).not.toContain(leftmost));
      loadTiles(haTiles());
      await vi.waitFor(() => expect(errorBanner()).toBeNull());
      expect(loadingChip()).toBeNull();
    });

    it("keeps a persistent failure visible without an automatic refresh loop, then retries", async () => {
      const send = await mountHaCard();
      sizeMap();
      const sentBefore = send.mock.calls.length;
      const initial = currentHaTile();
      initial.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(haTiles()).not.toContain(initial));
      expect(send).toHaveBeenCalledTimes(sentBefore + 1);

      const failed = currentHaTile();
      failed.dispatchEvent(new Event("error"));
      loadTiles(haTiles().filter((tile) => tile !== failed));
      await vi.waitFor(() => expect(errorBanner()).not.toBeNull());
      expect(send).toHaveBeenCalledTimes(sentBefore + 1);

      errorBanner()!.querySelector("button")!.click();
      await vi.waitFor(() => expect(haTiles()).not.toContain(failed));
      expect(send).toHaveBeenCalledTimes(sentBefore + 2);
      loadTiles(haTiles());
      await vi.waitFor(() => expect(errorBanner()).toBeNull());
      expect(loadingChip()).toBeNull();

      internals._map.zoomIn(1, { animate: false });
      await vi.waitFor(() => expect(loadingChip()).not.toBeNull());
      const zoomedTiles = haTiles().filter((tile) => tileCoords(tile).z === internals._map.getZoom());
      expect(zoomedTiles.length).toBeGreaterThan(1);
      loadTiles(zoomedTiles);
      await vi.waitFor(() => expect(loadingChip()).toBeNull());
      expect(errorBanner()).toBeNull();
    });
  });
});
