/**
 * Source health for the status line (#121).
 *
 * Pure functions: they read hass states and return plain text. The status
 * text names entity IDs only, never coordinates or other location data.
 */

import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig } from "./types";
import { extractEntityMarkerData } from "./entity-markers";
import { cardNumber, french, type CardLocale } from "./ha-locale";

export const CARD_STRING_PREFIX_TRANSLATIONS: Array<[RegExp, (match: RegExpMatchArray, locale?: CardLocale) => string]> = [
  [/^Not an incident entity: (.*)$/u, (m) => `Entité non liée à un incident :\u00a0${m[1]}`],
  [/^Source not found: (.*)$/u, (m) => `Source introuvable :\u00a0${m[1]}`],
  [/^Source unavailable: (.*)$/u, (m) => `Source indisponible :\u00a0${m[1]}`],
  [/^Source has no incident list: (.*)$/u, (m) => `La source ne contient aucune liste d’incidents :\u00a0${m[1]}`],
  [/^No incidents reported by (.*); source may be unavailable$/u, (m) => `Aucun incident signalé par ${m[1]}\u00a0; la source peut être indisponible`],
  [/^(\d+) incidents? unresolved$/u, (m, locale) => `${cardNumber(Number(m[1]), locale)} incident${m[1] === "1" ? "" : "s"} non résolu${m[1] === "1" ? "" : "s"}`],
  [/^(\d+) of (\d+) listed incidents unresolved$/u, (m, locale) => `${cardNumber(Number(m[1]), locale)} incident${m[1] === "1" ? "" : "s"} non résolu${m[1] === "1" ? "" : "s"} sur ${cardNumber(Number(m[2]), locale)} répertoriés`],
];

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

/**
 * A geo_location state is the distance from home, so "unknown" is a valid
 * value for a live incident with no distance (#196). Only "unavailable" fails
 * it. Sensor and binary_sensor list sources fail on "unknown" too.
 */
