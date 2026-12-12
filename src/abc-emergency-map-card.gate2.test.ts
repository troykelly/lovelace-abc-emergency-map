import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(() => new Promise(() => {})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

const makeCard = async (): Promise<ABCEmergencyMapCard> => {
  await import("./abc-emergency-map-card");
  const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
  card.setConfig({ type: "custom:abc-emergency-map-card", show_incident_list: true,
    entities: ["geo_location.heat"] } as never);
  return card;
};

const hass = (state: string) => ({
  states: { "geo_location.heat": { entity_id: "geo_location.heat", state,
    attributes: { latitude: -33.5, longitude: 150.5, friendly_name: "Heat" },
    last_updated: "2026-12-08T10:00:00Z" } },
  connection: { subscribeEvents: vi.fn(async () => () => {}) },
});

describe("issue #94 Gate 2 regressions", () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it("does not display an empty incident list while Leaflet loads", async () => {
    const card = await makeCard();
    card.hass = hass("unknown") as never;
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".loading-container")).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".incident-list-empty")).toBeNull();
  });

  it("hides unavailable incident rows and counts until the source recovers", async () => {
    const card = await makeCard();
    const internal = card as unknown as {
      _map: object; _markerManager: object; _updateMapData: () => void;
    };
    internal._map = {};
    internal._markerManager = { updateMarkers: vi.fn(), getMarkerPositions: () => [], markerCount: 0, destroy: vi.fn() };
    card.hass = hass("unavailable") as never;
    document.body.append(card);
    internal._updateMapData();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('[data-testid="source-status"]')?.getAttribute("data-state")).toBe("unavailable");
    expect(card.shadowRoot?.querySelector(".incident-badge")).toBeNull();
    expect(card.shadowRoot?.querySelector(".incident-row")).toBeNull();
    internal._markerManager = undefined as never;
    internal._map = undefined as never;
  });

  it("explains withheld data after a previously healthy source fails", async () => {
    const card = await makeCard();
    const internal = card as unknown as {
      _map?: object; _markerManager?: object; _loadingState: string; _updateMapData: () => void;
    };
    internal._map = {};
    internal._markerManager = { updateMarkers: vi.fn(), getMarkerPositions: () => [], markerCount: 0, destroy: vi.fn() };
    internal._loadingState = "ready";
    card.hass = hass("unknown") as never;
    document.body.append(card);
    internal._updateMapData();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".incident-row")).not.toBeNull();
    card.hass = hass("unavailable") as never;
    internal._updateMapData();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".incident-row")).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-testid="source-status"]')?.textContent)
      .toContain("Incident coverage may be incomplete.");
    internal._markerManager = undefined;
    internal._map = undefined;
  });

  it("updates the visible exclusion explanation outside the constrained map", async () => {
    const card = await makeCard();
    card.setConfig({ type: "custom:abc-emergency-map-card", fit_excluded_event_types: ["Heat"] });
    card.hass = hass("unknown") as never;
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector(".fit-control-explanation")?.textContent).toContain("Heat");
    card.setConfig({ type: "custom:abc-emergency-map-card", fit_excluded_event_types: ["Flood"] });
    await card.updateComplete;
    const explanation = card.shadowRoot?.querySelector(".fit-control-explanation");
    expect(explanation?.textContent).toContain("Flood");
    expect(explanation?.textContent).not.toContain("Heat");
    expect(explanation?.closest(".map-wrapper")).toBeNull();
  });

  it("suppresses Fit all only for a narrow-map handoff popup and restores it on actual close (#139)", async () => {
    const card = await makeCard();
    const handlers: Record<string, (e?: unknown) => void> = {};
    const container = document.createElement("div");
    let width = 320;
    const internal = card as unknown as {
      _map: object; _restoreListFocus: () => void; _bindPopupLifecycle: () => void;
    };
    internal._map = {
      on: (event: string, callback: () => void) => { handlers[event] = callback; },
      getContainer: () => container,
      getSize: () => ({ x: width }),
    };
    internal._restoreListFocus = vi.fn();
    internal._bindPopupLifecycle();
    const popup = (withHandoff: boolean) => {
      const el = document.createElement("div");
      if (withHandoff) el.innerHTML = '<div class="map-handoff"></div>';
      return { popup: { getElement: () => el } };
    };
    // Warning popup without a handoff: never suppressed.
    handlers.popupopen(popup(false));
    expect(container.classList.contains("fit-control-suppressed")).toBe(false);
    handlers.popupclose();
    // Eligible popup at 320: suppressed until close.
    handlers.popupopen(popup(true));
    expect(container.classList.contains("fit-control-suppressed")).toBe(true);
    handlers.popupclose();
    expect(container.classList.contains("fit-control-suppressed")).toBe(false);
    // Wide map: not suppressed by this rule.
    width = 900;
    handlers.popupopen(popup(true));
    expect(container.classList.contains("fit-control-suppressed")).toBe(false);
    handlers.popupclose();
    (internal as unknown as { _map?: object })._map = undefined;
  });

  it("toggles the announcement's visual suppression with Leaflet popup lifecycle", async () => {
    const card = await makeCard();
    const handlers: Record<string, () => void> = {};
    const internal = card as unknown as {
      _map: { on: (event: string, callback: () => void) => void };
      _popupOpen: boolean;
      _basemapMessage?: string;
      _loadingState: string;
      _restoreListFocus: () => void;
      _bindPopupLifecycle: () => void;
    };
    internal._map = { on: (event, callback) => { handlers[event] = callback; } };
    internal._restoreListFocus = vi.fn();
    internal._basemapMessage = "Tiles unavailable";
    internal._loadingState = "ready";
    internal._bindPopupLifecycle();
    handlers.popupopen();
    expect(internal._popupOpen).toBe(true);
    handlers.popupclose();
    expect(internal._popupOpen).toBe(false);
    expect(internal._restoreListFocus).toHaveBeenCalledOnce();
    (internal as unknown as { _map?: object })._map = undefined;
  });

  it("centres an offscreen incident before opening its list popup", async () => {
    const card = await makeCard();
    const events: string[] = [];
    const internal = card as unknown as {
      _map: { getBounds: () => { contains: () => boolean }; panTo: (point: [number, number], options: object) => void };
      _markerManager: { openMarkerPopup: (id: string) => boolean };
      _selectIncident: (id: string) => void;
    };
    internal._map = { getBounds: () => ({ contains: () => false }), panTo: (point, options) => {
      expect(point).toEqual([-33.5, 150.5]);
      expect(options).toEqual({ animate: false });
      events.push("pan");
    } };
    internal._markerManager = { openMarkerPopup: () => { events.push("open"); return true; } };
    card.hass = hass("unknown") as never;
    internal._selectIncident("geo_location.heat");
    expect(events).toEqual(["pan", "open"]);
    events.length = 0;
    internal._map.getBounds = () => ({ contains: () => true });
    internal._selectIncident("geo_location.heat");
    expect(events).toEqual(["open"]);
    // The synthetic map is not a Leaflet instance and must not enter cleanup.
    (internal as unknown as { _map?: object; _markerManager?: object })._map = undefined;
    (internal as unknown as { _map?: object; _markerManager?: object })._markerManager = undefined;
  });
});
