import type {
  Coords,
  DoneCallback,
  Map as LeafletMap,
  TileEvent,
  TileLayer,
  TileLayerOptions,
} from "leaflet";
import { leaflet } from "./card-leaflet";
import type { HaTileSession } from "./ha-tile-session";

export type HaBasemapState = "loading" | "ready" | "partial" | "unavailable";
type TileStatus = "pending" | "loaded" | "failed";

export const HA_RASTER_MAX_ZOOM = 19;
export const HA_RASTER_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const tileKey = ({ x, y, z }: Coords) => `${x}:${y}:${z}`;

/** Leaflet owns placement and wrapping; authenticated fetches never become image URLs. */
export function mountHaRaster(
  map: LeafletMap,
  url: string,
  session: HaTileSession,
  onStatus: (state: HaBasemapState) => void,
  onTileFailure: () => void,
): { layer: TileLayer; redraw: () => void; dispose: () => void } {
  const active = new Map<HTMLImageElement, () => void>();
  const entries = new Map<
    string,
    { tile: HTMLImageElement; status: TileStatus }
  >();
  // A refresh changes image identity, not the coverage gap. Keep failures until
  // the replacement for that exact coordinate loads or the view moves away.
  const unresolved = new Set<string>();
  let disposed = false;
  let redrawing = false;
  let queued = false;

  // createTile is Leaflet's documented extension point for asynchronous tiles.
  const RasterTileLayer = leaflet().TileLayer.extend({
    createTile(this: TileLayer, coords: Coords, done: DoneCallback) {
      const image = document.createElement("img");
      image.alt = "";
      image.setAttribute("role", "presentation");
      const request = new AbortController();
      let objectUrl: string | undefined;
      const cleanup = () => {
        active.delete(image);
        request.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        image.onload = null;
        image.onerror = null;
      };
      const finish = (error?: Error) => {
        if (request.signal.aborted) return;
        cleanup();
        done(error, image);
      };
      active.set(image, cleanup);
      image.onload = () => finish();
      image.onerror = () =>
        finish(new Error("Invalid Home Assistant raster tile"));
      void session
        .fetchTile(this.getTileUrl(coords), request.signal)
        .then((blob) => {
          if (request.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          image.src = objectUrl;
        })
        .catch(() =>
          finish(new Error("Home Assistant raster tile unavailable")),
        );
      return image;
    },
  }) as new (url: string, options: TileLayerOptions) => TileLayer;
  const layer = new RasterTileLayer(url, {
    attribution: HA_RASTER_ATTRIBUTION,
    maxNativeZoom: HA_RASTER_MAX_ZOOM,
    // Keep the map zoom and incident geometry independent of the raster limit.
    maxZoom: Infinity,
  });

  function reconcile() {
    if (disposed) return;
    const mapZoom = map.getZoom();
    const zoom = Math.min(Math.round(mapZoom), HA_RASTER_MAX_ZOOM);
    const size = layer.getTileSize();
    const center = map.project(map.getCenter(), zoom).floor();
    const half = map.getSize().divideBy(map.getZoomScale(mapZoom, zoom) * 2);
    const min = center.subtract(half).unscaleBy(size).floor();
    const max = center.add(half).unscaleBy(size).ceil().subtract([1, 1]);
    // Match Leaflet's EPSG:3857 grid: X wraps, Y never wraps.
    const world = map.getPixelWorldBounds(zoom);
    const minY = Math.max(min.y, Math.floor(world.min!.y / size.y));
    const maxY = Math.min(max.y, Math.ceil(world.max!.y / size.y) - 1);
    let pending = false;
    let failed = false;
    let loaded = false;
    for (let y = minY; y <= maxY; y++) {
      for (let x = min.x; x <= max.x; x++) {
        const key = `${x}:${y}:${zoom}`;
        const status = entries.get(key)?.status;
        loaded ||= status === "loaded";
        pending ||= status === undefined || status === "pending";
        failed ||= status === "failed" || unresolved.has(key);
      }
    }
    if (failed) {
      onStatus(loaded || pending ? "partial" : "unavailable");
      onTileFailure();
    } else {
      onStatus(pending || !loaded ? "loading" : "ready");
    }
  }

  function scheduleStatus() {
    if (queued || disposed) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      reconcile();
    });
  }

  function updateTile({ tile, coords }: TileEvent, status: TileStatus) {
    const key = tileKey(coords);
    const entry = entries.get(key);
    if (disposed || entry?.tile !== tile) return;
    entry.status = status;
    if (status === "failed") unresolved.add(key);
    if (status === "loaded") unresolved.delete(key);
    scheduleStatus();
  }

  function forgetTile({ tile, coords }: TileEvent) {
    active.get(tile)?.();
    const key = tileKey(coords);
    if (entries.get(key)?.tile !== tile) return;
    entries.delete(key);
    if (!redrawing) unresolved.delete(key);
    scheduleStatus();
  }

  const tileEvents = {
    loading: scheduleStatus,
    load: scheduleStatus,
    tileloadstart: ({ tile, coords }: TileEvent) => {
      entries.set(tileKey(coords), { tile, status: "pending" });
      scheduleStatus();
    },
    tileload: (event: TileEvent) => updateTile(event, "loaded"),
    tileerror: (event: TileEvent) => updateTile(event, "failed"),
    tileunload: forgetTile,
    tileabort: forgetTile,
  };
  const viewEvents = "move moveend zoom zoomend resize";
  layer.on(tileEvents).addTo(map);
  map.on(viewEvents, scheduleStatus);
  scheduleStatus();

  return {
    layer,
    redraw() {
      if (disposed) return;
      redrawing = true;
      try {
        layer.redraw();
      } finally {
        redrawing = false;
        // GridLayer redraw synchronously dispatches tileloadstart. A replacement
        // is pending here, not successful, so keep any matching failure.
        for (const key of unresolved) {
          if (!entries.has(key)) unresolved.delete(key);
        }
      }
      scheduleStatus();
    },
    dispose() {
      disposed = true;
      map.off(viewEvents, scheduleStatus);
      layer.off(tileEvents);
      for (const cleanup of active.values()) cleanup();
      entries.clear();
      unresolved.clear();
      layer.remove();
    },
  };
}