function isFailed(entityId: string, stateValue: string | undefined): boolean {
  if (stateValue === undefined || stateValue === "unavailable") return true;
  if (entityId.startsWith("geo_location.")) return false;
  return stateValue === "unknown";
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
  // Location-only entities (people, phones) are not incident sources, so they
  // do not make a card "configured" for incident health (#121).
  const isIncidentSource = (id: string) =>
    !id.startsWith("person.") && !id.startsWith("device_tracker.");
  const configured: string[] = [
    ...(config.entity ? [config.entity] : []),
    ...(config.entities ?? []),
    ...(config.geo_location_sources ?? []),
  ];
  const incidentConfigured = configured.filter(isIncidentSource);
  const nativeSources = config.native_geo_location_sources ?? [];

  if (incidentConfigured.length === 0 && nativeSources.length === 0) {
    return { state: "not-configured", message: "No sources configured", problems: [] };
  }

  const problems: string[] = [];
  const directIds = [
    ...(config.entity ? [config.entity] : []),
    ...(config.entities ?? []),
  ];
  for (const id of directIds) {
    if (!isIncidentSource(id)) continue; // people and phones are not incident sources
    if (!id.startsWith("geo_location.")) {
      // The card draws only geo_location entities from entity/entities. A list
      // sensor here is never expanded, so it must not read as an empty feed.
      problems.push(`Not an incident entity: ${id}`);
      continue;
    }
    const entity = hass.states?.[id];
    if (!entity) problems.push(`Source not found: ${id}`);
    else if (isFailed(id, entity.state)) problems.push(`Source unavailable: ${id}`);
  }
  for (const id of config.geo_location_sources ?? []) {
    const entity = hass.states?.[id];
    if (!entity) {
      problems.push(`Source not found: ${id}`);
    } else if (isFailed(id, entity.state)) {
      problems.push(`Source unavailable: ${id}`);
    } else if (
      !Array.isArray(entity.attributes?.entity_ids) &&
      !Array.isArray(entity.attributes?.containing_entity_ids)
    ) {
      // A sensor with no incident list is not a valid feed, so its state
      // (for example a count) must not read as an empty result (#121).
      problems.push(`Source has no incident list: ${id}`);
    }
  }

  // IDs a legacy list source names but that cannot be drawn: missing from
  // hass.states, or with no coordinates. These are not an empty result.
  const listedIds = new Set<string>();
  for (const id of config.geo_location_sources ?? []) {
    const sourceEntity = hass.states?.[id];
    if (!sourceEntity) continue;
    const attrs = sourceEntity.attributes ?? {};
    for (const key of ["entity_ids", "containing_entity_ids"]) {
      const value = attrs[key];
      if (Array.isArray(value)) {
        for (const listedId of value as string[]) listedIds.add(listedId);
      }
    }
  }
  // A directly configured incident with no coordinates is unresolved too, as
  // the badge counts it (#121 F3). Polygon-only incidents are the example.
  for (const id of directIds) {
    // A missing direct ID is already "Source not found"; it is not also unresolved.
    const direct = hass.states?.[id];
    // A missing or unavailable direct entity is already reported as a failed
    // source, so it is not also counted as unresolved (#121 round six).
    if (id.startsWith("geo_location.") && direct && !isFailed(id, direct.state)) listedIds.add(id);
  }
  // A native source is a name matched against geo_location source attributes.
  // A name with no match is a misconfiguration. A name whose matches are all
  // unavailable is a failed source.
  const geoStates = Object.entries(hass.states ?? {}).filter(([id]) => id.startsWith("geo_location."));
  for (const name of nativeSources) {
    const matches = geoStates.filter(([, entity]) => entity.attributes?.source === name);
    if (matches.length === 0) {
      problems.push(`No incidents reported by ${name}; source may be unavailable`);
    } else if (matches.every(([, entity]) => entity.state === "unavailable")) {
      problems.push(`Source unavailable: ${name}`);
    } else {
      // Non-unavailable matches join the same listed set as the legacy and
      // direct IDs, so each incident is counted once (#121 round five).
      // An unavailable match among healthy ones is a failed incident, so the
      // source is partial, not populated (#121 F1). A direct report of the same
      // entity is not repeated.
      for (const [matchId, entity] of matches) {
        if (entity.state !== "unavailable") {
          listedIds.add(matchId);
          continue;
        }
        const line = `Source unavailable: ${matchId}`;
        if (!problems.includes(line)) problems.push(line);
      }
    }
  }

  const listedCount = listedIds.size;
  let unresolvedCount = 0;
  for (const listedId of listedIds) {
    const entity = hass.states?.[listedId];
    if (!entity || !extractEntityMarkerData(listedId, entity)) unresolvedCount += 1;
  }

  const unresolvedText =
    unresolvedCount === 1 ? "1 incident unresolved" : `${unresolvedCount} incidents unresolved`;

  if (unresolvedCount > 0) {
    const unresolvedLine =
      shownCount === 0 && problems.length === 0
        ? unresolvedText
        : `${unresolvedCount} of ${listedCount} listed incidents unresolved`;
    const allProblems = [unresolvedLine, ...problems];
    if (shownCount === 0) {
      return { state: "unavailable", message: allProblems.join(". "), problems: allProblems };
    }
    return {
      state: "partial",
      message: allProblems.join(". "),
      problems: allProblems,
    };
  }

  if (problems.length > 0 && shownCount === 0) {
    return {
      state: "unavailable",
      message: problems.join(". "),
      problems,
    };
  }

  if (problems.length > 0) {
    return {
      state: "partial",
      message: problems.join(". "),
      problems,
    };
  }

  if (shownCount === 0) {
    return { state: "empty", message: "No incidents", problems: [] };
  }

  // The on-map badge carries the incident count (#128); this row states only
  // source health, so the count is never shown twice (#121 design panel).
  return { state: "populated", message: "No source problems detected", problems: [] };
}

/**
 * Localizes card-owned status text while retaining source names unchanged.
 */
export function localizedSourceHealth(health: SourceHealth, locale?: CardLocale): string {
  if (!french(locale)) return health.message;
  if (health.state === "not-configured") return "Aucune source configurée";
  if (health.state === "empty") return "Aucun incident";
  if (health.state === "populated") return "Aucun problème de source détecté";
  if (health.problems.length === 0) return health.message;
  return health.problems.map((line) => {
    for (const [pattern, format] of CARD_STRING_PREFIX_TRANSLATIONS) {
      const match = line.match(pattern);
      if (match) return format(match, locale);
    }
    return line;
  }).join(". ");
}

/** Decorative icon for each state (#121); the text also carries its meaning. */
export function sourceStatusIcon(state: string | undefined): string {
  switch (state) {
    case "unavailable":
    case "partial":
      return "mdi:alert-circle-outline";
    case "empty":
      return "mdi:information-outline";
    default:
      return "mdi:information-outline";
  }
}
