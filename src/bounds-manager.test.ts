import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoundsManager } from "./bounds-manager";
import { bundledLeaflet as Leaflet } from "./card-leaflet";
import type { ABCEmergencyMapCardConfig } from "./types";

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
    button.textContent = "Cadrer la vue locale";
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
    expect(button.textContent).toBe("Cadrer la vue locale");
    expect(button.title).toBe("Aucune géométrie locale admissible\u00a0; vue actuelle conservée. Utilisez le contrôle global.");
    expect(button.getAttribute("aria-label")).toBe(`Cadrer la vue locale. ${button.title}`);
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

describe("BoundsManager keeps pins clear of the controls (#336)", () => {
  /** Painted radius of a pin: 20px disc plus 6px shadow. */
  const PIN_PX = 26;
  const ZOOM = 8;
  type Edges = { left: number; top: number; right: number; bottom: number };
  const FIT_CONTROL: Edges = { left: 10, top: 180, right: 90, bottom: 224 };

  const box = (e: Edges) => ({ ...e, x: e.left, y: e.top, width: e.right - e.left, height: e.bottom - e.top }) as DOMRect;
  let map: import("leaflet").Map;
  let manager: BoundsManager;

  /** A real Leaflet map of 320x400 px with a fit control and, optionally, a count badge. */
  function mountMap(options: { control?: Edges; badge?: Edges; badgePosition?: string; padding?: number; width?: number; height?: number; config?: Partial<ABCEmergencyMapCardConfig> } = {}): void {
    const { width = 320, height = 400 } = options;
    const wrapper = document.createElement("div");
    const container = document.createElement("div");
    const add = (parent: HTMLElement, className: string, edges: Edges) => {
      const element = document.createElement("div");
      element.className = className;
      element.getBoundingClientRect = () => box(edges);
      parent.appendChild(element);
    };
    Object.defineProperty(container, "clientWidth", { value: width });
    Object.defineProperty(container, "clientHeight", { value: height });
    container.getBoundingClientRect = () => box({ left: 0, top: 0, right: width, bottom: height });
    wrapper.appendChild(container);
    document.body.appendChild(wrapper);
    // Far from the incidents, so the fit moves there without an animation.
    map = Leaflet.map(container, { zoomControl: false, zoomAnimation: false }).setView([40, 0], 3);
    add(container, "fit-control", options.control ?? FIT_CONTROL);
    if (options.badge) add(wrapper, `incident-badge badge-${options.badgePosition ?? "top-right"}`, options.badge);
    vi.spyOn(map, "setView");
    vi.spyOn(map, "fitBounds");
    manager = new BoundsManager(map, { ...config, fit_padding: options.padding ?? 50, ...options.config });
  }

  /** Four incidents on one line, `width` px wide at zoom 8. */
  function row(width: number, latitude = -33, zoom = ZOOM): [number, number][] {
    const degrees = 360 / (256 * 2 ** zoom);
    return [-0.5, -0.25, 0.25, 0.5].map((x) => [latitude, 150 + x * width * degrees]);
  }

  function fit(positions: [number, number][]): { x: number[]; zoom: number } {
    manager.fitToPositions(positions);
    vi.advanceTimersByTime(300);
    return { x: positions.map((p) => map.latLngToContainerPoint(p).x), zoom: map.getZoom() };
  }

  beforeEach(() => vi.stubGlobal("L", Leaflet));
  afterEach(() => {
    manager.destroy();
    map.remove();
    document.body.innerHTML = "";
  });

  it("moves an overlapping pin 8px clear of the control at the same zoom", () => {
    mountMap();
    const { x, zoom } = fit(row(120));
    expect(zoom).toBe(ZOOM);
    expect(x[0] - PIN_PX - FIT_CONTROL.right).toBe(8);
    expect(x[3] + PIN_PX).toBeLessThanOrEqual(320);
  });

  it("keeps the normal fit when no pin is level with the control", () => {
    mountMap({ control: { left: 10, top: 10, right: 90, bottom: 54 } });
    const { x, zoom } = fit(row(120));
    expect(zoom).toBe(ZOOM);
    expect(x[0]).toBeCloseTo(100, 0);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it("accepts a 2px gap before it changes the zoom", () => {
    mountMap();
    const { x, zoom } = fit(row(168));
    expect(zoom).toBe(ZOOM);
    expect(x[0] - PIN_PX - FIT_CONTROL.right).toBe(2);
  });

  it("goes one zoom level out when a move alone has no room", () => {
    mountMap();
    const { x, zoom } = fit(row(199));
    expect(zoom).toBe(ZOOM - 1);
    expect(x[0] - PIN_PX - FIT_CONTROL.right).toBeGreaterThanOrEqual(8);
    expect(x[3] + PIN_PX).toBeLessThanOrEqual(320);
  });

  it("keeps the normal fit when neither zoom has room", () => {
    mountMap({ control: { ...FIT_CONTROL, right: 150 }, padding: 0 });
    const { zoom } = fit(row(300));
    expect(zoom).toBe(ZOOM);
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it("does not move a pin under the count badge", () => {
    const badge = { left: 270, top: 180, right: 310, bottom: 206 };
    mountMap({ badge });
    const { x } = fit(row(120));
    expect(x[0] - PIN_PX).toBeGreaterThan(FIT_CONTROL.right);
    expect(x[3] + PIN_PX).toBeLessThan(badge.left);
  });

  it("moves the camera once and does not repeat on its own move or on unchanged data", () => {
    mountMap();
    fit(row(120));
    const moves = vi.fn();
    map.on("moveend", moves);
    fit(row(120));
    vi.advanceTimersByTime(5000);
    expect(moves).not.toHaveBeenCalled();
    expect(map.setView).toHaveBeenCalledTimes(1);
  });

  it("keeps the user's own pan when new incidents arrive", () => {
    mountMap();
    fit(row(120));
    map.fire("dragstart");
    map.panBy([-40, 0], { animate: false });
    const panned = map.getCenter();
    fit(row(120, -34));
    expect(map.getCenter()).toEqual(panned);
  });

  // ---- Moving clear of a control must never hide an incident. ----

  it.each([[undefined, 9], [0, 9], [9, 9], [9.5, 10], [10, 10], [11, 10]])(
    "with marker_min_zoom %s uses zoom %i when a move alone has no room", (markerMinZoom, expected) => {
      mountMap({ width: 360, height: 300, control: { left: 12, top: 115, right: 96, bottom: 159 }, config: { marker_min_zoom: markerMinZoom } });
      expect(fit(row(230, -33, 10)).zoom).toBe(expected);
      expect(map.fitBounds).toHaveBeenCalledTimes(expected === 10 ? 1 : 0);
    });

  it("still moves at the same zoom when marker_min_zoom forbids only the zoom out", () => {
    mountMap({ config: { marker_min_zoom: ZOOM } });
    const { x, zoom } = fit(row(120));
    expect(zoom).toBe(ZOOM);
    expect(x[0] - PIN_PX - FIT_CONTROL.right).toBe(8);
  });

  it("does not go below the minimum zoom of the map", () => {
    mountMap();
    map.setMinZoom(ZOOM);
    expect(fit(row(199)).zoom).toBe(ZOOM);
  });

  it("measures at the zoom Leaflet really uses for a fractional fit_max_zoom", () => {
    mountMap({ config: { fit_max_zoom: ZOOM - 0.5 } });
    const { x, zoom } = fit(row(120));
    expect(zoom).toBe(ZOOM);
    expect(x[0] - PIN_PX - FIT_CONTROL.right).toBe(8);
  });

  it("does not zoom out when that puts one pin on top of another", () => {
    mountMap();
    const degrees = 360 / (256 * 2 ** ZOOM);
    const wide = row(199);
    expect(fit([...wide, [-33, 150 + 25 * degrees]]).zoom).toBe(ZOOM);
  });

  const DEGREES = 360 / (256 * 2 ** ZOOM);

  it("does not push an incident that is excluded from the fit off the map", () => {
    mountMap();
    const local = row(120);
    const excluded: [number, number] = [-33, 150 + 135 * DEGREES];
    manager.updateFitInputs(local, null, [...local, excluded], null, { pins: [...local, excluded], areas: [] });
    vi.advanceTimersByTime(300);
    // The plain fit shows it whole, 5px from the edge; the move alone would cut most of it off.
    expect(map.latLngToContainerPoint(excluded).x + 20).toBeLessThanOrEqual(320);
  });

  it("does not push a small warning area under the badge", () => {
    const badge = { left: 250, top: 180, right: 310, bottom: 206 };
    mountMap({ badge });
    const local = row(120).slice(0, 3);
    const area = Leaflet.latLngBounds([-33 - 2 * DEGREES, 150 + 82 * DEGREES], [-33 + 2 * DEGREES, 150 + 88 * DEGREES]);
    manager.updateFitInputs(local, area, local, area, { pins: local, areas: [area] });
    vi.advanceTimersByTime(300);
    // At least half of the area stays beside the badge.
    expect(map.latLngToContainerPoint(area.getCenter()).x).toBeLessThanOrEqual(badge.left);
  });

  it.each([
    ["top-left", { left: 130, top: 180, right: 170, bottom: 206 }],
    ["bottom-left", { left: 130, top: 196, right: 170, bottom: 222 }],
    ["bottom-right", { left: 262, top: 196, right: 302, bottom: 222 }],
  ])("does not move a pin under a %s count badge", (badgePosition, badge) => {
    mountMap({ badge, badgePosition });
    // Only pins that the plain fit keeps clear of the badge.
    const positions = row(120).filter((_, index) => index !== 1 && (badgePosition === "bottom-right" || index !== 2));
    const { x } = fit(positions);
    for (const value of x) expect(value + PIN_PX <= badge.left || value - PIN_PX >= badge.right).toBe(true);
  });

  it("does not zoom out when that makes a warning area too small to see", () => {
    const areaOf = (pixels: number) => Leaflet.latLngBounds([-33.001, 150], [-33, 150 + pixels * DEGREES]);
    for (const [pixels, zoom] of [[30, ZOOM - 1], [16, ZOOM]]) {
      mountMap();
      const pins = row(199);
      manager.updateFitInputs(pins, areaOf(pixels), pins, areaOf(pixels), { pins, areas: [areaOf(pixels)] });
      vi.advanceTimersByTime(300);
      expect(map.getZoom()).toBe(zoom);
      if (pixels === 30) { manager.destroy(); map.remove(); }
    }
  });

  it("fits again when marker_min_zoom changes, so a view below it does not stay", () => {
    mountMap();
    expect(fit(row(199)).zoom).toBe(ZOOM - 1);
    manager.updateConfig({ ...config, fit_padding: 50, marker_min_zoom: ZOOM });
    expect(fit(row(199)).zoom).toBe(ZOOM);
  });

  /** Seeded generator, so a failing layout can be repeated. */
  function random(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("never shows fewer incidents than the plain fit, over generated layouts", () => {
    let moved = 0;
    let zoomedOut = 0;
    const failures: string[] = [];
    for (let seed = 1; seed <= 600; seed++) {
      const next = random(seed);
      const pick = <T,>(values: T[]): T => values[Math.floor(next() * values.length)];
      const width = pick([224, 320, 360, 390, 480, 768]);
      const height = pick([200, 300, 400]);
      const zoom = pick([5, 8, 10, 13]);
      const degrees = 360 / (256 * 2 ** zoom);
      const control = pick([{ left: 12, top: 115, right: 96, bottom: 159 }, { left: 12, top: 85, right: 66, bottom: 130 }, { left: 12, top: 10, right: 96, bottom: 190 }]);
      const badgePosition = pick(["top-left", "top-right", "bottom-left", "bottom-right"]);
      const badgeWidth = pick([28, 90]);
      const left = badgePosition.endsWith("left") ? 120 : width - 8 - badgeWidth;
      const top = badgePosition.startsWith("top") ? 8 : height - 52;
      const badge = { left, top, right: left + badgeWidth, bottom: top + 24 };
      const spread = pick([0.4, 0.7, 1]) * (width - 60);
      const point = (): [number, number] => [-33 + (next() - 0.5) * height * 0.8 * degrees, 150 + (next() - 0.5) * spread * degrees];
      const pins = Array.from({ length: 2 + Math.floor(next() * 6) }, point);
      const excluded = Array.from({ length: pick([0, 0, 1, 3]) }, (): [number, number] => {
        const [lat, lng] = point();
        return [lat, 150 + (lng - 150) * 1.5];
      });
      const options = {
        width, height, control, badge, badgePosition, padding: pick([0, 20, 50]),
        config: { marker_min_zoom: pick([undefined, undefined, zoom - 1, zoom - 0.5, zoom, zoom + 1]), fit_max_zoom: pick([17, zoom, zoom - 0.5]) },
      };
      const shown = [...pins, ...excluded];

      /** Incidents a person can see: at least half of the pin, and no later pin on its centre. */
      const visible = () => {
        const points = shown.map((position) => map.latLngToContainerPoint(position));
        const overlap = (p: { x: number; y: number }, b: Edges) =>
          Math.max(0, Math.min(p.x + 20, b.right) - Math.max(p.x - 20, b.left)) * Math.max(0, Math.min(p.y + 20, b.bottom) - Math.max(p.y - 20, b.top));
        if (map.getZoom() < (options.config.marker_min_zoom ?? 0)) return [];
        return points.flatMap((p, index) => {
          const share = (overlap(p, { left: 0, top: 0, right: width, bottom: height }) - overlap(p, control) - overlap(p, badge)) / 1600;
          return share >= 0.5 && !points.some((q, other) => other > index && q.distanceTo(p) < 20) ? [index] : [];
        });
      };

      mountMap(options);
      map.fitBounds(Leaflet.latLngBounds(pins), { padding: [options.padding, options.padding], maxZoom: options.config.fit_max_zoom, animate: false });
      const plain = { visible: visible(), zoom: map.getZoom(), center: map.getCenter() };
      map.setView([40, 0], 3);
      manager.updateFitInputs(pins, null, shown, null, { pins: shown, areas: [] });
      vi.advanceTimersByTime(300);
      const fitted = { visible: visible(), zoom: map.getZoom() };
      if (map.getCenter().lng !== plain.center.lng || fitted.zoom !== plain.zoom) moved++;
      if (fitted.zoom < plain.zoom) zoomedOut++;
      const lost = plain.visible.filter((index) => !fitted.visible.includes(index));
      if (lost.length || fitted.visible.length < plain.visible.length) failures.push(`seed ${seed}: ${plain.visible.length} -> ${fitted.visible.length}`);
      manager.destroy();
      map.remove();
      document.body.innerHTML = "";
    }
    mountMap();
    expect(failures).toEqual([]);
    // The layouts really exercise the move and the zoom out.
    expect(moved).toBeGreaterThan(50);
    expect(zoomedOut).toBeGreaterThan(5);
  });
});

describe("BoundsManager reduced motion (#336)", () => {
  const several: [number, number][] = [[-33.9, 151.2], [-34, 151.1]];
  const cases = [
    { name: "several incidents", positions: several, options: {} },
    { name: "one incident", positions: several.slice(0, 1), options: {} },
    { name: "a fixed zoom", positions: several, options: { auto_fit: false, default_zoom: 7 } },
  ];
  for (const reduce of [true, false]) {
    for (const { name, positions, options } of cases) {
      it(`${reduce ? "does not animate" : "animates"} the fit to ${name}`, () => {
        vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion") }));
        const map = fakeMap();
        const manager = new BoundsManager(map as never, { ...config, ...options });
        manager.fitToPositions(positions);
        vi.advanceTimersByTime(300);
        const calls = [...map.fitBounds.mock.calls, ...map.setView.mock.calls];
        expect(calls).toHaveLength(1);
        expect(calls[0].at(-1)).toMatchObject({ animate: !reduce });
        manager.destroy();
      });
    }
  }
});
