import { describe, expect, it, vi, afterEach } from "vitest";
import {
  clearControlColumn,
  refreshPopupSize,
  popupAutoPanOptions,
  NARROW_MAP_WIDTH_PX,
  GEOMETRY_CONTEXT_PX,
  fitControlCrowdsPopup,
} from "./control-clearance";

function mapAt(width: number, panBy = vi.fn(), controlBottom = 222) {
  const control = { getBoundingClientRect: () => ({ left: 19, right: 67, top: 190, bottom: controlBottom }) };
  const container = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: 600 }),
    querySelector: (sel: string) => (sel === ".fit-control" ? control : null),
  };
  return {
    panBy,
    map: {
      getSize: () => ({ x: width, y: 600 }),
      getContainer: () => container,
      panBy,
    },
  };
}

function popupAt(left: number, top: number, height = 180) {
  return {
    getElement: () =>
      ({ getBoundingClientRect: () => ({ left, right: left + 220, top, bottom: top + height }) }) as unknown as HTMLElement,
  };
}

describe("popupAutoPanOptions (#202)", () => {
  it("turns popup autoPan off at narrow width", () => {
    const { map } = mapAt(390);
    expect(popupAutoPanOptions(map as never).autoPan).toBe(false);
  });

  it("sizes a mobile popup to fit beside the measured expanded fit control (#94)", () => {
    const map = { getSize: () => ({ x: 364 }), panBy: vi.fn(), getContainer: () => ({
      getBoundingClientRect: () => ({ left: 13, right: 377 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ right: 151 }) }),
    }) };
    const options = popupAutoPanOptions(map as never);
    // Include Leaflet's 24px content margin and 2px wrapper padding.
    expect(options.maxWidth! + 26 + 151 + 12).toBeLessThanOrEqual(377 - 8);
    expect(options.minWidth).toBeLessThanOrEqual(options.maxWidth!);
  });

  it("recalculates bound popup width after the map resizes", () => {
    let width = 1280;
    const map = { getSize: () => ({ x: width }), panBy: vi.fn(), getContainer: () => ({
      getBoundingClientRect: () => ({ left: 0, right: width }),
      querySelector: () => ({ getBoundingClientRect: () => ({ right: 107 }) }),
    }) };
    const popup = { options: { maxWidth: 260, minWidth: 200 }, update: vi.fn() };
    width = 294;
    refreshPopupSize(map as never, popup);
    expect(popup.options.maxWidth).toBe(141);
    expect(popup.options.minWidth).toBe(141);
    width = 1280;
    refreshPopupSize(map as never, popup);
    expect(popup.options.maxWidth).toBe(260);
    expect(popup.update).toHaveBeenCalledTimes(2);
  });

  it("keeps popup autoPan on at wide width", () => {
    const { map } = mapAt(1280);
    expect(popupAutoPanOptions(map as never)).not.toHaveProperty("autoPan", false);
  });

  it("uses the narrow top padding at the narrow width boundary", () => {
    const { map } = mapAt(NARROW_MAP_WIDTH_PX);
    expect(popupAutoPanOptions(map as never).autoPanPaddingTopLeft[1]).toBe(24);
  });
});

