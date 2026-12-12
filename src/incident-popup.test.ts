import { describe, expect, it } from "vitest";
import type { HassEntity } from "home-assistant-js-websocket";
import { createPopupContent, extractEntityMarkerData } from "./entity-markers";
import { extractIncidentDetails, createIncidentPopup } from "./incident-popup";

function entity(attributes: Record<string, unknown> = {}, state = "12.4"): HassEntity {
  return { entity_id: "geo_location.synthetic", state, last_updated: "2026-12-08T09:00:00Z", attributes: {
    latitude: 0, longitude: 0, friendly_name: "Synthetic incident", agency: "Synthetic Agency",
    source: "Not the agency", event_type: "Bushfire", alert_level: "severe", status: "Active",
    updated: "2026-12-07T14:30:00Z", unit_of_measurement: "km", ...attributes,
  } } as unknown as HassEntity;
}

describe("incident popup source details (#116)", () => {
  it("uses identical point and polygon details, not HA freshness or generic state", () => {
    const source = entity();
    const point = createPopupContent(extractEntityMarkerData(source.entity_id, source)!);
    const polygon = createIncidentPopup(source.entity_id, "Synthetic incident", extractIncidentDetails(source));
    expect(point.textContent).toBe(polygon.textContent);
    expect(point.textContent).toContain("Watch and Act");
    expect(point.textContent).toContain("Agency:Synthetic Agency");
    expect(point.textContent).toContain("Source updated:2026-12-07 14:30\u00a0UTC");
    expect(point.textContent).toContain("Distance:12.4 km");
    expect(point.textContent).not.toContain("2026-12-08");
    expect(point.textContent).not.toContain("Not the agency");
    expect(point.querySelector("time")?.dateTime).toBe("2026-12-07T14:30:00.000Z");
    expect(point.querySelector("a")).toBeNull();
  });

  it.each([undefined, "unrecognised"])("keeps %s severity unknown and rejects ambiguous source time", (alert_level) => {
    const popup = createPopupContent(extractEntityMarkerData("geo_location.synthetic", entity({
      alert_level, updated: "2026-12-07T14:30:00", agency: undefined, event_type: undefined, status: undefined,
    }, "unknown"))!);
    expect(popup.textContent).toContain("Unknown");
    expect(popup.textContent).toContain("Source updated:Unknown");
    expect(popup.textContent).not.toContain("Information");
    expect(popup.textContent).not.toMatch(/Agency:|Type:|Status:|Distance:/);
  });

  it("uses text nodes for all source values and rejects unsafe links", () => {
    const payload = '<img src=x onerror="alert(1)">';
    const popup = createPopupContent(extractEntityMarkerData("geo_location.synthetic", entity({
      friendly_name: payload, agency: payload, event_type: payload, status: payload,
      alert_text: payload, external_link: "javascript:alert(1)", updated: payload,
    }))!);
    expect(popup.textContent).toContain(payload);
    expect(popup.querySelector("img,script,a")).toBeNull();
  });

  it("keeps person and device popup identities and localizes their state", () => {
    for (const domain of ["person", "device_tracker"]) {
      const popup = createPopupContent(extractEntityMarkerData(`${domain}.synthetic`, entity({}, "home"))!);
      expect(popup.textContent).toContain("StateHome");
      expect(popup.querySelector(".entity-popup-id")?.textContent).toBe(`${domain}.synthetic`);
      expect(popup.textContent).not.toContain("Source updated");
    }
  });
});

