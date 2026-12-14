import type { ABCEmergencyMapCardConfig } from "./types";

export interface EntitySuggestionState {
  state: string;
  attributes: Record<string, unknown>;
}

export interface EntitySuggestionHass {
  states: Record<string, EntitySuggestionState | undefined>;
}

interface EntitySuggestion {
  config: ABCEmergencyMapCardConfig;
}

const GEO_LOCATION_ID = /^geo_location\.[a-z0-9_]+$/;
const LIST_SOURCE_ID = /^(?:sensor|binary_sensor)\.[a-z0-9_]+$/;

/** Return a preconfigured card for compatible incident or list-source entities. */
export function getEntitySuggestion(
  hass: EntitySuggestionHass,
  entityId: string,
): EntitySuggestion | null {
  if (GEO_LOCATION_ID.test(entityId)) {
    const state = hass.states[entityId];
    if (!state) return null;
    const { latitude, longitude } = state.attributes;
    if (
      typeof latitude !== "number" ||
      typeof longitude !== "number" ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 ||
      longitude < -180 || longitude > 180
    ) return null;
    return { config: { type: "custom:abc-emergency-map-card", entities: [entityId] } };
  }

  if (!LIST_SOURCE_ID.test(entityId)) return null;
  const state = hass.states[entityId];
  if (!state) return null;
  const attributes = state.attributes;
  const listNames = ["entity_ids", "containing_entity_ids"] as const;
  const present = listNames.filter((name) => Object.prototype.hasOwnProperty.call(attributes, name));
  if (present.length === 0) return null;
  for (const name of present) {
    const list = attributes[name];
    if (!Array.isArray(list) || !list.every((member) => typeof member === "string" && GEO_LOCATION_ID.test(member))) return null;
  }
  return { config: { type: "custom:abc-emergency-map-card", geo_location_sources: [entityId] } };
}
