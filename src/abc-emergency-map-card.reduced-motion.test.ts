/**
 * #348: every map movement follows prefers-reduced-motion, also when the
 * setting changes after the map is built.
 *
 * The card builds its own real Leaflet map. matchMedia is a stub whose answer
 * the test changes, as an operating system setting change does.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", async () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";
import { IncidentPolygonManager } from "./incident-polygons";
import { followReducedMotion } from "./reduced-motion";
import { styles } from "./styles";

let reduced = false;
let motionQuery: MediaQueryList;

function stubMotion(): void {
  const original = window.matchMedia.bind(window);
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  motionQuery = {
    get matches() { return reduced; },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) { if (type === "change" && listener) listeners.add(listener as (event: MediaQueryListEvent) => void); },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) { if (type === "change" && listener) listeners.delete(listener as (event: MediaQueryListEvent) => void); },
    addListener(listener) { listeners.add(listener as (event: MediaQueryListEvent) => void); },
    removeListener(listener) { listeners.delete(listener as (event: MediaQueryListEvent) => void); },
    dispatchEvent(event) { for (const listener of listeners) listener(event as MediaQueryListEvent); this.onchange?.call(this, event as MediaQueryListEvent); return true; },
  } as MediaQueryList;
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
    query.includes("reduced-motion") ? motionQuery : original(query));
}

type LiveMap = import("leaflet").Map & {
  _fadeAnimated: boolean;
  _tryAnimatedZoom: (center: unknown, zoom: number, options?: object) => boolean;
};

describe("card map movement and reduced motion (#348)", () => {
  let card: ABCEmergencyMapCard;
  let map: LiveMap;

  beforeEach(async () => {
    reduced = false;
    stubMotion();
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", entities: ["geo_location.a"] } as never);
    document.body.appendChild(card);
    const internals = card as unknown as { _map?: LiveMap };
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    map = internals._map!;
    await card.updateComplete;
    // happy-dom has no layout, and Leaflet does not animate a map with no size.
    Object.defineProperty(map.getContainer(), "clientWidth", { configurable: true, value: 400 });
    Object.defineProperty(map.getContainer(), "clientHeight", { configurable: true, value: 300 });
    map.invalidateSize({ animate: false });
  });

  afterEach(() => {
    card.remove();
    vi.restoreAllMocks();
  });

  it("keeps the Leaflet defaults with normal motion", () => {
    const rawPan = vi.spyOn(map as unknown as { _rawPanBy: (o: unknown) => void }, "_rawPanBy");
    expect(map.options.inertia).toBe(true);
    expect(map.options.zoomAnimation).toBe(true);
    expect(map.options.fadeAnimation).toBe(true);
    map.panBy([10, 0]);
    // Animated: nothing has moved yet when the call returns.
    expect(rawPan).not.toHaveBeenCalled();
    (map as unknown as { _stop: () => void })._stop();
  });

  it("switches drag inertia and pinch zoom animation off and on as the setting changes", () => {
    reduced = true;
    expect(map.options.inertia).toBe(false);
    expect(map.options.zoomAnimation).toBe(false);
    reduced = false;
    expect(map.options.inertia).toBe(true);
    expect(map.options.zoomAnimation).toBe(true);
  });

  it("stops a pan already in progress when reduced motion turns on", async () => {
    map.panBy([160, 0], { animate: true, duration: 1 });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const positionBeforeToggle = (map as unknown as { _getMapPanePos: () => { x: number; y: number } })._getMapPanePos();
    const active = (map as unknown as { _panAnim?: { _inProgress?: boolean } })._panAnim?._inProgress;
    expect(active).toBe(true);
    expect(positionBeforeToggle.x).not.toBe(0);
    expect(positionBeforeToggle.x).not.toBe(-160);
    reduced = true;
    motionQuery.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
    const positionAtToggle = (map as unknown as { _getMapPanePos: () => { x: number; y: number } })._getMapPanePos();
    expect((map as unknown as { _panAnim?: { _inProgress?: boolean } })._panAnim?._inProgress).toBe(false);
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const positionAfterWait = (map as unknown as { _getMapPanePos: () => { x: number; y: number } })._getMapPanePos();
    expect(positionAfterWait.x).toBe(positionAtToggle.x);
    expect(positionAfterWait.y).toBe(positionAtToggle.y);
  });

  it("pans without animation when reduced, also for calls that ask for it", () => {
    const rawPan = vi.spyOn(map as unknown as { _rawPanBy: (o: unknown) => void }, "_rawPanBy");
    const moveEnd = vi.fn();
    map.on("moveend", moveEnd);
    reduced = true;
    map.panBy([10, 0], { animate: true });
    // Instant: the move has ended when the call returns.
    expect(rawPan).toHaveBeenCalledTimes(1);
    expect(moveEnd).toHaveBeenCalledTimes(1);
  });

  it("does not let Leaflet's own key handler move the map a second time", () => {
    const seenByDocument = vi.fn();
    document.addEventListener("keydown", seenByDocument);
    const container = map.getContainer();
    const press = (key: string) =>
      container.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
    try {
      for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "-"]) press(key);
      expect(seenByDocument).toHaveBeenCalledTimes(6);
      seenByDocument.mockClear();
      reduced = true;
      for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "-"]) press(key);
      expect(seenByDocument).not.toHaveBeenCalled();
      press("Tab");
      expect(seenByDocument).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", seenByDocument);
    }
  });
});

describe("followReducedMotion (#348)", () => {
  afterEach(() => vi.restoreAllMocks());

  // happy-dom has no 3D transforms, so a real map here has no zoom animation.
  it("refuses an animated zoom only while reduced", () => {
    reduced = false;
    stubMotion();
    const animateZoom = vi.fn(() => true);
    const map = { options: {}, panBy: vi.fn(), _tryAnimatedZoom: animateZoom };
    followReducedMotion(map as never);
    expect(map._tryAnimatedZoom()).toBe(true);
    reduced = true;
    expect(map._tryAnimatedZoom()).toBe(false);
    expect(animateZoom).toHaveBeenCalledTimes(1);
  });

  it("passes pan options through unchanged with normal motion", () => {
    reduced = false;
    stubMotion();
    const panBy = vi.fn();
    const map = { options: {}, panBy };
    followReducedMotion(map as never);
    map.panBy([1, 2], undefined);
    expect(panBy).toHaveBeenLastCalledWith([1, 2], undefined);
    reduced = true;
    map.panBy([1, 2], { duration: 1, animate: true });
    expect(panBy).toHaveBeenLastCalledWith([1, 2], { duration: 1, animate: false });
  });
});

describe("geometry transition and reduced motion (#348)", () => {
  const square = (size: number) => ({
    type: "Polygon" as const,
    coordinates: [[[150, -33], [150 + size, -33], [150 + size, -33 - size], [150, -33]]],
  });
  const incident = { id: "geo_location.a", headline: "Fire", alert_level: "minor", event_type: "Fire" };
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    reduced = false;
    stubMotion();
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
  });

  afterEach(() => vi.restoreAllMocks());

  function drawn() {
    const layer = { addData: vi.fn(), clearLayers: vi.fn(), setStyle: vi.fn(), eachLayer: vi.fn() };
    const manager = new IncidentPolygonManager({} as never, { type: "x" } as never) as unknown as {
      _layers: Map<string, unknown>;
      _previousGeometries: Map<string, unknown>;
      _updatePolygonLayer: (id: string, incident: unknown, geometry: unknown) => void;
    };
    manager._layers.set(incident.id, layer);
    manager._previousGeometries.set(incident.id, square(1));
    return { layer, manager };
  }

  it("animates the change with normal motion", () => {
    const { manager } = drawn();
    manager._updatePolygonLayer(incident.id, incident, square(2));
    expect(frames).toHaveLength(1);
  });

  it("draws the new area at once when reduced", () => {
    reduced = true;
    const { layer, manager } = drawn();
    manager._updatePolygonLayer(incident.id, incident, square(2));
    expect(frames).toHaveLength(0);
    expect(layer.addData.mock.calls.at(-1)?.[0].geometry).toEqual(square(2));
  });

  it("finishes a running transition at once when the setting is turned on", () => {
    const { layer, manager } = drawn();
    manager._updatePolygonLayer(incident.id, incident, square(2));
    reduced = true;
    frames.shift()!(performance.now());
    expect(frames).toHaveLength(0);
    expect(layer.addData.mock.calls.at(-1)?.[0].geometry).toEqual(square(2));
  });
});

describe("card styles and reduced motion (#348)", () => {
  /** The bodies of every reduced-motion media block. */
  function reducedCss(): string {
    const css = styles.cssText;
    let out = "";
    for (let at = css.indexOf("@media (prefers-reduced-motion: reduce)"); at >= 0;
      at = css.indexOf("@media (prefers-reduced-motion: reduce)", at + 1)) {
      let depth = 0;
      for (let i = css.indexOf("{", at); i < css.length; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}" && --depth === 0) {
          out += css.slice(at, i + 1);
          break;
        }
      }
    }
    return out;
  }

  it.each([".entity-marker > div", ".entity-marker.zoom-hidden", ".entity-marker:not(.zoom-hidden)", ".skip-link", ".leaflet-fade-anim .leaflet-popup"])(
    "removes the transition of %s",
    (selector) => {
      const rules = [...reducedCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)];
      const found = rules.some(([, selectors, body]) =>
        selectors!.split(",").map((s) => s.trim()).includes(selector) && /transition:\s*none\s*!important/.test(body!));
      expect(found).toBe(true);
    });

  it("shows loaded tiles at full opacity, without the fade", () => {
    expect(reducedCss()).toMatch(/\.leaflet-tile-loaded\s*\{[^}]*opacity:\s*1\s*!important/);
  });

  it("removes the pin hover scale", () => {
    expect(reducedCss()).toMatch(/\.entity-marker:hover > div\s*\{[^}]*transform:\s*none/);
  });
});