describe("French user locale (#135)", () => {
  const locale = { language: "fr-FR", time_format: "24", time_zone: "server" } as unknown as import("./ha-locale").CardLocale;

  it("localizes card-owned words and numeric detail without changing authority text", () => {
    const source = entity({ friendly_name: "Feu de forêt", agency: "NSW RFS", status: "Watch and Act", alert_text: "Leave now", battery: 42 });
    const popup = createPopupContent(extractEntityMarkerData(source.entity_id, source)!, undefined, locale, "Australia/Sydney");
    expect(popup.querySelector(".incident-popup-title")?.textContent).toBe("Feu de forêt");
    expect(popup.querySelector(".incident-popup-title")?.getAttribute("lang")).toBe("en");
    expect(popup.querySelector(".incident-alert-badge")?.textContent).toBe("Surveillez la situation et agissez");
    expect(popup.querySelector(".incident-alert-badge")?.getAttribute("aria-label")).toBe("Niveau d’alerte : Surveillez la situation et agissez");
    expect(popup.textContent).toContain("Distance :12,4\u00a0km");
    expect(popup.textContent).toContain("Statut :Watch and Act");
    expect(popup.querySelector(".incident-popup-advice")?.textContent).toBe("Leave now");
    expect(popup.querySelector(".incident-popup-advice")?.getAttribute("lang")).toBe("en");
    expect(popup.querySelector("time")?.textContent).toMatch(/8 déc\. 2026|7 déc\. 2026/);
  });

  it("uses French labels, decimal comma, and narrow no-break unit spacing for trackers", () => {
    const tracker = entity({ gps_accuracy: 12.5, battery: 42 }, "home");
    const data = extractEntityMarkerData("device_tracker.synthetic", tracker)!;
    const popup = createPopupContent(data, undefined, locale);
    expect(popup.textContent).toContain("Batterie42\u00a0%");
    expect(popup.textContent).toContain("Précision GPS12,5\u00a0m");
  });
});

describe("Gate 2 round 2 repairs (#116)", () => {
  const AWS = ["#cc0000", "#ff6600", "#ffcc00", "#3366cc"];

  it("draws unknown severity in a neutral colour, never an AWS colour such as Information blue", async () => {
    const { getSeverityColor, UNKNOWN_ALERT_COLOR } = await import("./types");
    for (const level of ["unknown", "unrecognised", ""]) {
      expect(getSeverityColor(level)).toBe(UNKNOWN_ALERT_COLOR);
      expect(AWS).not.toContain(getSeverityColor(level).toLowerCase());
    }
    expect(getSeverityColor("minor")).toBe("#3366cc");
    expect(getSeverityColor("severe", { alert_colors: { severe: "#123456" } })).toBe("#123456");
  });

  it("gives the unknown badge and header a neutral colour with readable text", () => {
    const popup = createIncidentPopup("geo_location.x", "Synthetic", { alert_level: "unknown" });
    const badge = popup.querySelector(".incident-alert-badge") as HTMLElement;
    const header = popup.querySelector(".incident-popup-header") as HTMLElement;
    for (const value of [badge.style.background, header.style.borderLeft]) {
      expect(value).not.toMatch(/3366cc|rgb\(51, 102, 204\)/i);
      expect(value).toMatch(/616161|rgb\(97, 97, 97\)/i);
    }
    expect(badge.style.color).toMatch(/ffffff|rgb\(255, 255, 255\)/i);
  });

  it("colours a point incident marker by severity, neutral when unknown", async () => {
    const { createMarkerIconElement } = await import("./entity-markers");
    const known = createMarkerIconElement(extractEntityMarkerData("geo_location.synthetic", entity())!, 40);
    expect(known.style.backgroundColor).toMatch(/ff6600|rgb\(255, 102, 0\)/i);
    const unknown = createMarkerIconElement(
      extractEntityMarkerData("geo_location.synthetic", entity({ alert_level: "unrecognised" }))!, 40);
    expect(unknown.style.backgroundColor).toMatch(/616161|rgb\(97, 97, 97\)/i);
    const person = createMarkerIconElement(extractEntityMarkerData("person.synthetic", entity({}, "home"))!, 40);
    expect(person.style.backgroundColor).toMatch(/2196f3|rgb\(33, 150, 243\)/i);
  });

  it("shows the exact source time compactly with an explicit UTC zone and a full machine value", () => {
    const popup = createIncidentPopup("geo_location.x", "Synthetic", { alert_level: "severe", updated: "2026-12-07T14:30:00Z" });
    const time = popup.querySelector("time") as HTMLTimeElement;
    expect(time.textContent).toBe("2026-12-07 14:30\u00a0UTC");
    expect(time.dateTime).toBe("2026-12-07T14:30:00.000Z");
    const withSeconds = createIncidentPopup("geo_location.x", "Synthetic", { alert_level: "severe", updated: "2026-12-07T16:30:15+02:00" });
    expect(withSeconds.querySelector("time")?.textContent).toBe("2026-12-07 14:30:15\u00a0UTC");
    expect(popup.textContent).toContain("Source updated:");
    expect(time.title).toBe("2026-12-07T14:30:00.000Z");
  });
});
