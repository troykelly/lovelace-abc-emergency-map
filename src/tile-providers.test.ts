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

  it("makes an unconfigured card unavailable without a remote request", () => {
    expect(resolveTileProvider({ type: "custom:abc-emergency-map-card" }, false)).toMatchObject({
      url: "",
      issue: "unconfigured",
    });
  });

  it("never substitutes OSM for invalid providers or missing credentials", () => {
    const base = { type: "custom:abc-emergency-map-card" } as const;
    expect(resolveTileProvider({ ...base, tile_provider: "unsupported" as never }, false)).toMatchObject({ url: "", issue: "unknown" });
    expect(resolveTileProvider({ ...base, tile_provider: "mapbox" }, false)).toMatchObject({ url: "", issue: "missing-key" });
    expect(resolveTileProvider({ ...base, tile_provider: "custom" }, false)).toMatchObject({ url: "", issue: "missing-url" });
  });

  it("keeps OSM referrer policy private by default and opts in to origin only", () => {
    const base: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "osm",
    };
    expect(resolveTileProvider(base, false).referrerPolicy).toBeUndefined();
    expect(resolveTileProvider({ ...base, osm_send_origin_referer: false }, false).referrerPolicy).toBeUndefined();
    expect(resolveTileProvider({ ...base, osm_send_origin_referer: true }, false).referrerPolicy).toBe("strict-origin");
  });

  it("does not apply the OSM referrer opt-in to other providers", () => {
    const resolved = resolveTileProvider({
      type: "custom:abc-emergency-map-card",
      tile_provider: "cartodb",
      osm_send_origin_referer: true,
    }, false);
    expect(resolved.referrerPolicy).toBeUndefined();
  });

  it("resolves explicit OSM to the canonical host without subdomain rotation", () => {
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      tile_provider: "osm",
    };

    const resolved = resolveTileProvider(config, false);
    expect(resolved.url).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(resolved.subdomains).toBeUndefined();
    expect(new URL(resolved.url.replace("{z}/{x}/{y}", "10/512/512")).host).toBe("tile.openstreetmap.org");
  });
});