describe("clearControlColumn (#202)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pans horizontally when the popup left edge sits under the control column", () => {
    const { map, panBy } = mapAt(1280);
    clearControlColumn(map as never, popupAt(40, 400));
    expect(panBy).toHaveBeenCalledWith([-(79 - 40), 0], { animate: false });
  });

  it("pans vertically at narrow width when the popup top is above the fit control", () => {
    const { map, panBy } = mapAt(390, vi.fn(), 222);
    clearControlColumn(map as never, popupAt(120, 217));
    expect(panBy).toHaveBeenCalledWith([0, -(222 + 12 - 217)], { animate: false });
  });

  it("pans vertically at wide width when the popup top is above the fit control (#202)", () => {
    const { map, panBy } = mapAt(1280, vi.fn(), 222);
    clearControlColumn(map as never, popupAt(120, 217));
    expect(panBy).toHaveBeenCalledWith([0, -(222 + 12 - 217)], { animate: false });
    const [, y] = panBy.mock.calls[0][0] as [number, number];
    expect(y).toBeLessThan(0);
  });

  it("does not pan vertically at wide width when the popup is already clear of the fit control (#202)", () => {
    const { map, panBy } = mapAt(1280, vi.fn(), 222);
    clearControlColumn(map as never, popupAt(120, 300));
    expect(panBy).not.toHaveBeenCalled();
  });

  it("clears the scenario-12 expanded mobile control without clipping the popup (#94)", () => {
    const position = { left: 92, top: 202 };
    const panBy = vi.fn(([x, y]: [number, number]) => { position.left -= x; position.top -= y; });
    const map = { getSize: () => ({ x: 364 }), panBy, getContainer: () => ({
      getBoundingClientRect: () => ({ left: 13, top: 117, right: 377, bottom: 517 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ left: 23, right: 151, top: 251, bottom: 379 }) }),
    }) };
    const popup = { getElement: () => ({ getBoundingClientRect: () => ({
      ...position, right: position.left + 206, bottom: position.top + 159,
    }) }) as HTMLElement };
    clearControlColumn(map as never, popup);
    expect(position.left).toBeGreaterThanOrEqual(163);
    expect(position.left + 206).toBeLessThanOrEqual(369);
    expect(position.top).toBeGreaterThanOrEqual(117);
    expect(position.top + 159).toBeLessThanOrEqual(517 - GEOMETRY_CONTEXT_PX);
  });

  it("pans a narrow tracker popup back inside the map when it clips the right edge (#135)", () => {
    const position = { left: 278 };
    const panBy = vi.fn(([x]: [number, number]) => { position.left -= x; });
    const { map } = mapAt(390, panBy);
    const popup = { getElement: () => ({ getBoundingClientRect: () => ({ left: position.left, right: position.left + 217, top: 300, bottom: 458 }) }) as HTMLElement };
    clearControlColumn(map as never, popup);
    expect(panBy).toHaveBeenCalledWith([278 + 217 - (390 - 8), 0], { animate: false });
    expect(position.left + 217).toBeLessThanOrEqual(382);
    expect(position.left).toBeGreaterThanOrEqual(79);
  });

  it("does nothing when the popup element is missing", () => {
    const { map, panBy } = mapAt(390);
    clearControlColumn(map as never, { getElement: () => undefined });
    expect(panBy).not.toHaveBeenCalled();
  });
});

function mapWithEvents(width: number, controlBottom = 222, popupTop = 217) {
  const listeners = new Map<string, Set<() => void>>();
  const popup = { left: 120, top: popupTop };
  const panBy = vi.fn((offset: [number, number]) => {
    // A pan moves the popup on screen, as Leaflet does.
    popup.top -= offset[1];
    popup.left -= offset[0];
  });
  const base = mapAt(width, panBy, controlBottom).map as Record<string, unknown>;
  const map = {
    ...base,
    on: vi.fn((ev: string, fn: () => void) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    }),
    off: vi.fn((ev: string, fn: () => void) => {
      listeners.get(ev)?.delete(fn);
    }),
  };
  const fire = (ev: string) => {
    for (const fn of [...(listeners.get(ev) ?? [])]) fn();
  };
  const moveendCount = () => listeners.get("moveend")?.size ?? 0;
  const movingPopup = () => ({
    getElement: () =>
      ({
        getBoundingClientRect: () => ({
          left: popup.left,
          right: popup.left + 220,
          top: popup.top,
          bottom: popup.top + 180,
        }),
      }) as unknown as HTMLElement,
  });
  return { map, panBy, fire, moveendCount, popup, movingPopup };
}

