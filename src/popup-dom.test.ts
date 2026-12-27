/**
 * DOM-structure tests for popup and marker content (#127).
 *
 * Assertions inspect real DOM nodes (textContent, element properties, href,
 * style) instead of matching HTML strings. Untrusted labels are benign
 * punctuation or quoted names; invalid links/images and non-numeric telemetry
 * must be omitted while the textual details remain.
 */
import { describe, it, expect } from "vitest";
import { createPopupContent, createMarkerIconElement } from "./entity-markers";
import type { EntityMarkerData } from "./types";

function marker(overrides: Partial<EntityMarkerData> = {}): EntityMarkerData {
  return {
    entityId: "geo_location.fire_1",
    domain: "geo_location",
    name: `Fire "Alpha" & Co.`,
    latitude: -33.5,
    longitude: 151.5,
    state: "active",
    lastUpdated: "2026-01-01T00:00:00Z",
    ...overrides,
  } as EntityMarkerData;
}

describe("entity popup DOM (#127)", () => {
  it("renders quoted punctuation as text, not markup", () => {
    const el = createPopupContent(marker({ name: `<b>"Quoted" & 'name'</b>` }));
    const title = el.querySelector("h3.entity-popup-title") as HTMLElement;
    expect(title.textContent).toBe(`<b>"Quoted" & 'name'</b>`);
    expect(title.querySelector("b")).toBeNull();
  });

  it("keeps French tracker state and telemetry aligned and localizes HA states", () => {
    const el = createPopupContent(marker({ domain: "device_tracker", state: "not_home", battery: 87, gpsAccuracy: 12.5 }), undefined, { language: "fr-FR" } as never);
    const terms = [...el.querySelectorAll(".entity-popup-details > dt")];
    const details = [...el.querySelectorAll(".entity-popup-details > dd")];
    expect(terms.map((dt, i) => [dt.textContent, details[i]?.textContent])).toEqual([
      ["État", "Absent"], ["Batterie", "87\u00a0%"], ["Précision GPS", "12,5\u00a0m"],
    ]);
  });

  it("shows finite battery and GPS accuracy values", () => {
    const el = createPopupContent(marker({ battery: 87, gpsAccuracy: 12.5 }));
    const dds = [...el.querySelectorAll("dd")].map((d) => d.textContent);
    expect(dds).toContain("87%");
    expect(dds).toContain("12.5m");
  });

  it("omits non-numeric telemetry while keeping the textual details", () => {
    const el = createPopupContent(
      marker({
        battery: "NaN" as unknown as number,
        gpsAccuracy: Number.NaN,
      })
    );
    const labels = [...el.querySelectorAll("dt")].map((d) => d.textContent);
    expect(labels).not.toContain("Battery");
    expect(labels).not.toContain("GPS Accuracy");
    expect(el.querySelector(".entity-popup-title")?.textContent).toContain("Alpha");
    expect(el.querySelector(".entity-popup-id")?.textContent).toBe("geo_location.fire_1");
  });
});

describe("entity popup id wrapping (#210)", () => {
  it("lets a long entity id wrap inside the popup width", () => {
    const longId = "geo_location.abc_emergency_new_south_wales_incident_with_a_very_long_identifier_0123456789";
    const el = createPopupContent(marker({ entityId: longId }));
    const id = el.querySelector(".entity-popup-id") as HTMLElement;
    expect(id.textContent).toBe(longId);
    expect(id.style.overflowWrap).toBe("anywhere");
    expect(id.style.wordBreak).toBe("break-word");
  });
});

describe("entity marker icon DOM (#127)", () => {
  it("applies a valid picture as a DOM background-image property", () => {
    const el = createMarkerIconElement(marker({ picture: "/local/person.png" }), 40);
    expect(el.style.backgroundImage).toContain("/local/person.png");
    expect(el.querySelector("ha-icon")).toBeNull();
  });

  it("omits a picture with a quote that could break out of the CSS value", () => {
    const el = createMarkerIconElement(
      marker({ picture: `/local/x.png") ; background:red` }),
      40
    );
    expect(el.style.backgroundImage).toBe("");
    // Falls back to the domain icon.
    expect(el.querySelector("ha-icon")).not.toBeNull();
  });

  it("omits a javascript: picture and falls back to the icon", () => {
    const el = createMarkerIconElement(marker({ picture: "javascript:alert(1)" }), 40);
    expect(el.style.backgroundImage).toBe("");
    expect(el.querySelector("ha-icon")).not.toBeNull();
  });
});

import { createZonePopup } from "./zone-renderer";

describe("zone popup DOM (#127)", () => {
  it("renders a zone name with markup-like punctuation as text", () => {
    const el = createZonePopup({
      entityId: "zone.home",
      name: `<img src=x onerror=alert(1)> "Home" & Co`,
      radius: 150,
      passive: true,
    } as never);
    const name = el.querySelector("strong") as HTMLElement;
    expect(name.textContent).toBe(`<img src=x onerror=alert(1)> "Home" & Co`);
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain("Radius: 150m");
    expect(el.querySelector("em")?.textContent).toBe("Passive zone");
  });

  it("localizes radius and passive-zone labels", () => {
    const el = createZonePopup({ entityId: "zone.home", name: "Maison", radius: 1500, passive: true } as never,
      { language: "fr-FR" } as never);
    expect(el.textContent).toContain("Rayon\u00a0: 1\u202f500\u00a0m");
    expect(el.querySelector("em")?.textContent).toBe("Zone passive");
  });
});
