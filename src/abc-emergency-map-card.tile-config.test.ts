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
    updateLocale() {}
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

// Imported here so that loading the card is paid for at collection, not out of
// the first test's time limit (#337).
import "./abc-emergency-map-card";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";
import type { Coords, Map as LeafletMap, TileLayer } from "leaflet";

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
    hassUrl: (path = "") => `${window.location.origin}${path}`,
    states: {
      "geo_location.fire_a": entity("geo_location.fire_a", -33.5, 150.5, POLYGON),
    },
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

  async function mountCard(extra: Record<string, unknown>, hass = hassFor()): Promise<void> {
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

  afterEach(async () => {
    card?.remove();
    // The card cleans up in a 0 ms timer. Wait for it before taking Leaflet
    // away: on a loaded host the card's auto-fit timer can be due already, and
    // it then runs first and needs Leaflet (#337).
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("swaps to the new tile provider on setConfig with the same hass (A removed, B added)", async () => {
    await mountCard({ tile_provider: "osm" });
    expect(tileLayerCount(internals._map)).toBe(1);
    expect(tileLayerUrls(internals._map)).toEqual([OSM_URL]);
    const spy = vi.spyOn(internals, "_updateTileLayer");

    card.setConfig(baseConfig({ tile_provider: "cartodb", carto_api_key: "dummy-carto" }) as never);

    expect(spy).toHaveBeenCalled();
    expect(tileLayerCount(internals._map)).toBe(1);
    const urls = tileLayerUrls(internals._map);
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toBe(OSM_URL);
    expect(urls[0]).toContain(CARTO_HINT);
    expect(internals._currentTileConfig?.url).toBe(urls[0]);
  });

  it("does not add a second tile layer when setConfig repeats the same provider", async () => {
    await mountCard({ tile_provider: "cartodb", carto_api_key: "dummy-carto" });
    expect(tileLayerCount(internals._map)).toBe(1);
    const before = tileLayerUrls(internals._map);
    const layerBefore = internals._tileLayer;

    card.setConfig(baseConfig({ tile_provider: "cartodb", carto_api_key: "dummy-carto" }) as never);
    card.setConfig(baseConfig({ tile_provider: "cartodb", carto_api_key: "dummy-carto" }) as never);

    expect(tileLayerCount(internals._map)).toBe(1);
    expect(tileLayerUrls(internals._map)).toEqual(before);
    expect(internals._tileLayer).toBe(layerBefore);
  });

  it("passes the OSM origin-only referrer policy to the live tile layer (#294)", async () => {
    await mountCard({ tile_provider: "osm" });
    const layer = internals._tileLayer as { options: { referrerPolicy?: unknown } };
    expect(layer.options.referrerPolicy).toBe("strict-origin");

    card.setConfig(baseConfig({ tile_provider: "cartodb", carto_api_key: "dummy-carto" }) as never);
    const carto = internals._tileLayer as { options: { referrerPolicy?: unknown } };
    expect(carto.options.referrerPolicy).toBe("strict-origin");
  });

  it("goes from no CARTO request to keyed tiles when the key is saved, and back (#351)", async () => {
    const hass = { ...hassFor(), locale: { language: "en" } };
    await mountCard({ tile_provider: "cartodb", api_key: "pk.dummy-mapbox" }, hass as never);
    const message = () => card.shadowRoot!.querySelector("[data-testid=basemap-status]")?.textContent?.replace(/\s+/g, " ").trim();
    expect(tileLayerCount(internals._map)).toBe(0);
    expect(card.shadowRoot!.querySelector(".map-wrapper [data-testid=basemap-status]")).toBeNull();
    expect(message()).toBe("Basemap unavailable This affects only the background map. CARTO needs an API key. Add it in the card settings.");

    internals.hass = { ...hass, locale: { language: "fr" } };
    await card.updateComplete;
    await card.updateComplete;
    // \s+ in message() also replaces the no-break space.
    expect(message()).toBe("Fond de carte indisponible Cela ne concerne que le fond de carte. CARTO nécessite une clé d’API. Ajoutez-la dans la configuration de la carte.");

    card.setConfig(baseConfig({ tile_provider: "cartodb", api_key: "pk.dummy-mapbox", carto_api_key: "dummy-carto" }) as never);
    await card.updateComplete;
    // The key is part of the URL, so a stamped tile cached for the old URL cannot come back.
    expect(tileLayerUrls(internals._map)).toEqual([expect.stringMatching(/cartocdn\.com.*\?key=dummy-carto$/)]);
    expect(message()).toBeUndefined();

    card.setConfig(baseConfig({ tile_provider: "cartodb", api_key: "pk.dummy-mapbox" }) as never);
    await card.updateComplete;
    expect(tileLayerCount(internals._map)).toBe(0);
    expect(message()).toContain("CARTO");
  });

  it("keeps the key out of the message and the console when CARTO refuses it (#351)", async () => {
    const output = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    await mountCard({ tile_provider: "cartodb", carto_api_key: "dummy-carto" });
    const layer = internals._tileLayer!;
    layer.fire("tileerror");
    layer.fire("tileerror");
    await card.updateComplete;
    expect(tileLayerCount(internals._map)).toBe(0);
    const message = card.shadowRoot!.querySelector("[data-testid=basemap-status]")!.textContent!;
    expect(message).toContain("This affects only the background map. CARTO tiles could not be loaded. Check the API key in the card settings.");
    expect(message + JSON.stringify(output.flatMap((spy) => spy.mock.calls.map((call) => call.map(String))))).not.toContain("dummy-carto");
  });

  it.each([
    [{ tile_provider: "mapbox", carto_api_key: "dummy-carto" }, false,
      "This affects only the background map. Mapbox needs an API key. Add it in the card settings.",
      "Cela ne concerne que le fond de carte. Mapbox nécessite une clé d’API. Ajoutez-la dans la configuration de la\u00a0carte."],
    [{ tile_provider: "mapbox", api_key: "pk.dummy-mapbox" }, true,
      "This affects only the background map. Mapbox tiles could not be loaded. Check the API key in the card settings.",
      "Cela ne concerne que le fond de carte. Échec du chargement des tuiles Mapbox. Vérifiez la clé d’API dans la configuration de la\u00a0carte."],
    [{ tile_provider: "cartodb", carto_api_key: "dummy-carto" }, true,
      "This affects only the background map. CARTO tiles could not be loaded. Check the API key in the card settings.",
      "Cela ne concerne que le fond de carte. Échec du chargement des tuiles CARTO. Vérifiez la clé d’API dans la configuration de la\u00a0carte."],
    [{ tile_provider: "osm" }, true,
      "This affects only the background map. The selected tile provider did not respond. Check its access and the card settings.",
      "Cela ne concerne que le fond de carte. Le fournisseur de tuiles n’a pas répondu. Vérifiez votre accès à ce fournisseur et la configuration de la\u00a0carte."],
    [{ tile_provider: "custom" }, false,
      "This affects only the background map. The custom provider needs a valid tile URL in the card settings.",
      "Cela ne concerne que le fond de carte. Le fournisseur personnalisé nécessite une URL de tuiles valide, à saisir dans la configuration de la\u00a0carte."],
    [{ tile_provider: "nope" }, false,
      "This affects only the background map. The tile provider is not recognized. Choose a supported provider in the card settings.",
      "Cela ne concerne que le fond de carte. Fournisseur non reconnu. Choisissez un fournisseur pris en charge dans la configuration de la\u00a0carte."],
  ])("explains the problem of %j in both languages (#351)", async (config, fails, english, french) => {
    const hass = { ...hassFor(), locale: { language: "en" } };
    await mountCard(config, hass as never);
    if (fails) for (let i = 0; i < 2; i++) internals._tileLayer!.fire("tileerror");
    await card.updateComplete;
    const message = () => card.shadowRoot!.querySelector("[data-testid=basemap-status] span")?.textContent;
    expect(message()).toBe(english);
    internals.hass = { ...hass, locale: { language: "fr" } };
    await card.updateComplete;
    await card.updateComplete;
    expect(message()).toBe(french);
  });

  it.each([
    ["en", "Basemap unavailable:"],
    ["fr", "Fond de carte indisponible\u00a0:"],
  ])("separates the title from the text once in the one-line Sections notice (%s, #351)", async (language) => {
    await mountCard({ tile_provider: "cartodb" }, { ...hassFor(), locale: { language } } as never);
    const text = () => card.shadowRoot!.querySelector("[data-testid=basemap-live]")!.textContent!.replace(/[ \n]+/g, " ").trim();
    const title = () => card.shadowRoot!.querySelector("[data-testid=basemap-status] strong")!.textContent!.replace(/[ \n]+/g, " ").trim();
    expect(text()).not.toContain(":");
    (card as unknown as { layout: string }).layout = "grid";
    await card.updateComplete;
    expect(title()).toBe(language === "fr" ? "Fond de carte indisponible\u00a0:" : "Basemap unavailable:");
    expect(title().match(/:/g)).toHaveLength(1);
  });

  it("announces the notice once, in a live region that exists before it, and not on state updates (#351)", async () => {
    const hass = { ...hassFor(), locale: { language: "en" } };
    await mountCard({ tile_provider: "osm" }, hass as never);
    const region = card.shadowRoot!.querySelector("[data-testid=basemap-live]")!;
    expect(region.getAttribute("role")).toBe("status");
    expect(region.textContent!.trim()).toBe("");
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    const settle = async () => { await card.updateComplete; await new Promise((resolve) => setTimeout(resolve, 0)); };

    for (let i = 0; i < 2; i++) internals._tileLayer!.fire("tileerror");
    await settle();
    expect(region.textContent).toContain("did not respond");
    expect(region.querySelector("ha-icon")!.getAttribute("aria-hidden")).toBe("true");
    expect(region.querySelector("[role], [aria-live]")).toBeNull();
    expect(changes.length).toBeGreaterThan(0);

    changes.length = 0;
    for (let i = 0; i < 5; i++) {
      internals.hass = { ...hass, states: { ...hass.states } };
      card.setConfig(baseConfig({ tile_provider: "osm" }) as never);
      await settle();
    }
    expect(changes).toEqual([]);
    observer.disconnect();
  });

  describe("Home Assistant tile readiness (#132)", () => {
    const haProvider = { tile_provider: "homeassistant" };
    const loadingChip = () => card.shadowRoot!.querySelector(".ha-tile-loading");
    const errorBanner = () => card.shadowRoot!.querySelector(".ha-tile-error");
    const coordinates = new WeakMap<HTMLImageElement, Coords>();

    beforeEach(async () => {
      const { TileLayer } = (await import("leaflet")).default;
      const fire = TileLayer.prototype.fire;
      vi.spyOn(TileLayer.prototype, "fire").mockImplementation(function (this: TileLayer, type, data, propagate) {
        if (type === "tileloadstart" && data) coordinates.set(data.tile, data.coords);
        return fire.call(this, type, data, propagate);
      });
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    });

    function haTiles(): HTMLImageElement[] {
      if (!tileLayerUrls(internals._map).some((url) => url.includes("/api/map_tiles/raster/"))) return [];
      return [...card.shadowRoot!.querySelectorAll<HTMLImageElement>("img.leaflet-tile")];
    }

    function currentHaTile(): HTMLImageElement {
      expect(haTiles().length).toBeGreaterThan(0);
      return haTiles()[0];
    }

    function tilePath(tile: HTMLImageElement) {
      const { x, y, z } = tileCoords(tile);
      return `${z}/${x}/${y}`;
    }

    function tileCoords(tile: HTMLImageElement) {
      return coordinates.get(tile)!;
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
      // No incidents, so the camera stays where the tests put it. With one, the
      // card pans to it 300 ms after mount and asks for new tiles, which on a
      // loaded host could happen in the middle of a test (#337).
      const hass = { ...hassFor(), states: {} as ReturnType<typeof hassFor>["states"] };
      hass.connection.sendMessagePromise.mockResolvedValue({ token: "a".repeat(64) });
      await mountCard(haProvider, hass);
      await vi.waitFor(() => expect(haTiles().length).toBeGreaterThan(0));
      return hass.connection.sendMessagePromise;
    }

    it("does not obtain a token by default or contact a third-party tile host", async () => {
      const hass = hassFor();
      await mountCard({}, hass);
      expect(tileLayerCount(internals._map)).toBe(0);
      expect(hass.connection.sendMessagePromise).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });

    it("uses an HA scoped header with redirects disabled and no token in the tile URL", async () => {
      await mountHaCard();
      expect(tileLayerUrls(internals._map)[0]).toBe(`${window.location.origin}/api/map_tiles/raster/{z}/{x}/{y}.png`);
      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/map_tiles\/raster\/\d+\/\d+\/\d+\.png$/),
        expect.objectContaining({
          redirect: "error",
          mode: "same-origin",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          headers: { "X-Map-Tiles-Token": "a".repeat(64) },
        }),
      );
    });

    it("keeps incidents and reports unsupported HA without installing a fallback layer", async () => {
      await mountCard({ ...haProvider, show_incident_list: true, hide_markers_for_polygons: true });
      await vi.waitFor(() => expect(errorBanner()?.textContent).toContain("No basemap. Home Assistant tiles are unavailable."));
      expect(errorBanner()?.textContent).not.toContain("incidents only");
      expect(card.shadowRoot?.textContent).toContain("geo_location.fire_a");
      expect(tileLayerCount(internals._map)).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("does not obtain a token for a mismatched HA origin", async () => {
      const hass = { ...hassFor(), hassUrl: (path = "") => `https://other.example${path}` };
      await mountCard(haProvider, hass);
      await vi.waitFor(() => expect(errorBanner()?.textContent).toContain("No basemap"));
      expect(hass.connection.sendMessagePromise).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });

    it("retains a light raster across dark mode and localizes fallback without obscuring the map", async () => {
      await mountHaCard();
      const original = internals._tileLayer;
      card.setConfig(baseConfig({ ...haProvider, dark_mode: "dark" }) as never);
      await card.updateComplete;
      expect(card.shadowRoot!.querySelector("ha-card")?.classList.contains("theme-dark")).toBe(true);
      expect(internals._tileLayer).toBe(original);

      const unsupported = { ...hassFor(), locale: { language: "fr-FR" } };
      internals.hass = unsupported;
      await vi.waitFor(() => expect(errorBanner()?.textContent).toContain("Aucun fond de carte. Les tuiles Home Assistant ne sont pas disponibles."));
      expect(errorBanner()?.textContent).not.toContain("incidents seulement");
      expect(errorBanner()?.closest(".map-wrapper")).toBeNull();
      expect(tileLayerCount(internals._map)).toBe(0);
    });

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

      send.mockResolvedValue({ token: "b".repeat(64) });
      oldTile.dispatchEvent(new Event("error"));
      secondOldTile.dispatchEvent(new Event("error"));
      await vi.waitFor(() => expect(haTiles()).not.toContain(oldTile));
      await vi.waitFor(() => expect(haTiles().some((tile) => tilePath(tile) === secondFailedPath)).toBe(true));
      await card.updateComplete; // Replacement has started, but no replacement tile has completed.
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
