/**
 * Keyboard-accessible incident list (#122).
 *
 * Optional list rendered below the map. Rows are sorted by severity (highest
 * first), then by entity id (ascending) so the order is deterministic. Each row
 * is a native button, so Tab, Enter and Space work without extra key handling.
 */

import { html, nothing, type TemplateResult } from "lit";
import { guard } from "lit/directives/guard.js";
import { repeat } from "lit/directives/repeat.js";
import type { HassEntity } from "home-assistant-js-websocket";
import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";
import { createLevelSymbol } from "./level-symbol";
import { cardDate, french, type CardLocale } from "./ha-locale";

/** One row in the incident list. */
export interface IncidentListRow {
  /** Entity id; also the stable secondary sort key. */
  id: string;
  headline: string;
  severity: EmergencyIncident["alert_level"];
  /** Text severity shown to the user, e.g. "Extreme". */
  severityText: string;
  /** Validated authority time (UTC ISO) from attributes.updated; undefined when missing or invalid. */
  updated: string | undefined;
}

/** Severity rank: higher means more severe. Matches incident-polygons.ts. */
const SEVERITY_RANK: Record<IncidentListRow["severity"], number> = {
  unknown: -1,
  minor: 0,
  moderate: 1,
  severe: 2,
  extreme: 3,
};

const SEVERITY_TEXT: Record<IncidentListRow["severity"], string> = {
  unknown: "Unknown",
  minor: "Minor",
  moderate: "Moderate",
  severe: "Severe",
  extreme: "Extreme",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats an ISO time for people as UTC "hh:mm d Mon yyyy", e.g. "14:59 6 Dec 2026".
 * Returns the input unchanged when it does not parse.
 */
export function formatIncidentTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} UTC`;
}

/**
 * Validates the authority time (`attributes.updated`). Requires an ISO 8601
 * date-time with an explicit zone (Z or +hh:mm); never guesses a zone and never
 * uses the Home Assistant state time. Returns a normalised UTC ISO string.
 */
export function authorityTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/i.exec(text);
  if (!m) return undefined;
  // Check the input's own Gregorian date first: Date.parse rolls 30 Feb into March.
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  if (m[7] !== undefined && (Number(m[7]) > 23 || Number(m[8]) > 59)) return undefined;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** Returns true only when the optional list is explicitly turned on. */
export function isIncidentListEnabled(config: ABCEmergencyMapCardConfig): boolean {
  return config.show_incident_list === true;
}

/**
 * Sorts rows by severity descending, then id ascending. Returns a new array.
 */
export function sortIncidentRows(rows: IncidentListRow[]): IncidentListRow[] {
  return [...rows].sort((a, b) => {
    const bySeverity = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (bySeverity !== 0) return bySeverity;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Builds sorted rows from the given entity ids. An id with no state or no
 * numeric coordinates is skipped, as it cannot be placed on the map.
 */
export function buildIncidentRows(hass: HomeAssistant, entityIds: string[]): IncidentListRow[] {
  const rows: IncidentListRow[] = [];
  for (const id of new Set(entityIds)) {
    const entity: HassEntity | undefined = hass.states[id];
    if (!entity) continue;
    const { latitude, longitude, alert_level, friendly_name, updated } = entity.attributes;
    if (typeof latitude !== "number" || typeof longitude !== "number") continue;

    const raw = typeof alert_level === "string" ? alert_level.toLowerCase() : "";
    const severity: IncidentListRow["severity"] =
      raw === "extreme" || raw === "severe" || raw === "moderate" || raw === "minor"
        ? raw
        : "unknown";

    rows.push({
      id,
      headline: typeof friendly_name === "string" && friendly_name ? friendly_name : id,
      severity,
      severityText: SEVERITY_TEXT[severity],
      updated: authorityTime(updated),
    });
  }
  return sortIncidentRows(rows);
}

/**
 * Renders the list. Returns nothing when the option is off. Rows are keyed by
 * entity id, so a refresh updates text in place and keeps the focused row.
 * `showMoreCue` is true only when the card measured the list as scrollable; the
 * cue is a separate line after the list, never an overlay on a row.
 */
export function renderIncidentList(
  config: ABCEmergencyMapCardConfig,
  rows: IncidentListRow[],
  onSelect: (id: string) => void,
  showMoreCue = false,
  locale?: CardLocale,
  serverTimeZone?: string,
  onScroll?: () => void,
  onRowKeydown?: (e: KeyboardEvent, id: string) => void
): TemplateResult | typeof nothing {
  if (!isIncidentListEnabled(config)) return nothing;
  const isFrench = french(locale);

  if (rows.length === 0) {
    return html`<div class="incident-list-empty" data-incident-list>${isFrench ? "Aucun incident à afficher." : "No incidents to list."}</div>`;
  }

  return html`
    <ul class="incident-list" data-incident-list aria-label="Incidents" @scroll=${() => onScroll?.()}>
      ${repeat(
        rows,
        (row) => row.id,
        (row) => html`
          <li>
            <button
              type="button"
              class="incident-row"
              data-incident-id=${row.id}
              @click=${() => onSelect(row.id)}
              @keydown=${(e: KeyboardEvent) => onRowKeydown?.(e, row.id)}
            >
              <span class="incident-row-severity">${guard([row.severity], () => createLevelSymbol(row.severity, 14))}${isFrench ? ({ unknown: "Inconnu", minor: "Mineur", moderate: "Modéré", severe: "Grave", extreme: "Extrême" }[row.severity]) : row.severityText}</span>
              <span class="incident-row-headline" lang=${isFrench ? "en" : ""}>${row.headline}</span>
              ${row.updated && !Number.isNaN(Date.parse(row.updated))
                ? html`<time class="incident-row-time" datetime=${row.updated}>${isFrench ? "Mis à jour " : "Updated "}${locale ? cardDate(new Date(row.updated), locale, serverTimeZone) : formatIncidentTime(row.updated)}</time>`
                : html`<span class="incident-row-time">${isFrench ? "Heure de mise à jour non disponible" : "Update time not available"}</span>`}
            </button>
          </li>
        `
      )}
    </ul>
    ${showMoreCue
      ? html`<div class="incident-list-more" aria-hidden="true">${isFrench ? "Autres incidents ci-dessous" : "More incidents below"}</div>`
      : nothing}
  `;
}
