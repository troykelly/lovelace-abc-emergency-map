import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoundsManager } from "./bounds-manager";

interface FakeBounds {
  points: [number, number][];
  isValid: () => boolean;
  extend: (point: [number, number]) => FakeBounds;
  getNorthEast: () => { lat: number; lng: number; distanceTo: (other: { lat: number; lng: number }) => number };
  getSouthWest: () => { lat: number; lng: number };
  getCenter: () => [number, number];
}

function makeBounds(points: [number, number][] = []): FakeBounds {
  const bounds: FakeBounds = {
    points,
    isValid: () => bounds.points.length > 0,
    extend(point) {
      bounds.points.push(point);
      return bounds;
    },
    getSouthWest() {
      return {
        lat: Math.min(...bounds.points.map(([lat]) => lat)),
        lng: Math.min(...bounds.points.map(([, lng]) => lng)),
      };
    },
    getNorthEast() {
      const northEast = {
        lat: Math.max(...bounds.points.map(([lat]) => lat)),
        lng: Math.max(...bounds.points.map(([, lng]) => lng)),
      };
      return {
        ...northEast,
        distanceTo: (other) => Math.hypot(northEast.lat - other.lat, northEast.lng - other.lng) * 111_000,
      };
    },
    getCenter() {
      const southWest = bounds.getSouthWest();
      const northEast = bounds.getNorthEast();
      return [(southWest.lat + northEast.lat) / 2, (southWest.lng + northEast.lng) / 2];
    },
  };
  return bounds;
}

function fakeMap() {
  const handlers: Record<string, (() => void)[]> = {};
  return {
    handlers,
    fitBounds: vi.fn(),
    setView: vi.fn(),
    on: vi.fn((event: string, handler: () => void) => {
      (handlers[event] ??= []).push(handler);
    }),
    once: vi.fn((event: string, handler: () => void) => {
      const wrapped = () => {
        handlers[event] = handlers[event].filter((registered) => registered !== wrapped);
        handler();
      };
      (handlers[event] ??= []).push(wrapped);
    }),
    fire(event: string) {
      [...(handlers[event] ?? [])].forEach((handler) => handler());
    },
  };
}

const config = { type: "custom:abc-emergency-map-card" as const, auto_fit: true, default_zoom: 10 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("L", {
    latLngBounds: (points: [number, number][] = []) => makeBounds([...points]),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BoundsManager fixed default_zoom with auto_fit off (#99)", () => {
  it("honours default_zoom and centres on the extent instead of fitting bounds", () => {
    const map = fakeMap();
    const fixed = { ...config, auto_fit: false, default_zoom: 20 };
    const manager = new BoundsManager(map as never, fixed);
    const positions: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];

    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);

    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(map.setView).toHaveBeenCalledTimes(1);
    const [center, zoom] = map.setView.mock.calls[0] as [[number, number], number];
    expect(zoom).toBe(20);
    expect(center[0]).toBeCloseTo(-33.95, 5);
    expect(center[1]).toBeCloseTo(151.15, 5);
    manager.destroy();
  });

  it("does not refit later once the configured zoom has been applied", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, { ...config, auto_fit: false, default_zoom: 1 });
    const positions: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];

    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);
    map.fire("moveend");
    manager.fitToPositions([[-10, 140], [-11, 141]]);
    vi.advanceTimersByTime(300);

    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(map.setView).toHaveBeenCalledTimes(1);
    expect(map.setView.mock.calls[0][1]).toBe(1);
    manager.destroy();
  });
});

