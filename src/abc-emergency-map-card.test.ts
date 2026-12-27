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
vi.mock("./entity-markers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./entity-markers")>()),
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
import { StateUpdateTracker } from "./state-update-tracker";

type Internals = {
  performUpdate: () => void;
  _loadingState: string;
  _renderMapContent: () => { strings?: string[]; values?: unknown[] };
  _map: unknown;
  _errorMessage?: string;
};

/** Flush pending macrotasks (setTimeout 0) a few times. */
async function flushMacrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

describe("ABCEmergencyMapCard unavailable basemap (#279)", () => {
  it("does not instantiate a remote tile layer for a default card", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card" });
    const layer = vi.fn();
    const internals = card as unknown as { _map: unknown; _updateTileLayer: () => void; _basemapMessage?: string };
    internals._map = { removeLayer: vi.fn() };
    const original = (globalThis as unknown as { L?: unknown }).L;
    (globalThis as unknown as { L: unknown }).L = { tileLayer: layer };
    try {
      internals._updateTileLayer();
      expect(layer).not.toHaveBeenCalled();
      expect(internals._basemapMessage).toBeUndefined();
      expect((internals as unknown as { _basemapNeutral: boolean })._basemapNeutral).toBe(true);
    } finally {
      (globalThis as unknown as { L?: unknown }).L = original;
      card.remove();
    }
  });

  it("removes a failed configured layer and preserves the overlay map", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", tile_provider: "osm" });
    const remove = vi.fn();
    const on = vi.fn();
    const map = { removeLayer: vi.fn() };
    const internals = card as unknown as { _map: unknown; _updateTileLayer: () => void; _basemapMessage?: string };
    internals._map = map;
    const tileLayer = vi.fn(() => ({ on, remove, addTo: vi.fn().mockReturnThis() }));
    const original = (globalThis as unknown as { L?: unknown }).L;
    (globalThis as unknown as { L: unknown }).L = { tileLayer };
    try {
      internals._updateTileLayer();
      expect(on).toHaveBeenCalledWith("tileerror", expect.any(Function));
      on.mock.calls.find(([event]) => event === "tileerror")?.[1]();
      expect(remove).not.toHaveBeenCalled();
      on.mock.calls.find(([event]) => event === "tileerror")?.[1]();
      expect(remove).toHaveBeenCalledOnce();
      expect(internals._map).toBe(map);
      expect(internals._basemapMessage).toContain("card settings");
      expect((internals as unknown as { _basemapNeutral: boolean })._basemapNeutral).toBe(false);
      internals._updateTileLayer();
      expect(tileLayer).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as unknown as { L?: unknown }).L = original;
      card.remove();
    }
  });
});

describe("ABCEmergencyMapCard French map loading announcement (#135)", () => {
  it("localizes the loading status and its accessible label", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    const internals = card as unknown as Internals;
    (card as unknown as { hass: unknown }).hass = { locale: { language: "fr-FR" } };
    internals._loadingState = "loading";
    const template = internals._renderMapContent();
    expect(template.strings?.join(" ")).toContain("loading-container");
    expect(template.values).toContain("Chargement de la carte…");
    expect(template.values).toContain("Chargement de la carte…");
    internals._loadingState = "error";
    const error = internals._renderMapContent();
    expect(error.values).toContain("Échec du chargement de la carte");
    expect(error.values).toContain("Réessayer");
    internals._errorMessage = "Échec du chargement de la carte";
    const displayedError = internals._renderMapContent();
    expect(displayedError.values).not.toContain("NetworkError: raw browser detail");
    internals._loadingState = "ready";
    expect(internals._renderMapContent().values).toContain("Carte d’urgence interactive. Utilisez les flèches pour déplacer la carte, plus et moins pour zoomer.");

    card.remove();
  });

  it("updates the rendered generic error when HA changes locale", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    const internals = card as unknown as Internals & { _errorMessage: string; _lastErrorMessage: string };
    const messages = await import("./card-strings");
    (internals as unknown as { _errorMessage?: string })._errorMessage = messages.cardText(messages.CARD_STRINGS.errors.unknown, { language: "en" } as never);
    (internals as unknown as { _lastErrorMessage: string })._lastErrorMessage = (internals as unknown as { _errorMessage: string })._errorMessage;
    const updatedHass = { locale: { language: "fr" } };
    const oldHass = { locale: { language: "en" } };
    (card as unknown as { hass: unknown }).hass = updatedHass;
    (internals as unknown as { _lastErrorMessage: string })._lastErrorMessage = (internals as unknown as { _errorMessage: string })._errorMessage;
    (internals as unknown as { _loadingState: string })._loadingState = "error";
    (internals as unknown as { updated(changed: Map<PropertyKey, unknown>): void }).updated(new Map([["hass", oldHass]]));
    expect((internals as unknown as { _errorMessage: string })._errorMessage).toBe(messages.cardText(messages.CARD_STRINGS.errors.unknown, updatedHass.locale as never));
    expect(internals._renderMapContent().values).toContain((internals as unknown as { _errorMessage: string })._errorMessage);
    card.remove();
  });

  it("formats the marker-count announcement after a locale change", async () => {
    const cardText = await import("./card-strings");
    const { cardFormat } = cardText;
    expect(cardFormat(cardText.CARD_STRINGS.map.markerCountMany, { language: "fr" } as never, { count: "2" })).toBe("2 repères affichés");
    expect(cardFormat(cardText.CARD_STRINGS.map.markerCountMany, { language: "en" } as never, { count: "2" })).toBe("2 entity markers displayed");
  });
});

