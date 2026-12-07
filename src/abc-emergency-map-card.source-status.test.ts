/**
 * Card render test for the source status line (#121 repair, finding 3).
 *
 * The status must show while Leaflet is still loading, before any map exists.
 * It is computed on the render path from hass and config, not only inside
 * _updateMapData, which returns early when no map exists.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", () => ({
  // Never resolves: the card stays in the "loading" state with no map.
  loadLeaflet: vi.fn(() => new Promise(() => {})),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./zone-renderer", () => ({
  ZoneManager: class {
    updateConfig() {}
    destroy() {}
    getZonePositions() {
      return [];
    }
  },
  getAllZones: () => [],
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

describe("ABCEmergencyMapCard source status while loading (#121 F3)", () => {
  let card: ABCEmergencyMapCard;

  beforeEach(async () => {
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      entities: ["geo_location.fire"],
    } as never);
  });

  afterEach(() => {
    card.remove();
  });

  it("renders the status line with role=status before the map exists", async () => {
    const hass = {
      states: {
        "geo_location.fire": { state: "unknown", attributes: { latitude: -33.7, longitude: 150.3 } },
      },
      connection: {
        subscribeEvents: vi.fn(async () => () => {}),
        sendMessagePromise: vi.fn(async () => ({})),
      },
    };
    card.hass = hass as never;
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const status = card.shadowRoot?.querySelector('[data-testid="source-status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent?.trim()).toBe("No source problems detected");
    expect(status?.getAttribute("role")).toBe("status");
    expect(status?.textContent).not.toMatch(/-?\d+\.\d+/);
  });
  it("shows one incident, not two, when the same entity is listed by several sources (#121)", async () => {
    const hass = {
      states: {
        "geo_location.shared": {
          state: "12",
          attributes: { source: "ABC Emergency (New South Wales)", latitude: -33.7, longitude: 150.3 },
        },
        "sensor.legacy": { state: "1", attributes: { entity_ids: ["geo_location.shared"] } },
      },
      connection: {
        subscribeEvents: vi.fn(async () => () => {}),
        sendMessagePromise: vi.fn(async () => ({})),
      },
    };
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      entities: ["geo_location.shared"],
      geo_location_sources: ["sensor.legacy"],
      native_geo_location_sources: ["ABC Emergency (New South Wales)"],
    } as never);
    card.hass = hass as never;
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const status = card.shadowRoot?.querySelector('[data-testid="source-status"]');
    expect(status?.textContent?.trim()).toBe("No source problems detected");
  });
  it("does not count a person entity as an incident in the status (#121)", async () => {
    const hass = {
      states: {
        "person.alex": { state: "home", attributes: { latitude: -33.7, longitude: 150.3 } },
        "sensor.quiet": { state: "0", attributes: { entity_ids: [] } },
      },
      connection: {
        subscribeEvents: vi.fn(async () => () => {}),
        sendMessagePromise: vi.fn(async () => ({})),
      },
    };
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      entities: ["person.alex"],
      geo_location_sources: ["sensor.quiet"],
    } as never);
    card.hass = hass as never;
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const status = card.shadowRoot?.querySelector('[data-testid="source-status"]');
    expect(status?.textContent?.trim()).not.toMatch(/\d+ incident/);
    expect(status?.textContent?.trim()).toBe("No incidents");
  });
  it("counts a new native incident from current hass.states, not a stale index (#121 F4)", async () => {
    const hass = {
      states: {
        "geo_location.new": {
          state: "3",
          attributes: { source: "ABC Emergency (New South Wales)", latitude: -33.7, longitude: 150.3 },
        },
      },
      connection: {
        subscribeEvents: vi.fn(async () => () => {}),
        sendMessagePromise: vi.fn(async () => ({})),
      },
    };
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      native_geo_location_sources: ["ABC Emergency (New South Wales)"],
    } as never);
    // A stale index that has never seen geo_location.new.
    (card as unknown as { _nativeSourceIndex: unknown })._nativeSourceIndex = {
      apply() {},
      getSourceNames() {
        return [];
      },
      getEntityIds() {
        return [];
      },
    };
    card.hass = hass as never;
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const status = card.shadowRoot?.querySelector('[data-testid="source-status"]');
    expect(status?.textContent?.trim()).toBe("No source problems detected");
  });
});