describe("BoundsManager heat camera inputs (#94)", () => {
  it("preserves localized fit labels and disabled explanation during geometry updates", () => {
    const map = fakeMap();
    const container = document.createElement("div");
    const button = document.createElement("button");
    button.dataset.fit = "local";
    button.textContent = "Ajuster local";
    button.title = "Ajuster les entités locales; exclut Flood";
    button.setAttribute("aria-label", button.title);
    const status = document.createElement("span");
    status.className = "fit-control-status";
    status.textContent = "Aucune géométrie locale";
    status.hidden = true;
    container.append(button, status);
    (map as unknown as { getContainer: () => HTMLElement }).getContainer = () => container;
    const manager = new BoundsManager(map as never, { ...config, fit_excluded_event_types: ["Flood"] }, { language: "fr-FR" } as never);
    manager.updateFitInputs([], null, [], null);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Ajuster local");
    expect(button.title).toBe("Ajuster local : aucune géométrie admissible ; vue actuelle conservée. Utilisez le contrôle tout.");
    expect(button.getAttribute("aria-label")).toBe(button.title);
    expect(status.textContent).toBe("Aucune géométrie locale");
    expect(status.hidden).toBe(false);
    manager.destroy();
  });

  it("keeps all geometry available to explicit fit even with auto_fit off", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, { type: config.type, auto_fit: false });
    const local: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];
    const all: [number, number][] = [...local, [-20, 130]];
    manager.updateFitInputs(local, null, all, null);
    vi.advanceTimersByTime(300);
    manager.fitCurrent(true);
    vi.advanceTimersByTime(0);
    expect(map.fitBounds.mock.calls[1][0].getSouthWest().lng).toBe(130);
    manager.fitCurrent(false);
    vi.advanceTimersByTime(0);
    expect(map.fitBounds.mock.calls[2][0].getSouthWest().lng).toBe(151.1);
    manager.destroy();
  });
  it("centres all at fixed zoom without restoring automatic fit or pan state", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, { ...config, auto_fit: false, default_zoom: 12 });
    manager.updateFitInputs([[-33, 151]], null, [[-33, 151], [-20, 130]], null);
    vi.advanceTimersByTime(300);
    map.fire("moveend");
    map.fire("dragstart");
    manager.fitCurrent(true);
    vi.advanceTimersByTime(0);
    expect(map.setView.mock.calls[1][1]).toBe(12);
    expect(map.setView.mock.calls[1][0]).toEqual([-26.5, 140.5]);
    manager.updateFitInputs([[-32, 150]], null, [[-32, 150], [-20, 130]], null);
    vi.advanceTimersByTime(300);
    expect(map.setView).toHaveBeenCalledTimes(2);
    expect(map.fitBounds).not.toHaveBeenCalled();
    manager.destroy();
  });
  it("does not undo explicit Fit all on an unrelated update", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    const local: [number, number][] = [[-33, 151], [-34, 150]];
    const all: [number, number][] = [...local, [-20, 130]];
    manager.updateFitInputs(local, null, all, null);
    vi.advanceTimersByTime(300);
    manager.fitCurrent(true);
    vi.advanceTimersByTime(0);
    manager.updateFitInputs(local, null, all, null);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    manager.destroy();
  });
  it("cancels pending geometry when every incident becomes excluded", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    manager.updateFitInputs([[-33, 151]], null, [[-33, 151]], null);
    manager.updateFitInputs([], null, [[-33, 151]], null);
    vi.advanceTimersByTime(300);
    expect(map.setView).not.toHaveBeenCalled();
    expect(map.fitBounds).not.toHaveBeenCalled();
    manager.fitCurrent(true);
    vi.advanceTimersByTime(0);
    expect(map.setView).toHaveBeenCalledOnce();
    manager.destroy();
  });
});

describe("BoundsManager auto-fit", () => {
  it("fits initially but ignores unchanged extents and unrelated state updates", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    const positions: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];

    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    map.fire("moveend");

    manager.fitToPositions([...positions]);
    manager.fitToPositions([...positions]);
    vi.advanceTimersByTime(1000);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it("fits a genuinely changed extent once", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1], [-35, 150]]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    manager.destroy();
  });

  it("does not run a pending auto-fit after the user changes zoom", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    map.fire("moveend");

    manager.fitToPositions([[-35, 150], [-36, 149]]);
    map.fire("zoomstart");
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it("ignores programmatic zoom events, then preserves user zoom after moveend", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);

    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    // Leaflet starts the fit animation with zoomstart; this must not mark
    // user intent. Once the animation ends, a later zoomstart is user input.
    map.fire("zoomstart");
    map.fire("moveend");
    map.fire("zoomstart");
    manager.fitToPositions([[-35, 150], [-36, 149]]);
    vi.advanceTimersByTime(300);

    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it("preserves a user pan that interrupts an active fit animation", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);

    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    // A drag can interrupt the fit animation before Leaflet emits moveend.
    map.fire("dragstart");
    map.fire("moveend");
    manager.fitToPositions([[-35, 150], [-36, 149]]);
    vi.advanceTimersByTime(300);

    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it("allows explicit fit after manual interaction", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    map.fire("zoomstart");
    manager.fitToPositions([[-35, 150], [-36, 149]], true);
    vi.advanceTimersByTime(0);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    manager.destroy();
  });

  it("does not let a stale fallback timer end a newer fit's suppression", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);

    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300); // first fit at t=300, fallback timer due t=1300
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500); // t=800
    manager.fitToPositions([[-35, 150], [-36, 149]]); // second fit performs at t=1100
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);

    // The first fit's 1000 ms fallback would fire at t=1300. The second fit's
    // animation is still in flight (no moveend yet), so this zoomstart is
    // programmatic and must not mark user interaction. A new fit must still run.
    vi.advanceTimersByTime(200);
    map.fire("zoomstart");
    manager.fitToPositions([[-30, 145], [-31, 146]]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(3);
    manager.destroy();
  });

  it("clears the programmatic-fit fallback timer on destroy", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    manager.fitToPositions([[-33.9, 151.2], [-34, 151.1]]);
    vi.advanceTimersByTime(300);
    expect(vi.getTimerCount()).toBe(1);

    manager.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refits an unchanged extent when a fit-affecting config option changes", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    const positions: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];

    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);
    map.fire("moveend");
    expect(map.fitBounds).toHaveBeenCalledTimes(1);

    manager.updateConfig({ ...config, fit_padding: 20 });
    manager.fitToPositions([...positions]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    map.fire("moveend");

    manager.updateConfig({ ...config, fit_max_zoom: 12 });
    manager.fitToPositions([...positions]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(3);
    manager.destroy();
  });

  it("does not refit an unchanged extent when the config is re-supplied unchanged", () => {
    const map = fakeMap();
    const manager = new BoundsManager(map as never, config);
    const positions: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];

    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);
    map.fire("moveend");

    manager.updateConfig({ ...config });
    manager.fitToPositions([...positions]);
    vi.advanceTimersByTime(300);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    manager.destroy();
  });
});