describe("ABCEmergencyMapCard retains an open incident on HA column moves (#203)", () => {
  it("keeps subscriptions and redraws pending state on a real DOM move; cleans a true detach", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    const map = { remove: vi.fn() };
    const incidentManager = { destroy: vi.fn() };
    let onStateChanged: ((event: unknown) => void) | undefined;
    const unsubscribe = vi.fn();
    const connection = { subscribeEvents: vi.fn(async (callback: (event: unknown) => void) => {
      onStateChanged = callback;
      return unsubscribe;
    }) };
    const tracker = new StateUpdateTracker(["geo_location.x"], [], false);
    const internals = card as unknown as {
      _map?: typeof map; _incidentManager?: typeof incidentManager;
      _loadingState: string; _stateTracker?: typeof tracker;
      _stateEventConnection?: typeof connection;
      _stateEventSubscription: { stop: () => void; start: (subscribe: (fn: (event: unknown) => void) => Promise<() => void>, fn: (event: unknown) => void) => void };
      _nativeSourceSubscription: { stop: () => void };
      _initializeMap: () => Promise<void>; _updateMapData: () => void;
      _ensureNativeSourceSubscription: () => void;
    };
    internals._initializeMap = vi.fn(async () => {});
    const observedStates: string[] = [];
    const redraw = vi.fn(() => observedStates.push(card.hass.states["geo_location.x"].state));
    internals._updateMapData = redraw;
    internals._ensureNativeSourceSubscription = vi.fn();
    const stopStates = vi.spyOn(internals._stateEventSubscription, "stop");
    const stopSources = vi.spyOn(internals._nativeSourceSubscription, "stop");
    card.setConfig({ type: "custom:abc-emergency-map-card" } as never);
    const first = document.createElement("div");
    const second = document.createElement("div");
    document.body.append(first, second);
    first.append(card);
    await card.updateComplete;
    internals._loadingState = "ready";
    internals._map = map;
    internals._incidentManager = incidentManager;
    internals._stateTracker = tracker;
    internals._stateEventConnection = connection;
    internals._stateEventSubscription.start(
      (fn) => connection.subscribeEvents(fn),
      (event) => tracker.handle(event as never)
    );
    await Promise.resolve();
    expect(connection.subscribeEvents).toHaveBeenCalledTimes(1);
    card.hass = { connection, states: { "geo_location.x": { state: "old", attributes: { latitude: -33, longitude: 151 } } } } as never;
    await card.updateComplete;
    redraw.mockClear();

    const nextHass = { connection, states: { "geo_location.x": { state: "new", attributes: { latitude: -34, longitude: 151 } } } };
    // HA can move the card before it delivers the new hass snapshot. The event
    // must stay pending until updated() sees that snapshot.
    onStateChanged?.({ data: { entity_id: "geo_location.x", new_state: nextHass.states["geo_location.x"] } });
    first.removeChild(card);
    second.append(card);
    await flushMacrotasks();
    expect(card.isConnected).toBe(true);
    expect(internals._map).toBe(map);
    expect(internals._stateTracker).toBe(tracker);
    expect(stopStates).not.toHaveBeenCalled();
    expect(stopSources).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
    const beforeHass = redraw.mock.calls.length;
    card.hass = nextHass as never;
    await card.updateComplete;
    expect(redraw.mock.calls.length).toBeGreaterThan(beforeHass);
    expect(observedStates.at(-1)).toBe("new");
    expect(incidentManager.destroy).not.toHaveBeenCalled();

    second.removeChild(card);
    await flushMacrotasks();
    expect(stopStates).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(stopSources).toHaveBeenCalledTimes(1);
    expect(incidentManager.destroy).toHaveBeenCalledTimes(1);
    expect(map.remove).toHaveBeenCalledTimes(1);
    first.remove();
    second.remove();
  });

  it("redraws the current snapshot when HA sets hass before the same-turn move", async () => {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    const first = document.createElement("div");
    const second = document.createElement("div");
    document.body.append(first, second);
    const connection = { subscribeEvents: vi.fn(async () => vi.fn()) };
    const tracker = new StateUpdateTracker(["geo_location.x"], [], false);
    const map = { remove: vi.fn() };
    const observed: string[] = [];
    const internals = card as unknown as {
      _loadingState: string; _map?: typeof map; _stateTracker?: StateUpdateTracker;
      _stateEventConnection?: typeof connection; _initializeMap: () => Promise<void>;
      _updateMapData: () => void; _ensureNativeSourceSubscription: () => void;
    };
    internals._initializeMap = vi.fn(async () => {});
    internals._ensureNativeSourceSubscription = vi.fn();
    internals._updateMapData = vi.fn(() => observed.push(card.hass.states["geo_location.x"].state));
    card.setConfig({ type: "custom:abc-emergency-map-card" } as never);
    first.append(card);
    await card.updateComplete;
    internals._loadingState = "ready";
    internals._map = map;
    internals._stateEventConnection = connection;
    internals._stateTracker = tracker;
    card.hass = { connection, states: { "geo_location.x": { state: "old", attributes: { latitude: -33, longitude: 151 } } } } as never;
    await card.updateComplete;
    observed.length = 0;

    // No event is pending when HA sets hass first. The reconnect itself must
    // refresh the retained map rather than wait for another state event.
    card.hass = { connection, states: { "geo_location.x": { state: "new", attributes: { latitude: -34, longitude: 151 } } } } as never;
    first.removeChild(card);
    second.append(card);
    await card.updateComplete;
    expect(observed).toContain("new");
    expect(internals._map).toBe(map);
    second.removeChild(card);
    await flushMacrotasks();
    expect(map.remove).toHaveBeenCalledTimes(1);
    first.remove();
    second.remove();
  });
});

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

