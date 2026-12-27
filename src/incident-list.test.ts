/**
 * Tests for the keyboard-accessible incident list (#122).
 */

import { describe, it, expect, vi } from "vitest";
import { render } from "lit";
import type { HassEntity } from "home-assistant-js-websocket";
import type { HomeAssistant } from "custom-card-helpers";
import {
  authorityTime,
  buildIncidentRows,
  formatIncidentTime,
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
  it("uses French severity, agency headline language, time and accessible empty state (#135)", () => {
    const container = document.createElement("div");
    const locale = { language: "fr-FR", time_format: "24", time_zone: "server" } as unknown as import("./ha-locale").CardLocale;
    const incident = { ...row("geo_location.fire", "severe"), headline: "Bushfire warning", updated: "2026-12-07T14:30:00Z" };
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [incident], () => {}, true, locale, "Australia/Sydney"), container);
    expect(container.querySelector(".incident-row-severity")?.textContent).toBe("Grave");
    expect(container.querySelector(".incident-row-headline")?.getAttribute("lang")).toBe("en");
    expect(container.querySelector(".incident-row-headline")?.textContent).toBe("Bushfire warning");
    expect(container.querySelector(".incident-row-time")?.textContent).toMatch(/8 déc\. 2026/);
    expect(container.querySelector(".incident-list-more")?.textContent).toBe("Autres incidents ci-dessous");
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [], () => {}, false, locale), container);
    expect(container.textContent).toContain("Aucun incident à afficher.");
  });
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

  it("renders the timestamp in an incident-row-time element after the headline", () => {
    const container = document.createElement("div");
    const r: IncidentListRow = {
      id: "geo_location.t",
      headline: "Bushfire near Lithgow",
      severity: "severe",
      severityText: "Severe",
      updated: "2026-01-01T00:00:00+00:00",
    };
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [r], () => {}), container);
    const timeEl = container.querySelector(".incident-row-time");
    expect(timeEl).not.toBeNull();
    expect(timeEl?.textContent?.trim()).toBe("Updated 00:00 1 Jan 2026 UTC");
    const headline = container.querySelector(".incident-row-headline");
    expect(headline).not.toBeNull();
    const pos = headline!.compareDocumentPosition(timeEl!);
    expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".incident-row")?.textContent).toContain("Bushfire near Lithgow");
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
});

describe("formatIncidentTime", () => {
  it("formats an ISO time as UTC hh:mm, day, short month, year", () => {
    expect(formatIncidentTime("2026-12-06T14:59:34.326Z")).toBe("14:59 6 Dec 2026 UTC");
  });

  it("returns the input unchanged when it does not parse", () => {
    expect(formatIncidentTime("not a time")).toBe("not a time");
  });
});

