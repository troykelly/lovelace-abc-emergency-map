/**
 * Card-level regression test for #155.
 *
 * Drives ABCEmergencyMapCard._initializeMap into the pre-render state: the
 * card switches to "ready", `updateComplete` resolves immediately, and the
 * commit of the render that contains #map only happens on a later macrotask.
 * The old single `updateComplete` lookup finds no #map and the card drops
 * into the error state; the waitForElementById retry must find it instead.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Leaflet is loaded from CDN at runtime; stub the loader so no network is used.
vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

// Map-owning helpers are not under test; replace them with inert stubs.
vi.mock("./entity-markers", () => ({
  getBadgeEntityIds: () => [],
  EntityMarkerManager: class {
    setZoomVisibility() {}
    destroy() {}
    getMarkerPositions() {
      return [];
    }
  },
  getAllEntities: () => [],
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
vi.mock("./bounds-manager", () => ({
  BoundsManager: class {
    addFitControl() {}
    destroy() {}
    updateConfig() {}
    fitToPositions() {}
  },
}));
vi.mock("./history-trails", () => ({
  HistoryTrailManager: class {
    destroy() {}
    updateConfig() {}
    updateTrails() {}
  },
}));
vi.mock("./incident-polygons", () => ({
  IncidentPolygonManager: class {
    destroy() {}
    updateConfig() {}
    updatePolygonsForEntities() {}
    getIncidentPositions() {
      return [];
    }
  },
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  performUpdate: () => void;
  _loadingState: string;
  _map: unknown;
  _errorMessage?: string;
};

/** Flush pending macrotasks (setTimeout 0) a few times. */
async function flushMacrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

describe("ABCEmergencyMapCard map initialization (#155)", () => {
  let card: ABCEmergencyMapCard;
  let mapCalls: Array<{ container: unknown }>;

  beforeEach(async () => {
    mapCalls = [];
    const fakeMap = {
      on: () => {},
      off: () => {},
      remove: () => {},
      invalidateSize: () => {},
      setView: () => {},
    };
    (globalThis as unknown as { L: unknown }).L = {
      map: vi.fn((container: unknown) => {
        mapCalls.push({ container });
        return fakeMap;
      }),
      tileLayer: vi.fn(() => ({
        addTo: () => ({ remove: () => {} }),
        remove: () => {},
      })),
    };
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card" } as never);
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("finds #map when the element is only committed after a macrotask", async () => {
    const internals = card as unknown as Internals;
    const leaflet = await import("./leaflet-loader");

    // Model the race: `updateComplete` resolves immediately (no update seen as
    // pending), while the next render's commit is deferred to a later task.
    Object.defineProperty(card, "updateComplete", {
      configurable: true,
      get: () => Promise.resolve(true),
    });

    // Defer only the first render that follows loadLeaflet (the ready-state
    // render). Each render consumes the flag, so later renders are normal.
    const originalPerformUpdate = internals.performUpdate;
    let deferNextRender = false;
    internals.performUpdate = function (this: unknown) {
      if (deferNextRender) {
        deferNextRender = false;
        setTimeout(() => originalPerformUpdate.call(card), 0);
        return;
      }
      return originalPerformUpdate.call(card);
    };
    vi.mocked(leaflet.loadLeaflet).mockImplementationOnce(async () => {
      deferNextRender = true;
      return {} as never;
    });

    document.body.appendChild(card);
    await flushMacrotasks();

    expect(internals._loadingState).toBe("ready");
    expect(internals._errorMessage).toBeUndefined();
    expect(mapCalls).toHaveLength(1);
    expect((mapCalls[0].container as HTMLElement).id).toBe("map");
    expect(internals._map).not.toBeNull();
  });
});