type VisibilityInternals = {
  _map: unknown;
  _nativeSourceIndex?: { getEntityIds(sources: string[]): string[] };
  _stateEventConnection?: unknown;
  _stateTracker?: unknown;
  _currentDarkMode?: boolean;
  _visibilityGate: unknown;
  _isDarkMode(): boolean;
  _observeVisibility(): void;
  _updateMapData: () => void;
  hass: unknown;
  updated: (changed: Map<string, unknown>) => void;
};

type ObserverEntry = { isIntersecting: boolean };

describe("ABCEmergencyMapCard visibility gate (#93)", () => {
  let card: ABCEmergencyMapCard;
  let observerCallback: ((entries: ObserverEntry[]) => void) | undefined;
  let nativeListener: ((event: unknown) => void) | undefined;
  const originalIntersectionObserver = (globalThis as unknown as { IntersectionObserver?: unknown })
    .IntersectionObserver;

  /** Hass stub whose connection records the native state_changed listener. */
  function makeHass() {
    return {
      states: {},
      connection: {
        subscribeEvents: vi.fn((callback: (event: unknown) => void) => {
          nativeListener = callback;
          return Promise.resolve(() => Promise.resolve());
        }),
      },
    };
  }

  function fakeMap() {
    return { on: () => {}, off: () => {}, remove: () => {}, invalidateSize: () => {}, setView: () => {} };
  }

  beforeEach(async () => {
    observerCallback = undefined;
    nativeListener = undefined;
    class FakeIntersectionObserver {
      constructor(callback: (entries: ObserverEntry[]) => void) {
        observerCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeIntersectionObserver;
    (globalThis as unknown as { L: unknown }).L = {
      map: vi.fn(() => fakeMap()),
      tileLayer: vi.fn(() => ({
        addTo: () => ({ remove: () => {} }),
        remove: () => {},
      })),
    };
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", entities: ["geo_location.a"] } as never);
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
    (globalThis as unknown as { IntersectionObserver?: unknown }).IntersectionObserver =
      originalIntersectionObserver;
  });

  it("hidden skips updated() and the native source listener; shown runs exactly one catch-up", () => {
    const internals = card as unknown as VisibilityInternals;
    const update = vi.spyOn(internals, "_updateMapData").mockImplementation(() => {});
    internals._map = fakeMap();
    internals.hass = makeHass();
    internals._stateEventConnection = (internals.hass as ReturnType<typeof makeHass>).connection;
    internals._stateTracker = { consume: () => true };
    internals._currentDarkMode = internals._isDarkMode();
    internals._observeVisibility();

    observerCallback!([{ isIntersecting: false }]);

    // State change through updated() while hidden: deferred.
    internals.updated(new Map([["hass", undefined]]));
    expect(update).not.toHaveBeenCalled();

    // Native geo_location event while hidden: index applied, no redraw.
    nativeListener!({
      data: {
        entity_id: "geo_location.b",
        new_state: {
          entity_id: "geo_location.b",
          state: "1",
          attributes: { source: "Src", latitude: -33, longitude: 151 },
        },
      },
    });
    expect(update).not.toHaveBeenCalled();
    expect(internals._nativeSourceIndex?.getEntityIds(["Src"])).toEqual(["geo_location.b"]);

    // Shown: exactly one catch-up, then nothing more.
    observerCallback!([{ isIntersecting: true }]);
    expect(update).toHaveBeenCalledTimes(1);
    observerCallback!([{ isIntersecting: true }]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("hidden during map init draws nothing; shown after the map exists runs exactly one catch-up", async () => {
    const internals = card as unknown as VisibilityInternals;
    const update = vi.spyOn(internals, "_updateMapData").mockImplementation(() => {});
    card.hass = makeHass() as never;
    document.body.appendChild(card);
    observerCallback!([{ isIntersecting: false }]);

    await flushMacrotasks();
    expect(internals._map).toBeTruthy();
    expect(update).not.toHaveBeenCalled();

    observerCallback!([{ isIntersecting: true }]);
    expect(update).toHaveBeenCalledTimes(1);
    observerCallback!([{ isIntersecting: true }]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("a refresh requested before the map exists is kept and runs once when the map exists", async () => {
    const internals = card as unknown as VisibilityInternals;
    // Count only redraws that reach a map, not early returns.
    let draws = 0;
    vi.spyOn(internals, "_updateMapData").mockImplementation(() => {
      if (internals._map) draws++;
    });
    card.hass = makeHass() as never;
    internals._observeVisibility();
    observerCallback!([{ isIntersecting: false }]);
    // A state change: the connection is already tracked, so updated() sees a change.
    internals.hass = card.hass;
    internals._stateEventConnection = (card.hass as unknown as ReturnType<typeof makeHass>).connection;
    internals.updated(new Map([["hass", undefined]]));

    // Shown while no map exists: the pending refresh must survive the show.
    observerCallback!([{ isIntersecting: true }]);
    expect(draws).toBe(0);
    expect((internals._visibilityGate as unknown as { pending: boolean }).pending).toBe(true);

    document.body.appendChild(card);
    await flushMacrotasks();
    expect(internals._map).toBeTruthy();
    expect(draws).toBe(1);
    expect((internals._visibilityGate as unknown as { pending: boolean }).pending).toBe(false);
  });
});

describe("ABCEmergencyMapCard setConfig applies on an existing card (#124)", () => {
  type ConfigInternals = {
    _map: unknown;
    _markerManager: unknown;
    _zoomListenerAttached: boolean;
    _boundZoomHandler?: () => void;
  };

  let card: ABCEmergencyMapCard;
  let zoom: number;
  let setZoomVisibility: ReturnType<typeof vi.fn>;
  let mapOn: ReturnType<typeof vi.fn>;
  let mapOff: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    zoom = 13;
    setZoomVisibility = vi.fn();
    mapOn = vi.fn();
    mapOff = vi.fn();
    (globalThis as unknown as { L: unknown }).L = {
      tileLayer: vi.fn(() => ({ addTo: () => ({ remove: () => {} }), remove: () => {} })),
    };
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", marker_min_zoom: 12 } as never);

    // Stand in for an initialized map and marker manager, without a network or DOM map.
    const internals = card as unknown as ConfigInternals;
    internals._map = {
      on: mapOn,
      off: mapOff,
      getZoom: () => zoom,
      remove: () => {},
      invalidateSize: () => {},
      setView: () => {},
    };
    internals._markerManager = { setZoomVisibility, destroy() {}, getMarkerPositions: () => [] };
    internals._zoomListenerAttached = true;
    internals._boundZoomHandler = () => {};
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("raising marker_min_zoom above the current zoom hides markers at once, with no hass update", () => {
    // Zoom 13 is at or above the old threshold 12, so markers are visible.
    expect(zoom).toBeGreaterThanOrEqual(12);
    setZoomVisibility.mockClear();

    card.setConfig({ type: "custom:abc-emergency-map-card", marker_min_zoom: 14 } as never);

    // The zoomend listener was already attached, so the threshold must be re-applied now.
    expect(setZoomVisibility).toHaveBeenLastCalledWith(false);
    expect(mapOn).not.toHaveBeenCalled();
    expect(mapOff).not.toHaveBeenCalled();
  });
});
