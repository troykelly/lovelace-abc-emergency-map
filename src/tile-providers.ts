/**
 * Tile Provider Presets
 *
 * Defines built-in tile providers with their configurations.
 * Each provider can have light and dark variants for theme support.
 */

import type {
  TileProviderId,
  TileProviderConfig,
  TileProviderPreset,
  ABCEmergencyMapCardConfig,
} from "./types";
import { HA_RASTER_ATTRIBUTION, HA_RASTER_MAX_ZOOM } from "./ha-raster-layer";

/**
 * OpenStreetMap tiles are an explicit legacy choice only.
 * The OSMF servers are best-effort and subject to their usage policy, which
 * requires a valid Referer. Home Assistant serves `Referrer-Policy:
 * no-referrer`, so tiles must override it per image or OSM returns its
 * "Access blocked" tile (#294). `strict-origin` sends only the HA origin and
 * nothing on an HTTPS-to-HTTP downgrade.
 */
const osmPreset: TileProviderPreset = {
  name: "OpenStreetMap",
  requiresApiKey: false,
  light: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
    referrerPolicy: "strict-origin",
  },
  // OSM doesn't have official dark tiles, so explicit dark mode uses light tiles
};

/**
 * CartoDB/Carto - Clean, minimal map tiles.
 * No API key required for basic usage. Has excellent dark mode support.
 */
const cartodbPreset: TileProviderPreset = {
  name: "CartoDB",
  requiresApiKey: false,
  light: {
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
    subdomains: ["a", "b", "c", "d"],
  },
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
    subdomains: ["a", "b", "c", "d"],
  },
};

/**
 * Mapbox - Premium map tiles with extensive customization.
 * Requires API key. Provides high-quality tiles with dark mode support.
 */
const mapboxPreset: TileProviderPreset = {
  name: "Mapbox",
  requiresApiKey: true,
  light: {
    url: "https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token={accessToken}",
    attribution:
      '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 22,
  },
  dark: {
    url: "https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/{z}/{x}/{y}?access_token={accessToken}",
    attribution:
      '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 22,
  },
};

/**
 * Registry of all built-in tile providers.
 */
export const TILE_PROVIDERS: Record<
  Exclude<TileProviderId, "custom" | "none">,
  TileProviderPreset
> = {
  osm: osmPreset,
  cartodb: cartodbPreset,
  mapbox: mapboxPreset,
  homeassistant: {
    name: "Home Assistant (experimental)",
    requiresApiKey: false,
    light: {
      url: "/api/map_tiles/raster/{z}/{x}/{y}.png",
      attribution: HA_RASTER_ATTRIBUTION,
      maxZoom: HA_RASTER_MAX_ZOOM,
    },
  },
};

/**
 * Default tile provider when none is specified.
 */
export const DEFAULT_TILE_PROVIDER: TileProviderId = "none";

function unavailable(issue: NonNullable<TileProviderConfig["issue"]>): TileProviderConfig {
  return { url: "", attribution: "", maxZoom: 19, issue };
}

/**
 * Resolves the tile configuration for a given card config.
 * Handles provider selection, dark mode variants, and custom URLs.
 *
 * @param config - The card configuration
 * @param darkMode - Whether dark mode is active
 * @returns The resolved tile provider configuration
 */
export function resolveTileProvider(
  config: ABCEmergencyMapCardConfig,
  darkMode: boolean
): TileProviderConfig {
  const providerId = config.tile_provider ?? DEFAULT_TILE_PROVIDER;

  if (providerId === "none") {
    return unavailable("unconfigured");
  }

  // Handle custom tile provider
  if (providerId === "custom") {
    return resolveCustomProvider(config);
  }

  // Get the preset for the specified provider
  const preset = Object.prototype.hasOwnProperty.call(TILE_PROVIDERS, providerId)
    ? TILE_PROVIDERS[providerId as keyof typeof TILE_PROVIDERS]
    : undefined;
  if (!preset) return unavailable("unknown");

  // Never use an unconfigured service or silently substitute another provider.
  if (preset.requiresApiKey && !config.api_key?.trim()) {
    return unavailable("missing-key");
  }

  // Select light or dark variant
  const variant = darkMode && preset.dark ? preset.dark : preset.light;

  // Inject API key if provided
  if (config.api_key && variant.url.includes("{accessToken}")) {
    return {
      ...variant,
      url: variant.url.replace("{accessToken}", config.api_key),
    };
  }

  return variant;
}

/**
 * Resolves a custom tile provider from user configuration.
 *
 * @param config - The card configuration
 * @returns The custom tile provider configuration
 */
function resolveCustomProvider(
  config: ABCEmergencyMapCardConfig
): TileProviderConfig {
  if (!config.tile_url?.trim() || !/^https?:\/\//i.test(config.tile_url)) {
    return unavailable("missing-url");
  }

  let url = config.tile_url;

  // Replace API key placeholder if provided
  if (config.api_key && url.includes("{accessToken}")) {
    url = url.replace("{accessToken}", config.api_key);
  }

  return {
    url,
    attribution:
      config.tile_attribution ?? "Custom tiles",
    maxZoom: 19,
  };
}

/**
 * Gets the list of available tile providers for the configuration UI.
 *
 * @returns Array of provider options with id and display name
 */
export function getAvailableTileProviders(): Array<{
  id: TileProviderId;
  name: string;
  requiresApiKey: boolean;
}> {
  const providers: Array<{
    id: TileProviderId;
    name: string;
    requiresApiKey: boolean;
  }> = [];

  for (const [id, preset] of Object.entries(TILE_PROVIDERS)) {
    providers.push({
      id: id as TileProviderId,
      name: preset.name,
      requiresApiKey: preset.requiresApiKey,
    });
  }

  providers.unshift({ id: "none", name: "No basemap (default)", requiresApiKey: false });

  // Add custom option
  providers.push({
    id: "custom",
    name: "Custom URL",
    requiresApiKey: false,
  });

  return providers;
}
