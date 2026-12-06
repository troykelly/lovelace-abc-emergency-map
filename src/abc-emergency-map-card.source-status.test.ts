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
vi.mock("./entity-markers", () => ({
  EntityMarkerManager: class {
    setZoomVisibility() {}
    destroy() {}
    getMarkerPositions() {
      return [];
    }
  },
  NativeGeoLocationSourceIndex: class {
    apply() {}
    getSourceNames() {
      return [];
    }
    getEntityIds() {
      return [];
    }
  },
  getAllEntities: () => [{ entityId: "geo_location.fire" }],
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
    expect(status?.textContent?.trim()).toBe("1 incident");
    expect(status?.getAttribute("role")).toBe("status");
    expect(status?.textContent).not.toMatch(/-?\d+\.\d+/);
  });
});
