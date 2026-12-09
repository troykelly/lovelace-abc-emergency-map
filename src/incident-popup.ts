import type { HassEntity } from "home-assistant-js-websocket";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";
import { getSeverityColor } from "./types";
import { createElement, safeUrl } from "./safe-content";
import { cardDate, cardNumber, french, type CardLocale } from "./ha-locale";

/** Incident source fields shared by point and polygon popups. */
export interface IncidentDetails {
  alert_level: EmergencyIncident["alert_level"];
  agency?: string;
  event_type?: string;
  status?: string;
  updated?: string;
  distance?: string;
  alert_text?: string;
  external_link?: string;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function extractIncidentDetails(entity: HassEntity): IncidentDetails {
  const attrs = entity.attributes;
  const raw = text(attrs.alert_level)?.toLowerCase();
  const level = ["extreme", "severe", "moderate", "minor"].includes(raw ?? "")
    ? raw as IncidentDetails["alert_level"] : "unknown";
  const distance = entity.state.trim() ? Number(entity.state) : NaN;
  const units = text(attrs.unit_of_measurement);
  return {
    alert_level: level,
    agency: text(attrs.agency),
    event_type: text(attrs.event_type),
    status: text(attrs.status),
    updated: text(attrs.updated),
    distance: Number.isFinite(distance) && distance >= 0 && units ? `${distance} ${units}` : undefined,
    alert_text: text(attrs.alert_text),
    external_link: text(attrs.external_link) || text(attrs.link) || text(attrs.url),
  };
}

/**
 * Compact display of an exact UTC source time (#116 Gate 2): seconds are shown
 * only when non-zero, so no precision is lost. The zone stays attached to the
 * time with a non-breaking space.
 */
function displaySourceTime(iso: string): string {
  const seconds = iso.slice(17, 19);
  const clock = seconds === "00" ? iso.slice(11, 16) : iso.slice(11, 19);
  return `${iso.slice(0, 10)} ${clock}\u00a0UTC`;
}

/** Require a timezone-qualified ISO timestamp; never infer the browser timezone. */
function sourceTime(value?: string): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function createIncidentPopup(
  id: string,
  headline: string,
  details: IncidentDetails,
  config?: ABCEmergencyMapCardConfig,
  locale?: CardLocale,
  serverTimeZone?: string
): HTMLElement {
  const article = createElement("article", "incident-popup");
  article.style.overflowWrap = "anywhere";
  article.style.wordBreak = "break-word";
  const titleId = `incident-popup-${id.replace(/[^a-zA-Z0-9]/g, "-")}-title`;
  article.setAttribute("role", "dialog");
  article.setAttribute("aria-labelledby", titleId);
  const color = getSeverityColor(details.alert_level, config);
  const header = createElement("header", "incident-popup-header");
  header.style.borderLeft = `4px solid ${color}`;
  header.style.paddingLeft = "8px";
  const title = createElement("h3", "incident-popup-title", headline);
  title.id = titleId;
  if (french(locale)) title.lang = "en";
  header.appendChild(title);
  article.appendChild(header);
  const body = createElement("div", "incident-popup-body");
  const labels = { extreme: "Emergency Warning", severe: "Watch and Act", moderate: "Advice", minor: "Information", unknown: "Unknown" };
  const frenchLabels = { extreme: "Alerte d’urgence", severe: "Surveillez la situation et agissez", moderate: "Conseils", minor: "Information", unknown: "Inconnu" };
  const isFrench = french(locale);
  const label = isFrench ? frenchLabels[details.alert_level] ?? "Inconnu" : labels[details.alert_level] ?? "Unknown";
  const badge = createElement("div", "incident-alert-badge", label);
  badge.style.background = color;
  const rgb = color.replace("#", "");
  const luminance = (0.299 * parseInt(rgb.slice(0, 2), 16) + 0.587 * parseInt(rgb.slice(2, 4), 16) + 0.114 * parseInt(rgb.slice(4, 6), 16)) / 255;
  badge.style.color = luminance > 0.5 ? "#000000" : "#ffffff";
  badge.setAttribute("role", "status");
  badge.setAttribute("aria-label", `${isFrench ? "Niveau d’alerte :" : "Alert level:"} ${label}`);
  if (isFrench) badge.setAttribute("lang", "fr");
  body.appendChild(badge);
  const list = createElement("dl", "incident-popup-details");
  const row = (label: string, value?: string | HTMLElement) => {
    if (!value) return;
    const dt = createElement("dt", "incident-popup-label", label);
    const dd = createElement("dd");
    if (typeof value === "string") dd.textContent = value;
    else dd.appendChild(value);
    list.append(dt, dd);
  };
  row(isFrench ? "Agence :" : "Agency:", details.agency);
  row(isFrench ? "Type :" : "Type:", details.event_type === "unknown" ? undefined : details.event_type);
  row(isFrench ? "Statut :" : "Status:", details.status);
  const timestamp = sourceTime(details.updated);
  const time = timestamp ? createElement("time", undefined,
    locale ? cardDate(new Date(timestamp), locale, serverTimeZone, new Date(timestamp).getUTCSeconds() !== 0) : displaySourceTime(timestamp)) : undefined;
  if (time && timestamp) {
    time.dateTime = timestamp;
    time.title = timestamp;
  }
  row(isFrench ? "Source mise à jour :" : "Source updated:", time ?? (isFrench ? "Inconnu" : "Unknown"));
  const distance = details.distance
    ? details.distance.replace(/^([0-9]+(?:\.[0-9]+)?)\s+(.+)$/, (_match, number: string, unit: string) =>
      `${cardNumber(Number(number), locale)}${isFrench ? "\u00a0" : " "}${unit}`)
    : details.distance;
  row(isFrench ? "Distance :" : "Distance:", distance);
  body.appendChild(list);
  if (details.alert_text) {
    const advice = createElement("div", "incident-popup-advice", details.alert_text);
    if (isFrench) advice.lang = "en";
    body.appendChild(advice);
  }
  const href = safeUrl(details.external_link);
  if (href) {
    const wrap = createElement("div", "incident-popup-link");
    const link = createElement("a", undefined, isFrench ? "Plus d’informations →" : "More Info →");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    wrap.appendChild(link);
    body.appendChild(wrap);
  }
  article.appendChild(body);
  return article;
}