describe("renderIncidentList severity and headline markup (#122 r3)", () => {
  it("renders severity as its own incident-row-severity element before the headline", () => {
    const container = document.createElement("div");
    const r: IncidentListRow = {
      id: "geo_location.s",
      headline: "Flood warning",
      severity: "moderate",
      severityText: "Moderate",
      updated: undefined,
    };
    render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, [r], () => {}), container);
    const sev = container.querySelector(".incident-row-severity");
    const head = container.querySelector(".incident-row-headline");
    expect(sev?.textContent?.trim()).toBe("Moderate");
    expect(head?.textContent?.trim()).toBe("Flood warning");
    expect(sev!.compareDocumentPosition(head!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("renderIncidentList more-incidents cue (#122 r3)", () => {
  const cfg = { show_incident_list: true } as ABCEmergencyMapCardConfig;
  const rows = [row("geo_location.a", "minor")];

  it("renders no cue by default", () => {
    const container = document.createElement("div");
    render(renderIncidentList(cfg, rows, () => {}), container);
    expect(container.querySelector(".incident-list-more")).toBeNull();
  });

  it("renders the cue text after the list when the list overflows", () => {
    const container = document.createElement("div");
    render(renderIncidentList(cfg, rows, () => {}, true), container);
    const cue = container.querySelector(".incident-list-more");
    expect(cue?.textContent?.trim()).toBe("More incidents below");
    const list = container.querySelector("ul.incident-list");
    expect(list!.compareDocumentPosition(cue!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("cue is not a live region and is hidden from assistive tech (#297)", () => {
    const container = document.createElement("div");
    render(renderIncidentList(cfg, rows, () => {}, true), container);
    const cue = container.querySelector(".incident-list-more")!;
    expect(cue.getAttribute("aria-hidden")).toBe("true");
    expect(cue.getAttribute("role")).toBeNull();
    expect(cue.getAttribute("aria-live")).toBeNull();
  });

  it("forwards list scroll events to the callback (#297)", () => {
    const container = document.createElement("div");
    const onScroll = vi.fn();
    render(renderIncidentList(cfg, rows, () => {}, false, undefined, undefined, onScroll), container);
    container.querySelector("ul.incident-list")!.dispatchEvent(new Event("scroll"));
    expect(onScroll).toHaveBeenCalledTimes(1);
  });
});

describe("authority time in list rows (#122)", () => {
  const cfg = { show_incident_list: true } as ABCEmergencyMapCardConfig;
  const build = (attrs: Record<string, unknown>) => buildIncidentRows(
    hassWith([entity("geo_location.a", { latitude: -33, longitude: 150, ...attrs })]), ["geo_location.a"])[0];

  it("uses only attributes.updated, normalised to UTC ISO", () => {
    expect(build({ updated: "2026-12-07T16:30:15+02:00" }).updated).toBe("2026-12-07T14:30:15.000Z");
    expect(build({ updated: " 2026-12-07T14:30:00Z " }).updated).toBe("2026-12-07T14:30:00.000Z");
  });

  it.each([undefined, "", "garbage", "2026-12-07T14:30:00", "2026-12-07", "2026-13-45T99:00:00Z", 42, null])(
    "has no time and never falls back to HA state time for %j", (bad) => {
      expect(build({ updated: bad }).updated).toBeUndefined();
    });

  it("validates the calendar in the input's own date before parsing offsets (#122)", () => {
    expect(build({ updated: "2028-02-29T10:00:00Z" }).updated).toBe("2028-02-29T10:00:00.000Z");
    expect(build({ updated: "2026-03-01T00:30:00+02:00" }).updated).toBe("2026-02-28T22:30:00.000Z");
    for (const bad of ["2026-02-30T10:00:00Z", "2026-02-29T10:00:00Z", "2026-04-31T10:00:00+02:00", "2026-00-10T10:00:00Z", "2026-01-00T10:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T10:60:00Z", "2026-01-01T10:00:60Z", "2026-01-01T10:00:00+24:00", "2026-01-01T10:00:00+01:60"]) {
      expect(authorityTime(bad), bad).toBeUndefined();
    }
  });

  it("renders literal Updated / Update time not available, in English and French (#122)", () => {
    const good = build({ updated: "2026-12-07T14:30:00Z" });
    const c = document.createElement("div");
    render(renderIncidentList(cfg, [good], () => {}), c);
    expect(c.querySelector("time")?.textContent?.trim()).toBe("Updated 14:30 7 Dec 2026 UTC");
    const fr = document.createElement("div");
    const loc = { language: "fr", time_format: "24", time_zone: "server" } as never;
    render(renderIncidentList(cfg, [good], () => {}, false, loc, "Australia/Sydney"), fr);
    expect(fr.querySelector("time")?.textContent?.trim()).toMatch(/^Mis à jour .*2026/);
    for (const u of [undefined, "2026-02-30T10:00:00Z"]) {
      const d = document.createElement("div");
      render(renderIncidentList(cfg, [build({ updated: u })], () => {}), d);
      expect(d.querySelector(".incident-row-time")?.textContent?.trim()).toBe("Update time not available");
    }
    const f2 = document.createElement("div");
    render(renderIncidentList(cfg, [build({})], () => {}, false, loc), f2);
    expect(f2.querySelector(".incident-row-time")?.textContent?.trim()).toBe("Heure de mise à jour non disponible");
  });

  it("renders valid time as ISO dateTime with a UTC label, else the same Unknown text", () => {
    const c = document.createElement("div");
    const good = build({ updated: "2026-12-07T14:30:00Z" });
    render(renderIncidentList(cfg, [good], () => {}), c);
    expect(c.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-07T14:30:00.000Z");
    expect(c.querySelector("time")?.textContent).toContain("UTC");
    const texts = [undefined, "garbage", "2026-12-07T14:30:00"].map((u) => {
      const d = document.createElement("div");
      render(renderIncidentList(cfg, [build({ updated: u })], () => {}), d);
      expect(d.querySelector("time")).toBeNull();
      return d.querySelector(".incident-row-time")?.textContent?.trim();
    });
    expect(new Set(texts).size).toBe(1);
    expect(texts[0]).toContain("Update time not available");
    const fr = document.createElement("div");
    render(renderIncidentList(cfg, [build({})], () => {}, false, { language: "fr", time_format: "24", time_zone: "server" } as never), fr);
    expect(fr.querySelector(".incident-row-time")?.textContent).toContain("Heure de mise à jour non disponible");
  });

  it("shows the server zone label, not a wrong one, in HA locale", () => {
    const c = document.createElement("div");
    render(renderIncidentList(cfg, [build({ updated: "2026-12-07T14:30:00Z" })], () => {}, false,
      { language: "en", time_format: "24", time_zone: "server" } as never, "Australia/Sydney"), c);
    expect(c.querySelector("time")?.textContent).toMatch(/9 Dec 2026.*(GMT\+11|AEDT)|2:30|01:30/);
  });
});

describe("list level symbol (#340)", () => {
  it("shows the symbol of each level inside its row, hidden from assistive technology, and keeps it on a refresh", () => {
    const host = document.createElement("div");
    const levels = ["extreme", "severe", "moderate", "minor", "unknown"] as const;
    const draw = () => render(renderIncidentList({ show_incident_list: true } as ABCEmergencyMapCardConfig, levels.map((level) => row(level, level)), vi.fn()), host);
    draw();
    const symbols = [...host.querySelectorAll<SVGSVGElement>(".incident-row-severity > svg")];
    expect(symbols.map((svg) => svg.dataset.level)).toEqual([...levels]);
    expect(symbols.every((svg) => svg.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(host.querySelector(".incident-row-severity")!.textContent).toBe("extreme");
    draw();
    expect(host.querySelector(".incident-row-severity > svg")).toBe(symbols[0]);
  });
});
