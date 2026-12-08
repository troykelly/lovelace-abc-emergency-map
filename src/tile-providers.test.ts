import { describe, expect, it } from "vitest";
import { resolveTileProvider } from "./tile-providers";
import type { ABCEmergencyMapCardConfig } from "./types";

describe("resolveTileProvider", () => {
  it("keeps subdomains unspecified for Mapbox", () => {
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "mapbox",
      api_key: "test-token",
    };
    const resolved = resolveTileProvider(config, false);
    expect(resolved.url).toContain("access_token=test-token");
    expect(resolved.subdomains).toBeUndefined();
  });

  it("keeps custom subdomains unspecified for Leaflet defaults", () => {
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "custom",
      tile_url: "https://{s}.tiles.example/{z}/{x}/{y}.png",
    };
    const resolved = resolveTileProvider(config, false);
    expect(resolved.url).toBe(config.tile_url);
    expect(resolved.subdomains).toBeUndefined();
  });

  it("preserves explicit OSM subdomains", () => {
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "osm",
    };
    expect(resolveTileProvider(config, false).subdomains).toEqual(["a", "b", "c"]);
  });

  it("resolves HA raster tiles as same-origin path without a secret", () => {
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "homeassistant",
    };
    const result = resolveTileProvider(config, true);
    expect(result.url).toBe("/api/map_tiles/raster/{z}/{x}/{y}.png");
    expect(result.maxZoom).toBe(19);
    expect(result.attribution).toContain("OpenStreetMap");
    expect(result.dark).toBe(false);
  });

  it("lists the HA provider as an explicit selectable option", async () => {
    const { getAvailableTileProviders } = await import("./tile-providers");
    expect(getAvailableTileProviders()).toContainEqual({
      id: "homeassistant",
      name: "Home Assistant (cached raster)",
      requiresApiKey: false,
    });
  });
});
