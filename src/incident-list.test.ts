/**
 * Tests for the keyboard-accessible incident list (#122).
 */

import { describe, it, expect, vi } from "vitest";
import { render } from "lit";
import type { HassEntity } from "home-assistant-js-websocket";
import type { HomeAssistant } from "custom-card-helpers";
import {
  buildIncidentRows,
  isIncidentListEnabled,
  renderIncidentList,
  sortIncidentRows,
  type IncidentListRow,
} from "./incident-list";
import type { ABCEmergencyMapCardConfig } from "./types";

const POLYGON = {
  type: "Polygon",
  coordinates: [
    [
      [150, -34],
      [151, -34],
      [151, -33],
      [150, -33],
      [150, -34],
    ],
  ],
};

function entity(id: string, attributes: Record<string, unknown>): HassEntity {
  return {
    entity_id: id,
    state: "active",
    attributes: { friendly_name: id, ...attributes },
    last_changed: "2026-01-01T00:00:00+00:00",
    last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  } as HassEntity;
}

function hassWith(states: HassEntity[]): HomeAssistant {
  return {
    states: Object.fromEntries(states.map((s) => [s.entity_id, s])),
  } as unknown as HomeAssistant;
}

function row(id: string, severity: IncidentListRow["severity"]): IncidentListRow {
  return { id, headline: id, severity, severityText: severity, updated: undefined };
}

describe("sortIncidentRows", () => {
  it("sorts by severity descending, then entity id ascending", () => {
    const sorted = sortIncidentRows([
      row("geo_location.b", "minor"),
      row("geo_location.z", "extreme"),
      row("geo_location.a", "minor"),
      row("geo_location.m", "severe"),
      row("geo_location.c", "extreme"),
    ]);
    expect(sorted.map((r) => r.id)).toEqual([
      "geo_location.c",
      "geo_location.z",
      "geo_location.m",
      "geo_location.a",
      "geo_location.b",
    ]);
  });

  it("is deterministic regardless of input order", () => {
    const input = [
      row("geo_location.x", "moderate"),
      row("geo_location.y", "unknown"),
      row("geo_location.w", "moderate"),
      row("geo_location.v", "extreme"),
    ];
    const forward = sortIncidentRows(input).map((r) => r.id);
    const reversed = sortIncidentRows([...input].reverse()).map((r) => r.id);
    expect(reversed).toEqual(forward);
    expect(forward).toEqual([
      "geo_location.v",
      "geo_location.w",
      "geo_location.x",
      "geo_location.y",
    ]);
  });

  it("puts unknown severity below minor", () => {
    const sorted = sortIncidentRows([
      row("geo_location.u", "unknown"),
      row("geo_location.n", "minor"),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(["geo_location.n", "geo_location.u"]);
  });
});

describe("buildIncidentRows", () => {
  it("creates a row for a point-only warning (no geometry)", () => {
    const hass = hassWith([
      entity("geo_location.point", {
        latitude: -33.8,
        longitude: 151.2,
        alert_level: "severe",
      }),
    ]);
    const rows = buildIncidentRows(hass, ["geo_location.point"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("geo_location.point");
    expect(rows[0].severity).toBe("severe");
    expect(rows[0].severityText).toBe("Severe");
  });

  it("creates one distinct row per overlapping polygon incident", () => {
    const hass = hassWith([
      entity("geo_location.fire_a", {
        latitude: -33.5,
        longitude: 150.5,
        alert_level: "extreme",
        geojson: POLYGON,
      }),
      entity("geo_location.fire_b", {
        latitude: -33.6,
        longitude: 150.6,
        alert_level: "minor",
        geojson: POLYGON,
      }),
    ]);
    const rows = buildIncidentRows(hass, ["geo_location.fire_b", "geo_location.fire_a"]);
    const ids = rows.map((r) => r.id);
    expect(ids).toEqual(["geo_location.fire_a", "geo_location.fire_b"]);
    expect(rows[0].severityText).toBe("Extreme");
  });

  it("skips ids that have no state or no coordinates", () => {
    const hass = hassWith([entity("geo_location.nocoords", { alert_level: "minor" })]);
    expect(buildIncidentRows(hass, ["geo_location.nocoords", "geo_location.missing"])).toEqual([]);
  });
});

describe("renderIncidentList", () => {
  it("renders nothing when the option is off (default)", () => {
    const container = document.createElement("div");
    render(renderIncidentList({} as ABCEmergencyMapCardConfig, [row("geo_location.a", "minor")], () => {}), container);
    expect(container.querySelector("[data-incident-list]")).toBeNull();
    expect(container.querySelectorAll("button").length).toBe(0);
  });

  it("is off unless show_incident_list is exactly true", () => {
    expect(isIncidentListEnabled({} as ABCEmergencyMapCardConfig)).toBe(false);
    expect(isIncidentListEnabled({ show_incident_list: false } as ABCEmergencyMapCardConfig)).toBe(false);
    expect(isIncidentListEnabled({ show_incident_list: true } as ABCEmergencyMapCardConfig)).toBe(true);
  });

  it("renders an empty-state text and no rows for an empty list", () => {
    const container = document.createElement("div");
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [], () => {}), container);
    expect(container.querySelectorAll("button").length).toBe(0);
    expect(container.textContent).toContain("No incidents");
  });

  it("renders each row as a button with severity text and headline", () => {
    const container = document.createElement("div");
    const rows = sortIncidentRows([row("geo_location.a", "minor"), row("geo_location.b", "extreme")]);
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, rows, () => {}), container);
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBe(2);
    expect(buttons[0].getAttribute("data-incident-id")).toBe("geo_location.b");
    expect(buttons[0].textContent).toContain("extreme");
  });

  it("calls onSelect with the entity id when a row is activated", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const onSelect = vi.fn();
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [row("geo_location.a", "minor")], onSelect), container);
    (container.querySelector("button") as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledWith("geo_location.a");
    container.remove();
  });

  it("keeps focus and does not re-select when the list refreshes with the same ids", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const onSelect = vi.fn();
    const config = { show_incident_list: true } as ABCEmergencyMapCardConfig;
    const panTo = vi.fn();

    render(renderIncidentList(config, [row("geo_location.a", "extreme"), row("geo_location.b", "minor")], onSelect), container);
    const focused = container.querySelector('[data-incident-id="geo_location.b"]') as HTMLButtonElement;
    focused.focus();
    expect(document.activeElement).toBe(focused);

    // Refresh: same ids, changed headline and severity text.
    const refreshed = [
      { ...row("geo_location.a", "extreme"), headline: "updated" },
      { ...row("geo_location.b", "minor"), headline: "updated b" },
    ];
    render(renderIncidentList(config, refreshed, onSelect), container);

    expect(document.activeElement).toBe(focused);
    expect(container.querySelector('[data-incident-id="geo_location.b"]')).toBe(focused);
    expect(panTo).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    container.remove();
  });
});
