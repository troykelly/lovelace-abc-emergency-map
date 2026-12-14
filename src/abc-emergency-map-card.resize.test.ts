/**
 * Resize coalescing tests for #129 (third acceptance item).
 *
 * The ResizeObserver callback is debounced by 100 ms. The debounced path must
 * skip Leaflet's invalidateSize when the map container is zero-sized or when
 * its size has not changed since the last invalidation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  _map: { invalidateSize: ReturnType<typeof vi.fn> } | undefined;
  _setupResizeObserver: (container: HTMLElement) => void;
};

describe("ABCEmergencyMapCard resize handling (#129)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  let container: HTMLElement;
  let size: { width: number; height: number };
  let resizeCallback: (() => void) | undefined;

  beforeEach(async () => {
    vi.useFakeTimers();
    size = { width: 800, height: 600 };
    resizeCallback = undefined;

    // Capture the ResizeObserver callback so the test can trigger a resize.
    class FakeResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    internals = card as unknown as Internals;

    container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { configurable: true, get: () => size.width });
    Object.defineProperty(container, "clientHeight", { configurable: true, get: () => size.height });
    document.body.appendChild(container);

    internals._map = { invalidateSize: vi.fn() };
    internals._setupResizeObserver(container);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    container.remove();
    card.remove();
  });

  /** Fires one ResizeObserver notification and waits out the 100 ms debounce. */
  function resizeAndSettle() {
    resizeCallback?.();
    vi.advanceTimersByTime(100);
  }

  it("does not call invalidateSize again when the size is unchanged", () => {
    resizeAndSettle();
    expect(internals._map!.invalidateSize).toHaveBeenCalledTimes(1);

    resizeAndSettle();
    expect(internals._map!.invalidateSize).toHaveBeenCalledTimes(1);
  });

  it("does not call invalidateSize when the container is zero-sized", () => {
    size = { width: 0, height: 0 };
    resizeAndSettle();
    expect(internals._map!.invalidateSize).not.toHaveBeenCalled();
  });

  it("does not call invalidateSize when only one dimension is zero", () => {
    size = { width: 800, height: 0 };
    resizeAndSettle();
    expect(internals._map!.invalidateSize).not.toHaveBeenCalled();
  });

  it("calls invalidateSize when the size really changes", () => {
    resizeAndSettle();
    expect(internals._map!.invalidateSize).toHaveBeenCalledTimes(1);

    size = { width: 400, height: 600 };
    resizeAndSettle();
    expect(internals._map!.invalidateSize).toHaveBeenCalledTimes(2);
    expect(internals._map!.invalidateSize).toHaveBeenLastCalledWith({ animate: false });
  });

  describe("Fit all suppression follows the live popup across resize (#139)", () => {
    type Live = {
      _map: Record<string, unknown>;
      _bindPopupLifecycle: () => void;
      _restoreListFocus: () => void;
    };
    let mapWidth: number;
    let open: boolean;
    let popupEl: HTMLElement;
    let handlers: Record<string, (e?: unknown) => void>;
    let mapEl: HTMLElement;

    beforeEach(() => {
      mapWidth = 600;
      open = true;
      handlers = {};
      mapEl = document.createElement("div");
      popupEl = document.createElement("div");
      popupEl.innerHTML = '<div class="map-handoff"><button>Open</button></div>';
      const popup = { getElement: () => popupEl, isOpen: () => open };
      const map = {
        invalidateSize: vi.fn(),
        on: (name: string, cb: (e?: unknown) => void) => { handlers[name] = cb; },
        getContainer: () => mapEl,
        getSize: () => ({ x: mapWidth }),
        eachLayer: () => {},
      };
      const live = card as unknown as Live;
      live._map = map;
      live._restoreListFocus = vi.fn();
      live._bindPopupLifecycle();
      (internals as unknown as { _map: unknown })._map = map;
      handlers.popupopen({ popup });
    });

    const suppressed = () => mapEl.classList.contains("fit-control-suppressed");

    it("starts unsuppressed wide, then suppresses wide to narrow on resize", () => {
      expect(suppressed()).toBe(false);
      mapWidth = 320;
      size = { width: 320, height: 600 };
      resizeAndSettle();
      expect(suppressed()).toBe(true);
    });

    it("clears narrow to wide on resize while the popup stays open", () => {
      mapWidth = 320;
      handlers.popupopen({ popup: { getElement: () => popupEl, isOpen: () => open } });
      expect(suppressed()).toBe(true);
      mapWidth = 900;
      size = { width: 900, height: 600 };
      resizeAndSettle();
      expect(suppressed()).toBe(false);
    });

    it("does not suppress after resize once the popup is closed", () => {
      handlers.popupclose();
      open = false;
      mapWidth = 320;
      size = { width: 320, height: 600 };
      resizeAndSettle();
      expect(suppressed()).toBe(false);
    });

    it("does not suppress after resize when the popup lost its handoff", () => {
      popupEl.innerHTML = "<p>Warning</p>";
      mapWidth = 320;
      size = { width: 320, height: 600 };
      resizeAndSettle();
      expect(suppressed()).toBe(false);
    });

    it("clears a stale class when the tracked popup is no longer open", () => {
      mapWidth = 320;
      handlers.popupopen({ popup: { getElement: () => popupEl, isOpen: () => open } });
      expect(suppressed()).toBe(true);
      open = false; // closed without a popupclose reaching us
      size = { width: 330, height: 600 };
      resizeAndSettle();
      expect(suppressed()).toBe(false);
    });

    it("suppresses Fit all before clearing the column when a resize crosses the crowding threshold (#135)", () => {
      popupEl.innerHTML = "<p>Warning</p>";
      const control = document.createElement("div");
      control.className = "fit-control";
      mapEl.append(control);
      let controlWidth = 100; // collapsed enough: 600 - 119 - 54 is readable
      const rect = (left: number, right: number) => ({ left, right, top: 0, bottom: 40, width: right - left, height: 40 }) as DOMRect;
      mapEl.getBoundingClientRect = () => rect(0, mapWidth);
      control.getBoundingClientRect = () => rect(19, 19 + controlWidth);
      popupEl.getBoundingClientRect = () => rect(50, 190);
      const atPan: boolean[] = [];
      const popup = {
        getElement: () => popupEl, isOpen: () => open,
        options: { maxWidth: 260, minWidth: 200 }, update: () => {},
      };
      const map = (card as unknown as { _map: Record<string, unknown> })._map;
      map.panBy = () => { atPan.push(suppressed()); };
      map.eachLayer = (fn: (l: unknown) => void) => fn({ getPopup: () => popup });
      handlers.popupopen({ popup });
      expect(suppressed()).toBe(false);
      atPan.length = 0;
      // 320px map, expanded 130px control: 320 - 149 - 54 = 117 < 140, so Fit all must hide first.
      mapWidth = 320;
      controlWidth = 130;
      size = { width: 320, height: 600 };
      resizeAndSettle();
      expect(atPan.length).toBeGreaterThan(0);
      expect(atPan.every(Boolean)).toBe(true);
      expect(suppressed()).toBe(true);
      // Back above the threshold (readable width 320 - 119 - 54 = 147): shown again.
      controlWidth = 100;
      size = { width: 321, height: 600 };
      mapWidth = 321;
      resizeAndSettle();
      expect(suppressed()).toBe(false);
    });

    it("re-measures the scroll cue of the open popup on resize", () => {
      popupEl.innerHTML = '<div class="incident-popup-scroll"></div>';
      const region = popupEl.querySelector(".incident-popup-scroll") as HTMLElement;
      const seen = vi.fn();
      region.addEventListener("scroll", seen);
      (card as unknown as { _map: Record<string, unknown> })._map.eachLayer = (fn: (l: unknown) => void) =>
        fn({ getPopup: () => ({ getElement: () => popupEl, isOpen: () => open, options: {}, update: () => {} }) });
      (card as unknown as { _map: Record<string, unknown> })._map.panBy = () => {};
      size = { width: 330, height: 600 };
      resizeAndSettle();
      expect(seen).toHaveBeenCalled();
    });

    it("preserves focus inside the popup across the recompute", () => {
      document.body.append(popupEl);
      const button = popupEl.querySelector("button")!;
      button.focus();
      mapWidth = 320;
      size = { width: 320, height: 600 };
      resizeAndSettle();
      expect(document.activeElement).toBe(button);
      popupEl.remove();
    });
  });

  it("coalesces a burst of notifications into one invalidation at the final size", () => {
    for (const height of [500, 450, 400]) {
      size = { width: 800, height };
      resizeCallback?.();
      vi.advanceTimersByTime(20);
    }
    expect(internals._map!.invalidateSize).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(internals._map!.invalidateSize).toHaveBeenCalledTimes(1);
  });

  it("keeps the chosen camera when the map shrinks and grows again", async () => {
    const leaflet = await import("leaflet");
    const L = leaflet.default ?? leaflet;
    const map = L.map(container, { center: [-33.5, 150.5], zoom: 9, zoomAnimation: false });
    internals._map = map as unknown as Internals["_map"];
    resizeAndSettle();
    map.setView([-33.25, 150.75], 11, { animate: false });
    const chosen = map.getCenter();
    for (const height of [300, 600]) {
      size = { width: 800, height };
      resizeAndSettle();
      expect(map.getSize().y).toBe(height);
      expect(map.getZoom()).toBe(11);
      // Leaflet pans by whole pixels: about 0.0007 degrees at zoom 11.
      expect(map.getCenter().lat).toBeCloseTo(chosen.lat, 3);
      expect(map.getCenter().lng).toBeCloseTo(chosen.lng, 3);
    }
    internals._map = undefined;
    map.remove();
  });
});
