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

/** OpenStreetMap - Free, community-driven map tiles. */
const osmPreset: TileProviderPreset = {
  name: "OpenStreetMap",
  requiresApiKey: false,
  light: {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
    subdomains: ["a", "b", "c"],
  },
};

/** CartoDB/Carto - clean raster maps with light and dark styles. */
const cartodbPreset: TileProviderPreset = {
  name: "CartoDB",
  requiresApiKey: false,
  light: {
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
    subdomains: ["a", "b", "c", "d"],
  },
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    maxZoom: 20,
    subdomains: ["a", "b", "c", "d"],
  },
};

/** Mapbox - premium map tiles with light and dark variants. */
const mapboxPreset: TileProviderPreset = {
  name: "Mapbox",
  requiresApiKey: true,
  light: {
    url: "https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token={accessToken}",
    attribution: '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 22,
  },
  dark: {
    url: "https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/{z}/{x}/{y}?access_token={accessToken}",
    attribution: '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 22,
  },
};

const homeAssistantPreset: TileProviderPreset = {
  name: "Home Assistant (cached raster)",
  requiresApiKey: false,
  light: {
    url: "/api/map_tiles/raster/{z}/{x}/{y}.png",
    attribution: osmPreset.light.attribution,
    maxZoom: 19,
  },
};

/** Registry of all built-in tile providers. */
export const TILE_PROVIDERS: Record<
  Exclude<TileProviderId, "custom">,
  TileProviderPreset
> = {
  osm: osmPreset,
  cartodb: cartodbPreset,
  mapbox: mapboxPreset,
  homeassistant: homeAssistantPreset,
};

/** Default tile provider when none is specified. */
export const DEFAULT_TILE_PROVIDER: TileProviderId = "osm";

/** Resolve a provider configuration without exposing HA credentials. */
export function resolveTileProvider(
  config: ABCEmergencyMapCardConfig,
  darkMode: boolean
): TileProviderConfig & { dark?: boolean } {
  const providerId = config.tile_provider ?? DEFAULT_TILE_PROVIDER;
  if (providerId === "custom") return resolveCustomProvider(config);

  const preset = TILE_PROVIDERS[providerId];
  if (!preset) {
    console.warn(`ABC Emergency Map: Unknown tile provider "${providerId}", falling back to OSM`);
    return { ...TILE_PROVIDERS.osm.light };
  }
  if (preset.requiresApiKey && !config.api_key) {
    console.warn(`ABC Emergency Map: ${preset.name} requires an API key. Falling back to OSM.`);
    return { ...TILE_PROVIDERS.osm.light };
  }

  const variant = darkMode && preset.dark ? preset.dark : preset.light;
  return {
    ...variant,
    ...(providerId === "homeassistant" ? { dark: false } : {}),
    ...(config.api_key && variant.url.includes("{accessToken}")
      ? { url: variant.url.replace("{accessToken}", config.api_key) }
      : {}),
  };
}

/** Resolve a user-provided tile URL template. */
function resolveCustomProvider(config: ABCEmergencyMapCardConfig): TileProviderConfig {
  if (!config.tile_url) {
    console.warn("ABC Emergency Map: Custom tile provider requires tile_url. Falling back to OSM.");
    return { ...TILE_PROVIDERS.osm.light };
  }
  let url = config.tile_url;
  if (config.api_key && url.includes("{accessToken}")) {
    url = url.replace("{accessToken}", config.api_key);
  }
  return {
    url,
    attribution: config.tile_attribution ?? "Custom tiles",
    maxZoom: 19,
  };
}

/** List providers available in the editor. */
export function getAvailableTileProviders(): Array<{
  id: TileProviderId;
  name: string;
  requiresApiKey: boolean;
}> {
  const providers = Object.entries(TILE_PROVIDERS).map(([id, preset]) => ({
    id: id as TileProviderId,
    name: preset.name,
    requiresApiKey: preset.requiresApiKey,
  }));
  providers.push({ id: "custom", name: "Custom URL", requiresApiKey: false });
  return providers;
}
