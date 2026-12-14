/**
 * Regression test for #122: the "More incidents below" cue must follow a
 * window resize that changes whether the incident list overflows.
 *
 * updated() measures overflow only after a card update. A resize that changes
 * the list overflow does not update the card, so the resize path must measure
 * again. The ResizeObserver callback is captured and fired by the test.
 *
 * jsdom has no layout, so the list overflow and the container size are
 * controlled through Element getters. The container width changes between
 * resizes, so the size-change path of _handleResize runs.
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
  hass: unknown;
};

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

describe("ABCEmergencyMapCard incident list cue on resize (#122)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  let resizeCallback: (() => void) | undefined;
  /** Controlled layout: width of every element, and whether the list overflows. */
  let layout: { width: number; overflowing: boolean; scrollTop: number };

  const originals = {
    clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
    clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
    scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
    scrollTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTop"),
  };

  beforeEach(async () => {
    layout = { width: 800, overflowing: false, scrollTop: 0 };
    resizeCallback = undefined;

    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return layout.width;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains("incident-list") ? 200 : 600;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        if ((this as HTMLElement).classList.contains("incident-list")) {
          return layout.overflowing ? 400 : 150;
        }
        return 600;
      },
    });

    Object.defineProperty(HTMLElement.prototype, "scrollTop", {
      configurable: true,
      get() {
        return layout.scrollTop;
      },
      set() {},
    });

    class FakeResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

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
    vi.unstubAllGlobals();
    delete (globalThis as unknown as { L?: unknown }).L;
    for (const [name, desc] of Object.entries(originals)) {
      if (desc) Object.defineProperty(HTMLElement.prototype, name, desc);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    }
  });

  /** Fires one ResizeObserver notification and waits out the 100 ms debounce. */
  async function resizeAndSettle(): Promise<void> {
    resizeCallback?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    await card.updateComplete;
  }

  function cue(): Element | null {
    return card.shadowRoot?.querySelector(".incident-list-more") ?? null;
  }

  it("shows the cue when a resize makes the list overflow", async () => {
    layout.overflowing = false;
    await resizeAndSettle();
    expect(cue()).toBeNull();

    layout.overflowing = true;
    layout.width = 500;
    await resizeAndSettle();
    expect(cue()).not.toBeNull();
  });

  it("removes the cue when a resize makes the list fit", async () => {
    layout.overflowing = true;
    layout.width = 700;
    await resizeAndSettle();
    expect(cue()).not.toBeNull();

    layout.overflowing = false;
    layout.width = 500;
    await resizeAndSettle();
    expect(cue()).toBeNull();
  });

  it("clears the cue at the bottom of the scroll and restores it above (#297)", async () => {
    layout.overflowing = true; // scrollHeight 400, clientHeight 200: max 200
    layout.width = 650;
    await resizeAndSettle();
    expect(cue()).not.toBeNull();

    const list = card.shadowRoot!.querySelector("ul.incident-list")!;
    layout.scrollTop = 200;
    list.dispatchEvent(new Event("scroll"));
    await card.updateComplete;
    expect(cue()).toBeNull();

    layout.scrollTop = 100;
    list.dispatchEvent(new Event("scroll"));
    await card.updateComplete;
    expect(cue()).not.toBeNull();
  });

  it("never lets the list max-height drop below the tallest row (#297)", async () => {
    const list = card.shadowRoot!.querySelector<HTMLElement>("ul.incident-list")!;
    const li = list.querySelector("li")!;
    Object.defineProperty(li, "offsetHeight", { configurable: true, get: () => 300 });
    layout.overflowing = true;
    layout.width = 640;
    await resizeAndSettle();
    expect(list.style.maxHeight).toBe("308px");
  });
});
