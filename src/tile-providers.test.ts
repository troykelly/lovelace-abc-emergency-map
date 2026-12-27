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

  it("treats malformed Unicode API keys as missing-keys", () => {
    // Lone high surrogate
    const config1: ABCEmergencyMapCardConfig = { type: "custom:abc-emergency-map-card", tile_provider: "mapbox", api_key: "key\uD800" };
    expect(resolveTileProvider(config1, false)).toMatchObject({ url: "", issue: "missing-key" });

    // Lone low surrogate
    const config2: ABCEmergencyMapCardConfig = { type: "custom:abc-emergency-map-card", tile_provider: "cartodb", carto_api_key: "key\uDC00" };
    expect(resolveTileProvider(config2, false)).toMatchObject({ url: "", issue: "missing-key" });
  });

  it("keeps custom subdomains unspecified for Leaflet defaults", () => {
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

  describe("CARTO key (#351)", () => {
    const base = { type: "custom:abc-emergency-map-card" } as const;
    const host = (url: string) => new URL(url.replace("{s}", "a").replace(/\{[zxyr]\}/g, "1")).host;

    it("adds the key to the light and the dark tile URL", () => {
      const config = { ...base, tile_provider: "cartodb", carto_api_key: " dummy-carto " } as const;
      expect(resolveTileProvider(config, false).url).toBe("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=dummy-carto");
      expect(resolveTileProvider(config, true).url).toBe("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=dummy-carto");
    });

    it.each([undefined, "", "   ", null])("has no tile URL without a CARTO key (%j), also with a stored Mapbox key", (key) => {
      for (const dark of [false, true]) {
        const resolved = resolveTileProvider({ ...base, tile_provider: "cartodb", carto_api_key: key as never, api_key: "pk.dummy-mapbox" }, dark);
        expect(resolved).toMatchObject({ url: "", issue: "missing-key" });
        expect(JSON.stringify(resolved)).not.toContain("dummy-mapbox");
      }
    });

    it("sends each key only to its own host when both are stored", () => {
      const both = { ...base, api_key: "pk.dummy-mapbox", carto_api_key: "dummy-carto", tile_url: "https://tiles.example/{z}/{x}/{y}.png?t={accessToken}" };
      for (const id of ["none", "osm", "cartodb", "mapbox", "homeassistant", "custom"] as const) {
        for (const dark of [false, true]) {
          const { url } = resolveTileProvider({ ...both, tile_provider: id }, dark);
          expect(url.includes("dummy-carto")).toBe(id === "cartodb");
          if (url.includes("dummy-carto")) expect(host(url)).toBe("a.basemaps.cartocdn.com");
          if (id === "cartodb") expect(url).not.toContain("dummy-mapbox");
        }
      }
      expect(resolveTileProvider({ ...both, api_key: undefined, tile_provider: "mapbox" }, false)).toMatchObject({ url: "", issue: "missing-key" });
    });

    it("URL-encodes the key", () => {
      const key = "a+b&c=d#e/f {z}$&";
      for (const [id, option, parameter] of [["cartodb", "carto_api_key", "key"], ["mapbox", "api_key", "access_token"]] as const) {
        const { url } = resolveTileProvider({ ...base, tile_provider: id, [option]: key }, false);
        expect(url.endsWith(`${parameter}=${encodeURIComponent(key)}`)).toBe(true);
      }
    });

    it("accepts a key that YAML reads as a number", () => {
      expect(resolveTileProvider({ ...base, tile_provider: "cartodb", carto_api_key: 12345 as never }, false).url).toContain("?key=12345");
    });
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
