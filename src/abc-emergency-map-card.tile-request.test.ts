import { afterEach, describe, expect, it, vi } from "vitest";
import L from "leaflet";
import { resolveTileProvider } from "./tile-providers";

const originalSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");

describe("explicit OSM tile request fixture (#287)", () => {
  afterEach(() => {
    if (originalSrc) Object.defineProperty(HTMLImageElement.prototype, "src", originalSrc);
    vi.restoreAllMocks();
  });

  it("uses one canonical URL per Leaflet tile and does not configure cache-bypass headers", () => {
    const requests: Array<{ url: string; referrerPolicy: string }> = [];
    const fixtureSetSrc = vi.fn(function (this: HTMLImageElement, value: string) {
      requests.push({ url: value, referrerPolicy: this.referrerPolicy });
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
      ...(resolved.referrerPolicy !== undefined ? { referrerPolicy: resolved.referrerPolicy } : {}),
      ...(resolved.subdomains !== undefined ? { subdomains: resolved.subdomains } : {}),
    });
    (layer as unknown as { _tileZoom: number })._tileZoom = 8;
    const createTile = (layer as unknown as {
      createTile: (coords: { x: number; y: number; z: number }, done: () => void) => HTMLElement;
    }).createTile.bind(layer);
    const tile = createTile({ x: 12, y: 34, z: 8 }, () => {});

    expect(tile).toBeInstanceOf(HTMLImageElement);
    expect(requests).toEqual([{ url: "https://tile.openstreetmap.org/8/12/34.png", referrerPolicy: "" }]);
    expect(new URL(requests[0]!.url).host).toBe("tile.openstreetmap.org");
    expect(fixtureSetSrc).toHaveBeenCalledTimes(1);
    expect(layer.options).not.toHaveProperty("headers");
    expect(layer.options).not.toHaveProperty("cacheControl");
    expect(layer.options).not.toHaveProperty("pragma");
  });

  it("sets strict-origin before the image URL only when explicitly opted in", () => {
    const requests: Array<{ url: string; referrerPolicy: string }> = [];
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: originalSrc?.get,
      set(this: HTMLImageElement, value: string) {
        requests.push({ url: value, referrerPolicy: this.referrerPolicy });
      },
    });
    const resolved = resolveTileProvider(
      { type: "custom:abc-emergency-map-card", tile_provider: "osm", osm_send_origin_referer: true },
      false,
    );
    const layer = L.tileLayer(resolved.url, {
      attribution: resolved.attribution,
      maxZoom: resolved.maxZoom,
      ...(resolved.referrerPolicy !== undefined ? { referrerPolicy: resolved.referrerPolicy } : {}),
    });
    (layer as unknown as { _tileZoom: number })._tileZoom = 8;
    (layer as unknown as { createTile: (coords: { x: number; y: number; z: number }, done: () => void) => HTMLElement })
      .createTile({ x: 12, y: 34, z: 8 }, () => {});
    expect(requests).toEqual([{ url: "https://tile.openstreetmap.org/8/12/34.png", referrerPolicy: "strict-origin" }]);
    expect(layer.options).not.toHaveProperty("headers");
    expect(layer.options).not.toHaveProperty("cacheControl");
    expect(layer.options).not.toHaveProperty("pragma");
  });
});
