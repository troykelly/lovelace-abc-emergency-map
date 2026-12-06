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
});