describe("settled re-clear after autoPan (#202)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("clears the overlapping popup at 1280px immediately, then keeps it clear on moveend", () => {
    const { map, panBy, fire, movingPopup } = mapWithEvents(1280);
    clearControlColumn(map as never, movingPopup());
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(panBy).toHaveBeenCalledWith([0, -(222 + 12 - 217)], { animate: false });
    // The popup is now clear, so the settled clear on moveend must not move it.
    fire("moveend");
    expect(panBy).toHaveBeenCalledTimes(1);
  });

  it("re-clears on moveend when autoPan pulls the popup back under the control at 1280px", () => {
    const { map, panBy, fire, popup, movingPopup } = mapWithEvents(1280);
    clearControlColumn(map as never, movingPopup());
    expect(panBy).toHaveBeenCalledTimes(1);
    // Simulate Leaflet autoPan moving the popup back under the control.
    popup.top = 217;
    fire("moveend");
    expect(panBy).toHaveBeenCalledTimes(2);
    expect(panBy).toHaveBeenLastCalledWith([0, -(222 + 12 - 217)], { animate: false });
  });

  it("does not run the settled clear again on a second moveend (one-shot)", () => {
    const { map, panBy, fire, popup, movingPopup, moveendCount } = mapWithEvents(1280);
    clearControlColumn(map as never, movingPopup());
    popup.top = 217;
    fire("moveend");
    popup.top = 217;
    fire("moveend");
    expect(panBy).toHaveBeenCalledTimes(2);
    expect(moveendCount()).toBe(0);
  });

  it("does not stack moveend listeners when the popup reopens", () => {
    const { map, panBy, fire, popup, movingPopup, moveendCount } = mapWithEvents(1280);
    clearControlColumn(map as never, movingPopup());
    clearControlColumn(map as never, movingPopup());
    // First open pans once; the reopen finds the popup clear and does not pan.
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(moveendCount()).toBe(1);
    popup.top = 217;
    fire("moveend");
    expect(panBy).toHaveBeenCalledTimes(2);
  });

  it("leaves narrow width unchanged: autoPan stays off and no settled re-clear is scheduled", () => {
    const { map, panBy, fire, movingPopup, moveendCount } = mapWithEvents(390, 222);
    expect(popupAutoPanOptions(map as never).autoPan).toBe(false);
    clearControlColumn(map as never, movingPopup());
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(panBy).toHaveBeenCalledWith([0, -(222 + 12 - 217)], { animate: false });
    expect(moveendCount()).toBe(0);
    fire("moveend");
    expect(panBy).toHaveBeenCalledTimes(1);
  });
});

describe("geometry context below the popup (#116 Gate 2)", () => {
  // Map 117..517 (400px), as in the live 390px capture. The popup is 231px tall.
  function liveMap(panBy = vi.fn()) {
    const control = { getBoundingClientRect: () => ({ left: 19, right: 67, top: 190, bottom: 222 }) };
    const container = {
      getBoundingClientRect: () => ({ left: 0, top: 117, right: 372, bottom: 517 }),
      querySelector: (sel: string) => (sel === ".fit-control" ? control : null),
    };
    return { panBy, map: { getSize: () => ({ x: 372, y: 400 }), getContainer: () => container, panBy } };
  }

  it("caps the vertical clear so the incident anchor below a horizontally clear popup stays in the map", () => {
    const { map, panBy } = liveMap();
    clearControlColumn(map as never, popupAt(92, 53, 231));
    expect(panBy).toHaveBeenCalledTimes(1);
    const [[, y]] = panBy.mock.calls[0] as [[number, number]];
    // Popup bottom 284 moves by -y; it must leave GEOMETRY_CONTEXT_PX of map below it.
    expect(284 - y).toBeLessThanOrEqual(517 - GEOMETRY_CONTEXT_PX);
    // Room for the lower half of a polygon and its boundary, not only a marker.
    expect(GEOMETRY_CONTEXT_PX).toBeGreaterThanOrEqual(140);
  });

  it("does not cap the clear when the popup overlaps the control column horizontally", () => {
    const { map, panBy } = liveMap();
    const popup = { getElement: () => ({ getBoundingClientRect: () => ({ left: 60, right: 280, top: 53, bottom: 284 }) }) as unknown as HTMLElement };
    clearControlColumn(map as never, popup);
    // Horizontal clear first (79 - 60 = 19), then the full vertical clear 222 + 12 - 53.
    expect(panBy).toHaveBeenCalledWith([0, -(222 + 12 - 53)], { animate: false });
    expect(panBy).toHaveBeenLastCalledWith([0, -(222 + 12 - 53)], { animate: false });
  });
});

