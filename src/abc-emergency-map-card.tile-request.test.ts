import { afterEach, describe, expect, it, vi } from "vitest";
import L from "leaflet";
import { resolveTileProvider } from "./tile-providers";
import type { ABCEmergencyMapCardConfig } from "./types";

const originalSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");

describe("explicit OSM tile request fixture (#287)", () => {
  afterEach(() => {
    if (originalSrc) Object.defineProperty(HTMLImageElement.prototype, "src", originalSrc);
    vi.restoreAllMocks();
  });

  it("uses one canonical URL per Leaflet tile and does not configure cache-bypass headers", () => {
    const requests: string[] = [];
    const fixtureSetSrc = vi.fn(function (this: HTMLImageElement, value: string) {
      requests.push(value);
    });
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: originalSrc?.get,
      set: fixtureSetSrc,
    });

    const resolved = resolveTileProvider(
      { type: "custom:abc-emergency-map-card", tile_provider: "osm" },
      false,
    );
    const layer = L.tileLayer(resolved.url, {
      attribution: resolved.attribution,
      maxZoom: resolved.maxZoom,
      ...(resolved.subdomains !== undefined ? { subdomains: resolved.subdomains } : {}),
    });
    (layer as unknown as { _tileZoom: number })._tileZoom = 8;
    const createTile = (layer as unknown as {
      createTile: (coords: { x: number; y: number; z: number }, done: () => void) => HTMLElement;
    }).createTile.bind(layer);
    const tile = createTile({ x: 12, y: 34, z: 8 }, () => {});

    expect(tile).toBeInstanceOf(HTMLImageElement);
    expect(requests).toEqual(["https://tile.openstreetmap.org/8/12/34.png"]);
    expect(new URL(requests[0]).host).toBe("tile.openstreetmap.org");
    expect(fixtureSetSrc).toHaveBeenCalledTimes(1);
    expect(layer.options).not.toHaveProperty("headers");
    expect(layer.options).not.toHaveProperty("cacheControl");
    expect(layer.options).not.toHaveProperty("pragma");
  });

  it("sets an origin-only referrer policy on OSM tile images so HA's no-referrer page policy does not trigger OSM's block (#294)", () => {
    const order: string[] = [];
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: originalSrc?.get,
      set: function (this: HTMLImageElement) {
        order.push(`src:${this.referrerPolicy}`);
      },
    });
    const resolved = resolveTileProvider(
      { type: "custom:abc-emergency-map-card", tile_provider: "osm" },
      false,
    );
    expect(resolved.referrerPolicy).toBe("strict-origin");
    const layer = L.tileLayer(resolved.url, {
      maxZoom: resolved.maxZoom,
      referrerPolicy: resolved.referrerPolicy,
    });
    (layer as unknown as { _tileZoom: number })._tileZoom = 8;
    const tile = (layer as unknown as {
      createTile: (coords: { x: number; y: number; z: number }, done: () => void) => HTMLImageElement;
    }).createTile.call(layer, { x: 1, y: 2, z: 8 }, () => {});

    expect(tile.referrerPolicy).toBe("strict-origin");
    // The policy must be in place before the request starts.
    expect(order).toEqual(["src:strict-origin"]);
  });

  it("sends the origin to CARTO, for keys with website restrictions, and leaves custom tiles alone (#351)", () => {
    const carto: ABCEmergencyMapCardConfig = { type: "custom:abc-emergency-map-card", tile_provider: "cartodb", carto_api_key: "dummy-carto" };
    expect(resolveTileProvider(carto, false).referrerPolicy).toBe("strict-origin");
    expect(resolveTileProvider(carto, true).referrerPolicy).toBe("strict-origin");
    const configs: ABCEmergencyMapCardConfig[] = [
      { type: "custom:abc-emergency-map-card", tile_provider: "custom" as const, tile_url: "https://tiles.example/{z}/{x}/{y}.png" },
    ];
    for (const config of configs) {
      expect(resolveTileProvider(config, false).referrerPolicy).toBeUndefined();
      expect(resolveTileProvider(config, true).referrerPolicy).toBeUndefined();
    }
  });
});
