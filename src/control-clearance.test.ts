import { describe, expect, it, vi, afterEach } from "vitest";
import {
  clearControlColumn,
  popupAutoPanOptions,
  NARROW_MAP_WIDTH_PX,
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

function popupAt(left: number, top: number) {
  return {
    getElement: () =>
      ({ getBoundingClientRect: () => ({ left, right: left + 220, top, bottom: top + 180 }) }) as unknown as HTMLElement,
  };
}

describe("popupAutoPanOptions (#202)", () => {
  it("turns popup autoPan off at narrow width", () => {
    const { map } = mapAt(390);
    expect(popupAutoPanOptions(map as never).autoPan).toBe(false);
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