describe("popup stays below the top-right incident badge (#116 Gate 2)", () => {
  // Live 390px touch capture: the capped clear left the popup top at map top + 12,
  // so its 44px close target sat under the count badge (z-index 800).
  function mapWithBadge(badge: { left: number; right: number; top: number; bottom: number } | null) {
    const panBy = vi.fn();
    const control = { getBoundingClientRect: () => ({ left: 19, right: 67, top: 190, bottom: 222 }) };
    const wrapper = { querySelector: (sel: string) => (sel === ".badge-top-right" && badge ? { getBoundingClientRect: () => badge } : null) };
    const container = {
      parentElement: wrapper,
      getBoundingClientRect: () => ({ left: 13, top: 117, right: 377, bottom: 517 }),
      querySelector: (sel: string) => (sel === ".fit-control" ? control : null),
    };
    return { panBy, map: { getSize: () => ({ x: 364, y: 400 }), getContainer: () => container, panBy } };
  }
  const tallPopup = { getElement: () => ({ getBoundingClientRect: () => ({ left: 92, right: 367, top: 60, bottom: 312 }) }) as unknown as HTMLElement };

  it("keeps the popup top below an overlapping top-right badge", () => {
    const { map, panBy } = mapWithBadge({ left: 345, right: 369, top: 125, bottom: 149 });
    clearControlColumn(map as never, tallPopup);
    const [[, y]] = panBy.mock.calls[0] as [[number, number]];
    expect(60 - y).toBeGreaterThanOrEqual(149 + 8);
  });

  it("uses the map top edge when there is no top-right badge", () => {
    const { map, panBy } = mapWithBadge(null);
    clearControlColumn(map as never, tallPopup);
    const [[, y]] = panBy.mock.calls[0] as [[number, number]];
    expect(60 - y).toBe(117 + 12);
  });
});

describe("320px popup beside an expanded Fit all control (#135)", () => {
  // Live 320px FR capture: map 8..302 (294px), expanded Fit all right edge 202.
  function frMap(suppressed: boolean) {
    const control = { getBoundingClientRect: () => ({ left: 19, right: 202, top: 190, bottom: 222 }) };
    const container = {
      classList: { contains: (c: string) => suppressed && c === "fit-control-suppressed" },
      getBoundingClientRect: () => ({ left: 8, top: 117, right: 302, bottom: 517 }),
      querySelector: (sel: string) => (sel === ".fit-control" ? control : null),
    };
    return { getSize: () => ({ x: 294, y: 400 }), getContainer: () => container, panBy: vi.fn() };
  }

  it("reports that the control leaves too little width for a readable popup", () => {
    expect(fitControlCrowdsPopup(frMap(false) as never)).toBe(true);
    expect(fitControlCrowdsPopup(mapAt(390).map as never)).toBe(false);
  });

  it("sizes the popup against the zoom column once Fit all is hidden", () => {
    const options = popupAutoPanOptions(frMap(true) as never);
    expect(options.maxWidth).toBeGreaterThanOrEqual(140);
    // 26px chrome + 79px column clearance + 8px right gap stay inside the 294px map.
    expect(options.maxWidth! + 26 + 67 + 12 + 8).toBeLessThanOrEqual(294 + 8);
  });

  it("keeps the popup top inside the map when Fit all is hidden", () => {
    const map = frMap(true);
    clearControlColumn(map as never, popupAt(96, 40, 300));
    // Map top 117: popup top 40 must move to 117 + 12 (not below the hidden control at 222).
    expect(map.panBy).toHaveBeenCalledWith([0, -(117 + 12 - 40)], { animate: false });
  });
});

describe("autopan left padding follows the Fit all width (#129)", () => {
  const rect = (left: number, right: number) => ({ getBoundingClientRect: () => ({ left, right }) });
  const mapWith = (width: number, controlRight: number) => ({
    getSize: () => ({ x: width }),
    getContainer: () => ({
      ...rect(100, 100 + width),
      classList: { contains: () => false },
      querySelector: () => rect(110, controlRight),
    }) as unknown as HTMLElement,
    panBy: () => {},
  });

  it("clears a control wider than the zoom column on a wide map", () => {
    const options: Record<string, unknown> = {};
    refreshPopupSize(mapWith(500, 198), { options, update: () => {} });
    expect(options.autoPanPaddingTopLeft).toEqual([110, 16]);
  });
  it("keeps the zoom column padding when the control is narrow", () => {
    expect(popupAutoPanOptions(mapWith(500, 140)).autoPanPaddingTopLeft).toEqual([79, 16]);
  });
});
