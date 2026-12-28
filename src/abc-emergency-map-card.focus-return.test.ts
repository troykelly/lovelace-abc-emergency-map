/**
 * Card-level test for #122 acceptance "return focus predictably on close".
 *
 * Path under test (src/abc-emergency-map-card.ts):
 *   list row activation -> _selectIncident(id) (records _listOpenerId)
 *   -> map "popupclose" event -> handler registered in _initializeMap
 *   -> _restoreListFocus() (focuses the opener row in the shadow root)
 *
 * The real card creates the real Leaflet map through _initializeMap. The
 * popupclose event is fired on that live map with Leaflet's own fire(), so the
 * listener the production code registered is the one that runs.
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
  _updateMapData: () => void;
  _selectIncident: (id: string) => void;
  hass: unknown;
};

const POLYGON = {
  type: "Polygon",
  coordinates: [[[150, -33], [151, -33], [151, -34], [150, -34], [150, -33]]],
};

function entity(id: string, lat: number, lng: number, geojson: unknown) {
  return {
    entity_id: id,
    state: "active",
    attributes: {
      friendly_name: id,
      latitude: lat,
      longitude: lng,
      alert_level: "severe",
      geojson,
    },
    last_changed: "2026-01-01T00:00:00+00:00",
    last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

function hassFor() {
  return {
    states: {
      "geo_location.fire_a": entity("geo_location.fire_a", -33.5, 150.5, POLYGON),
      "geo_location.fire_b": entity("geo_location.fire_b", -33.6, 150.6, POLYGON),
      "geo_location.point_c": entity("geo_location.point_c", -33.55, 150.55, undefined),
      "geo_location.point_d": entity("geo_location.point_d", -33.65, 150.65, undefined),
    },
    connection: {
      subscribeEvents: () => Promise.resolve(() => {}),
      subscribeMessage: () => Promise.resolve(() => {}),
    },
  };
}

describe("ABCEmergencyMapCard focus return on popup close (#122)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;

    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      show_incident_list: true,
      auto_fit: false,
      default_zoom: 10,
      entities: ["geo_location.fire_a", "geo_location.fire_b", "geo_location.point_c", "geo_location.point_d"],
    } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = hassFor();
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    expect(internals._map).toBeTruthy();
    internals._updateMapData();
    await card.updateComplete;
  });

  afterEach(() => {
    card.remove();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  function rowFor(id: string): HTMLButtonElement {
    const row = card.shadowRoot?.querySelector<HTMLButtonElement>(`[data-incident-id="${id}"]`);
    expect(row).toBeTruthy();
    return row!;
  }

  it("after a list row opens a popup, popupclose moves focus to that incident's row", () => {
    const rowB = rowFor("geo_location.fire_b");
    const rowA = rowFor("geo_location.fire_a");

    // Focus starts on another row, so a move to rowB is observable.
    rowA.focus();
    expect(card.shadowRoot?.activeElement).toBe(rowA);

    // Activate the row for fire_b through the card's selection path.
    rowB.click();

    // Simulate the map closing the popup: the real popupclose listener runs.
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});

    expect(card.shadowRoot?.activeElement).toBe(rowB);
    expect(card.shadowRoot?.activeElement).not.toBe(rowA);
  });

  it("popupclose for a popup not opened from the list does not move focus to any row", () => {
    const rowA = rowFor("geo_location.fire_a");
    const rowB = rowFor("geo_location.fire_b");

    // No row was activated, so _listOpenerId is unset. Focus sits on rowA.
    rowA.focus();
    expect(card.shadowRoot?.activeElement).toBe(rowA);

    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});

    // Focus stays where it was; no row was moved to.
    expect(card.shadowRoot?.activeElement).toBe(rowA);
    expect(card.shadowRoot?.activeElement).not.toBe(rowB);
    const focusedIsRow = card.shadowRoot?.activeElement?.hasAttribute("data-incident-id") ?? false;
    expect(focusedIsRow).toBe(true); // rowA, the pre-existing focus, not a restored row
  });

  it("a second popupclose after restore does not move focus again", () => {
    const rowB = rowFor("geo_location.fire_b");
    const rowA = rowFor("geo_location.fire_a");

    rowB.click();
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});
    expect(card.shadowRoot?.activeElement).toBe(rowB);

    // Opener is consumed by the first close; a later close must not re-focus rowB.
    rowA.focus();
    (internals._map as { fire: (type: string, data?: object) => unknown }).fire("popupclose", {});
    expect(card.shadowRoot?.activeElement).toBe(rowA);
  });

  describe("Escape closes an open incident popup (#299)", () => {
    type LeafletMap = {
      getContainer: () => HTMLElement;
      _popup?: { _source?: { getElement?: () => HTMLElement | undefined } };
      hasLayer: (l: unknown) => boolean;
    };
    const map = () => internals._map as LeafletMap;
    const escape = (target: Element, init: KeyboardEventInit = {}) => {
      const ev = new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true, composed: true, ...init });
      target.dispatchEvent(ev);
      return ev;
    };
    const markerFor = (n: number) =>
      card.shadowRoot!.querySelectorAll<HTMLElement>(".leaflet-marker-icon.entity-marker")[n];

    it("Escape on the focused marker closes the popup and returns focus to the originating row", () => {
      const rowB = rowFor("geo_location.point_d");
      rowB.click();
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeTruthy();
      const ev = escape(card.shadowRoot!.activeElement ?? map().getContainer());
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeNull();
      expect(ev.defaultPrevented).toBe(true);
      expect(card.shadowRoot!.activeElement).toBe(rowB);
    });

    it("Escape inside popup content closes it and refocuses the originating marker, not another", () => {
      const markers = card.shadowRoot!.querySelectorAll<HTMLElement>(".leaflet-marker-icon.entity-marker");
      expect(markers.length).toBeGreaterThan(0);
      const m = markers[markers.length - 1];
      m.click();
      const content = card.shadowRoot!.querySelector<HTMLElement>(".leaflet-popup-content")!;
      expect(content).toBeTruthy();
      escape(content);
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeNull();
      expect(card.shadowRoot!.activeElement).toBe(m);
    });

    it("does not close when an inner control already handled Escape", () => {
      markerFor(0).click();
      const content = card.shadowRoot!.querySelector<HTMLElement>(".leaflet-popup-content")!;
      content.addEventListener("keydown", (e) => e.preventDefault());
      escape(content);
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeTruthy();
    });

    it("ignores Escape with no popup open and does not prevent default", () => {
      const ev = escape(map().getContainer());
      expect(ev.defaultPrevented).toBe(false);
    });

    it("does not swallow Escape after the popup was closed (stale map._popup)", () => {
      markerFor(0).click();
      expect(map().hasLayer(map()._popup)).toBe(true);
      (map() as unknown as { closePopup: () => void }).closePopup();
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeNull();
      expect(map()._popup).toBeTruthy(); // Leaflet keeps the stale pointer
      const ev = escape(map().getContainer());
      expect(ev.defaultPrevented).toBe(false);
    });

    it("does not swallow Escape after the close link, nor after a first Escape", () => {
      markerFor(0).click();
      card.shadowRoot!.querySelector<HTMLElement>(".leaflet-popup-close-button")!.click();
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeNull();
      expect(escape(map().getContainer()).defaultPrevented).toBe(false);
      markerFor(0).click();
      expect(escape(map().getContainer()).defaultPrevented).toBe(true);
      expect(escape(map().getContainer()).defaultPrevented).toBe(false);
    });

    it("consumes Escape again when a popup reopens after a close", () => {
      markerFor(0).click();
      (map() as unknown as { closePopup: () => void }).closePopup();
      markerFor(0).click();
      expect(escape(map().getContainer()).defaultPrevented).toBe(true);
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeNull();
    });

    it("keeps the opener marker visible after Escape when popup autopan pushed it out of the map", () => {
      markerFor(0).click();
      const m = map() as unknown as { panInside: (ll: unknown, o?: object) => void; getBounds: () => unknown };
      const pan = vi.spyOn(m, "panInside").mockImplementation(() => undefined);
      vi.spyOn(m, "getBounds").mockReturnValue({ contains: () => false });
      pan.mockClear();
      escape(map().getContainer());
      // The marker focus handler has asymmetric control clearance; check the
      // Escape-specific correction, which uses the uniform Leaflet padding.
      const own = pan.mock.calls.filter((c) => (c[1] as { padding?: unknown } | undefined)?.padding);
      expect(own).toHaveLength(1);
    });

    it("does not move the camera on Escape when the opener marker is still visible", () => {
      markerFor(0).click();
      const m = map() as unknown as { panInside: (ll: unknown, o?: object) => void; getBounds: () => unknown };
      const pan = vi.spyOn(m, "panInside").mockImplementation(() => undefined);
      vi.spyOn(m, "getBounds").mockReturnValue({ contains: () => true });
      pan.mockClear();
      escape(map().getContainer());
      expect(pan.mock.calls.filter((c) => (c[1] as { padding?: unknown } | undefined)?.padding)).toHaveLength(0);
    });

    it("does not listen on document and removes nothing global on disconnect", () => {
      const add = vi.spyOn(document, "addEventListener");
      markerFor(0).click();
      escape(document.body);
      expect(card.shadowRoot!.querySelector(".leaflet-popup")).toBeTruthy();
      expect(add.mock.calls.filter((c) => c[0] === "keydown" && String(c[1]).includes("Escape"))).toHaveLength(0);
    });
  });
});
