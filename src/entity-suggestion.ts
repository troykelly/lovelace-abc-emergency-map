import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig } from "./types";

const INCIDENT_ID = /^geo_location\.[a-z0-9_]+$/;
const SOURCE_ID = /^(?:binary_sensor|sensor)\.[a-z0-9_]+$/;

/** Suggest only the selected entity; never discover or snapshot its members. */
export function getEntitySuggestion(
  hass: HomeAssistant,
  entityId: string,
): { config: ABCEmergencyMapCardConfig } | null {
  const entity = hass.states[entityId];
  if (!entity?.attributes) return null;

  const type = "custom:abc-emergency-map-card";
  if (INCIDENT_ID.test(entityId)) {
    const { latitude, longitude } = entity.attributes;
    if (
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    )
      return null;
    return { config: { type, entities: [entityId] } };
  }

  if (!SOURCE_ID.test(entityId)) return null;
  let hasList = false;
  for (const key of ["entity_ids", "containing_entity_ids"]) {
    if (!Object.prototype.hasOwnProperty.call(entity.attributes, key)) continue;
    const members: unknown = entity.attributes[key];
    if (
      !Array.isArray(members) ||
      !members.every(
        (id: unknown) => typeof id === "string" && INCIDENT_ID.test(id),
      )
    )
      return null;
    hasList = true;
  }
  return hasList
    ? { config: { type, geo_location_sources: [entityId] } }
    : null;
}
