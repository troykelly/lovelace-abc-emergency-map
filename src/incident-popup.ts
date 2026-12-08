import type { HassEntity } from "home-assistant-js-websocket";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";
import { getAlertColor } from "./types";
import { createElement, safeUrl } from "./safe-content";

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
  config?: ABCEmergencyMapCardConfig
): HTMLElement {
  const article = createElement("article", "incident-popup");
  article.style.overflowWrap = "anywhere";
  article.style.wordBreak = "break-word";
  const titleId = `incident-popup-${id.replace(/[^a-zA-Z0-9]/g, "-")}-title`;
  article.setAttribute("role", "dialog");
  article.setAttribute("aria-labelledby", titleId);
  const color = getAlertColor(details.alert_level, config);
  const header = createElement("header", "incident-popup-header");
  header.style.borderLeft = `4px solid ${color}`;
  header.style.paddingLeft = "8px";
  const title = createElement("h3", "incident-popup-title", headline);
  title.id = titleId;
  header.appendChild(title);
  article.appendChild(header);
  const body = createElement("div", "incident-popup-body");
  const labels = { extreme: "Emergency Warning", severe: "Watch and Act", moderate: "Advice", minor: "Information", unknown: "Unknown" };
  const label = labels[details.alert_level] ?? "Unknown";
  const badge = createElement("div", "incident-alert-badge", label);
  badge.style.background = color;
  const rgb = color.replace("#", "");
  const luminance = (0.299 * parseInt(rgb.slice(0, 2), 16) + 0.587 * parseInt(rgb.slice(2, 4), 16) + 0.114 * parseInt(rgb.slice(4, 6), 16)) / 255;
  badge.style.color = luminance > 0.5 ? "#000000" : "#ffffff";
  badge.setAttribute("role", "status");
  badge.setAttribute("aria-label", `Alert level: ${label}`);
  body.appendChild(badge);
  const list = createElement("dl", "incident-popup-details");
  list.style.display = "grid";
  list.style.gridTemplateColumns = "auto minmax(0, 1fr)";
  list.style.columnGap = "8px";
  list.style.margin = "4px 0";
  const row = (label: string, value?: string | HTMLElement) => {
    if (!value) return;
    const dt = createElement("dt", "incident-popup-label", label);
    const dd = createElement("dd");
    dd.style.margin = "0 0 4px";
    if (typeof value === "string") dd.textContent = value;
    else dd.appendChild(value);
    list.append(dt, dd);
  };
  row("Agency:", details.agency);
  row("Type:", details.event_type === "unknown" ? undefined : details.event_type);
  row("Status:", details.status);
  const timestamp = sourceTime(details.updated);
  const time = timestamp ? createElement("time", undefined, `${timestamp.slice(0, 19).replace("T", " ")} UTC+00:00`) : undefined;
  if (time && timestamp) time.dateTime = timestamp;
  row("Source updated:", time ?? "Unknown");
  row("Distance:", details.distance);
  body.appendChild(list);
  if (details.alert_text) body.appendChild(createElement("div", "incident-popup-advice", details.alert_text));
  const href = safeUrl(details.external_link);
  if (href) {
    const wrap = createElement("div", "incident-popup-link");
    const link = createElement("a", undefined, "More Info →");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    wrap.appendChild(link);
    body.appendChild(wrap);
  }
  article.appendChild(body);
  return article;
}
