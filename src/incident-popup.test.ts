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
    expect(point.textContent).toContain("Source updated:2026-12-07 14:30:00 UTC+00:00");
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

  it("leaves person and device popups unchanged", () => {
    for (const domain of ["person", "device_tracker"]) {
      const popup = createPopupContent(extractEntityMarkerData(`${domain}.synthetic`, entity({}, "home"))!);
      expect(popup.textContent).toContain("Statehome");
      expect(popup.textContent).not.toContain("Source updated");
    }
  });
});
