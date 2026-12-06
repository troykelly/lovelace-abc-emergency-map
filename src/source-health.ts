/**
 * Source health for the status line (#121).
 *
 * Pure functions: they read hass states and return plain text. The status
 * text names entity IDs only, never coordinates or other location data.
 */

import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig } from "./types";

export type SourceHealthState =
  | "not-configured"
  | "empty"
  | "populated"
  | "partial"
  | "unavailable";

export interface SourceHealth {
  state: SourceHealthState;
  /** Plain-text status line shown on the card. */
  message: string;
  /** Problem lines, one per failing source. */
  problems: string[];
}

function isFailed(stateValue: string | undefined): boolean {
  return stateValue === undefined || stateValue === "unavailable" || stateValue === "unknown";
}

/**
 * Describes the health of configured sources.
 *
 * @param hass - Home Assistant instance
 * @param config - Card configuration
 * @param shownCount - Number of incidents the card will draw
 */
export function describeSourceHealth(
  hass: HomeAssistant,
  config: ABCEmergencyMapCardConfig,
  shownCount: number
): SourceHealth {
  const configured: string[] = [
    ...(config.entity ? [config.entity] : []),
    ...(config.entities ?? []),
    ...(config.geo_location_sources ?? []),
  ];
  const nativeSources = config.native_geo_location_sources ?? [];

  if (configured.length === 0 && nativeSources.length === 0) {
    return { state: "not-configured", message: "No sources configured", problems: [] };
  }

  const problems: string[] = [];
  for (const id of configured) {
    const entity = hass.states?.[id];
    if (!entity) {
      problems.push(`Source not found: ${id}`);
    } else if (isFailed(entity.state)) {
      problems.push(`Source unavailable: ${id}`);
    }
  }

  const countText = shownCount === 1 ? "1 incident" : `${shownCount} incidents`;

  if (problems.length > 0 && shownCount === 0) {
    return {
      state: "unavailable",
      message: problems[0],
      problems,
    };
  }

  if (problems.length > 0) {
    return {
      state: "partial",
      message: `${countText}. ${problems[0]}`,
      problems,
    };
  }

  if (shownCount === 0) {
    return { state: "empty", message: "No incidents", problems: [] };
  }

  return { state: "populated", message: countText, problems: [] };
}
