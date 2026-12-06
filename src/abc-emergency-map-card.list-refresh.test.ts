/**
 * Card-level regression test for #122: a list refresh must not steal focus
 * or pan the map.
 *
 * Drives the real ABCEmergencyMapCard._initializeMap (which creates the real
 * BoundsManager, marker, zone, history and incident managers) and the real
 * _updateMapData refresh path. Only the Leaflet map factory (window.L.map),
 * the Leaflet loader and the zone/history modules are stubbed. The map
 * instance returned by L.map holds spies on every pan and view method, so a
 * pan made by the card is observed on the object the card really holds.
 *
 * Covers:
 * - a refresh with the same incident ids keeps the focused list row focused
 *   and calls no pan or view method;
 * - a refresh that adds a new incident keeps focus and calls no pan or view
 *   method either.
 *
 * auto_fit is false so that the only camera move is the one initial fit.
 * Auto-fit on an extent change is a separate, pre-existing feature (#99).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", async () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./zone-renderer", () => ({
  ZoneManager: class {
    updateConfig() {}
    updateZones() {}
    destroy() {}
    getZonePositions() {
      return [];
    }
  },
  getAllZones: () => [],
}));
vi.mock("./history-trails", () => ({
  HistoryTrailManager: class {
    destroy() {}
    updateConfig() {}
    updateTrails() {}
  },
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  _map: unknown;
  _initializeMap: () => Promise<void>;
  _updateMapData: () => void;
  hass: unknown;
  _config: unknown;
};

/** Map methods that move the camera. Each is spied on the live map instance. */
const PAN_METHODS = ["setView", "panTo", "flyTo", "fitBounds", "panBy", "flyToBounds", "setZoom"] as const;

/** Flush pending timers so the debounced initial fit runs before spies start. */
async function flushTimers(ms = 400): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

type StateInput = { lat: number; lng: number; alert_level: string; name: string };

function hassFor(incidents: Record<string, StateInput>): unknown {
  const states: Record<string, unknown> = {};
  for (const [id, s] of Object.entries(incidents)) {
    states[id] = {
      entity_id: id,
      state: "active",
      attributes: {
        friendly_name: s.name,
        latitude: s.lat,
        longitude: s.lng,
        alert_level: s.alert_level,
      },
      last_changed: "2026-01-01T00:00:00+00:00",
      last_updated: "2026-01-01T00:00:00+00:00",
      context: { id: "t", parent_id: null, user_id: null },
    };
  }
  return {
    states,
    connection: {
      subscribeEvents: () => Promise.resolve(() => {}),
      subscribeMessage: () => Promise.resolve(() => {}),
    },
  };
}

describe("ABCEmergencyMapCard incident list refresh (#122)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  let liveMap: Record<string, unknown> & { [K in (typeof PAN_METHODS)[number]]: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    // Real Leaflet, so the card's real marker, bounds and polygon managers run.
    // The map is spied on after the card creates it (see below).
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;

    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: true,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.a", "geo_location.b"],
    } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = hassFor({
      "geo_location.a": { lat: -33.5, lng: 150.5, alert_level: "extreme", name: "Fire A" },
      "geo_location.b": { lat: -33.6, lng: 150.6, alert_level: "minor", name: "Flood B" },
    });
    // The card creates its own map on first render; wait for that real init.
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    liveMap = internals._map as typeof liveMap;
    expect(liveMap).toBeTruthy();

    // Spy on the live map instance the card holds. Spies call through.
    for (const name of PAN_METHODS) {
      vi.spyOn(liveMap as unknown as Record<string, (...a: unknown[]) => unknown>, name);
    }

    // First draw: builds the rows and runs the one initial camera fit.
    internals._updateMapData();
    await card.updateComplete;
    await flushTimers();
    for (const name of PAN_METHODS) {
      (liveMap[name] as unknown as { mockClear: () => void }).mockClear();
    }
  });

  afterEach(() => {
    card.remove();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  function focusRow(id: string): HTMLButtonElement {
    const row = card.shadowRoot?.querySelector<HTMLButtonElement>(`[data-incident-id="${id}"]`);
    expect(row).toBeTruthy();
    row!.focus();
    return row!;
  }

  function expectNoPanOrFocusMove(focused: HTMLElement, documentActiveBefore: Element | null): void {
    for (const name of PAN_METHODS) {
      expect(liveMap[name], `${name} must not be called on refresh`).not.toHaveBeenCalled();
    }
    expect(card.shadowRoot?.activeElement).toBe(focused);
    expect(document.activeElement).toBe(documentActiveBefore);
  }

  it("keeps the focused row and does not pan the map when the refresh has the same ids", async () => {
    const focused = focusRow("geo_location.b");
    const documentActiveBefore = document.activeElement;
    expect(card.shadowRoot?.activeElement).toBe(focused);

    // Same ids, changed headline. Goes through the real card refresh path.
    internals.hass = hassFor({
      "geo_location.a": { lat: -33.5, lng: 150.5, alert_level: "extreme", name: "Fire A updated" },
      "geo_location.b": { lat: -33.6, lng: 150.6, alert_level: "minor", name: "Flood B updated" },
    });
    internals._updateMapData();
    await card.updateComplete;
    await flushTimers();

    expect(card.shadowRoot?.querySelector('[data-incident-id="geo_location.b"]')?.textContent).toContain("Flood B updated");
    expectNoPanOrFocusMove(focused, documentActiveBefore);
  });

  it("keeps the focused row and does not pan the map when the refresh adds an incident", async () => {
    const focused = focusRow("geo_location.b");
    const documentActiveBefore = document.activeElement;

    internals.hass = hassFor({
      "geo_location.a": { lat: -33.5, lng: 150.5, alert_level: "extreme", name: "Fire A" },
      "geo_location.b": { lat: -33.6, lng: 150.6, alert_level: "minor", name: "Flood B" },
      "geo_location.c": { lat: -34.2, lng: 151.4, alert_level: "severe", name: "Storm C" },
    });
    (internals as unknown as { _config: { entities: string[] } })._config.entities = [
      "geo_location.a",
      "geo_location.b",
      "geo_location.c",
    ];
    internals._updateMapData();
    await card.updateComplete;
    await flushTimers();

    expect(card.shadowRoot?.querySelectorAll("[data-incident-id]").length).toBe(3);
    expect(card.shadowRoot?.querySelector('[data-incident-id="geo_location.c"]')).toBeTruthy();
    expectNoPanOrFocusMove(focused, documentActiveBefore);
  });
});
