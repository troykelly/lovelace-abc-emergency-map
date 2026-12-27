/** Collapsed legend of the warning levels, in its own row below the map (#340). */

import { html, nothing, type TemplateResult } from "lit";
import { guard } from "lit/directives/guard.js";
import { createMarkerIconElement } from "./entity-markers";
import { french, type CardLocale } from "./ha-locale";
import { alertLevelLabel } from "./incident-popup";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";

/** Level, then its meaning in English and French. Highest level first. */
export const LEVEL_MEANINGS: Array<[EmergencyIncident["alert_level"], string, string]> = [
  ["extreme", "Danger in the area. Act immediately.", "Danger dans la zone. Agissez immédiatement."],
  ["severe", "Conditions are changing. Start taking action.", "La situation évolue. Commencez à agir."],
  ["moderate", "No immediate danger. Stay up to date.", "Pas de danger immédiat. Suivez la situation."],
  ["minor", "General information about an incident.", "Informations générales sur un incident."],
  ["unknown", "The source gives no known level.", "La source n’indique aucun niveau connu."],
];
export const ALERT_LEVEL_LABELS = Object.fromEntries(LEVEL_MEANINGS.map(([level, , fr]) => [level, fr])) as Record<EmergencyIncident["alert_level"], string>;

export function isLegendEnabled(config: ABCEmergencyMapCardConfig): boolean {
  return config.show_legend !== false;
}

/** The pin of the map itself, so the legend cannot differ from it. */
function legendPin(level: EmergencyIncident["alert_level"], config: ABCEmergencyMapCardConfig): HTMLElement {
  const pin = createMarkerIconElement(
    { entityId: "", domain: "geo_location", name: "", latitude: 0, longitude: 0, state: "", incidentDetails: { alert_level: level } },
    24, config);
  pin.setAttribute("aria-hidden", "true");
  return pin;
}

/** `onActivate` runs before the disclosure changes, `onToggle` after it. */
export function renderLevelLegend(
  config: ABCEmergencyMapCardConfig,
  locale: CardLocale | undefined,
  onActivate: (event: Event) => void,
  onToggle?: (event: Event) => void
): TemplateResult | typeof nothing {
  if (!isLegendEnabled(config)) return nothing;
  const isFrench = french(locale);
  return html`<details class="level-legend" @toggle=${(event: Event) => onToggle?.(event)}>
    <summary @click=${onActivate}><ha-icon aria-hidden="true" icon="mdi:chevron-right"></ha-icon> <span>${isFrench ? "Niveaux d’alerte" : "Warning levels"}</span></summary>
    <ul>
      ${LEVEL_MEANINGS.map(([level, english, frenchText]) => html`<li>
        ${guard([level, config], () => legendPin(level, config))}
        <span><strong class="legend-name">${alertLevelLabel(level, isFrench)}</strong> <span class="legend-meaning">${isFrench ? frenchText : english}</span></span>
      </li>`)}
    </ul>
  </details>`;
}
