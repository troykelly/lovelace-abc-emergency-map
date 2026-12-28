/**
 * PR #312 repair (#129): one owner for popup placement (F1) and no marker-focus
 * pan under an open popup (F2).
 */
import { describe, expect, it, vi } from "vitest";
import { clearControlColumn, popupAutoPanOptions, refreshPopupSize, panOnMarkerFocus, POPUP_OPEN_CLASS } from "./control-clearance";

type Box = { left: number; top: number; width: number; height: number };

/** A 498x300 map (the live 1440px Sections card) whose pans move the popup. */
function liveWide(popup: Box, width = 498, controlRight = 97.33) {
  const rect = (b: Box) => ({ left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height, width: b.width, height: b.height });
  const control = { getBoundingClientRect: () => rect({ left: 11, top: 86, width: controlRight - 11, height: 46 }) };
  const attribution = { getBoundingClientRect: () => rect({ left: 170, top: 284, width: width - 170, height: 16 }) };
  const container = {
    getBoundingClientRect: () => rect({ left: 0, top: 0, width, height: 300 }),
    querySelector: (s: string) => (s === ".fit-control" ? control : s === ".leaflet-control-attribution" ? attribution : null),
    classList: { contains: () => false },
  };
  const panBy = vi.fn(([x, y]: [number, number]) => { popup.left -= x; popup.top -= y; });
  const on = vi.fn();
  const map = { getSize: () => ({ x: width, y: 300 }), getContainer: () => container, panBy, on, off: vi.fn() };
  const layer = { getElement: () => ({ getBoundingClientRect: () => rect(popup) }) as unknown as HTMLElement };
  return { map, layer, panBy, on, popup };
}

describe("one placement owner (#129 F1)", () => {
  it("turns Leaflet autoPan off at every width", () => {
    expect(popupAutoPanOptions(liveWide({ left: 0, top: 0, width: 1, height: 1 }).map as never).autoPan).toBe(false);
  });

  it("places a wide-map popup opened near the top with one pan, fully above the attribution", () => {
    const { map, layer, panBy, on, popup } = liveWide({ left: 30, top: -154, width: 285, height: 213 });
    clearControlColumn(map as never, layer);
    expect(panBy).toHaveBeenCalledTimes(1);
    expect(on).not.toHaveBeenCalled();
    expect(popup.left).toBeGreaterThanOrEqual(97.33 + 12 - 1);
    expect(popup.top).toBeGreaterThanOrEqual(12);
    expect(popup.top + popup.height).toBeLessThanOrEqual(284 - 8);
  });

  it("does not push a sub-pixel-clear popup under the fit control off the map", () => {
    const { map, layer, popup } = liveWide({ left: 109, top: 12, width: 285, height: 213 });
    clearControlColumn(map as never, layer);
    expect(popup.top + popup.height).toBeLessThanOrEqual(276);
  });

  it("brings a popup below the map back above the attribution", () => {
    const { map, layer, popup } = liveWide({ left: 120, top: 200, width: 285, height: 213 });
    clearControlColumn(map as never, layer);
    expect(popup.top + popup.height).toBeLessThanOrEqual(276);
    expect(popup.top).toBeGreaterThanOrEqual(12);
  });

  it("brings a wide-map popup back inside the right edge", () => {
    const { map, layer, popup } = liveWide({ left: 300, top: 20, width: 285, height: 213 });
    clearControlColumn(map as never, layer);
    expect(popup.left + popup.width).toBeLessThanOrEqual(490);
  });

  it("keeps the chosen camera on resize when the popup is already safe", () => {
    const { map, layer, panBy } = liveWide({ left: 120, top: 14, width: 285, height: 130 });
    clearControlColumn(map as never, layer, { minimal: true });
    expect(panBy).not.toHaveBeenCalled();
  });
});

describe("scroll and focus survive a re-place (#129)", () => {
  it("rebuilds the popup only when its width changes", () => {
    const { map } = liveWide({ left: 0, top: 0, width: 1, height: 1 });
    const popup = { options: { maxWidth: 260, minWidth: 200 }, update: vi.fn() };
    refreshPopupSize(map as never, popup);
    expect(popup.update).not.toHaveBeenCalled();
  });

  it("keeps scroll position and focus when a new width rebuilds the popup", () => {
    const { map } = liveWide({ left: 0, top: 0, width: 1, height: 1 });
    const root = document.createElement("div");
    const region = document.createElement("div");
    region.className = "incident-popup-scroll";
    region.tabIndex = 0;
    root.appendChild(region);
    document.body.appendChild(root);
    region.focus();
    region.scrollTop = 40;
    // Leaflet's update() takes the content out and puts it back.
    const update = () => { region.remove(); region.scrollTop = 0; root.appendChild(region); };
    const popup = { options: { maxWidth: 200, minWidth: 200 }, update, getElement: () => root };
    refreshPopupSize(map as never, popup);
    expect(document.activeElement).toBe(region);
    expect(region.scrollTop).toBe(40);
    root.remove();
  });
});

describe("popup taller than the free height (#129)", () => {
  it("shortens the scroll region so the popup clears the attribution", () => {
    const { map } = liveWide({ left: 120, top: 20, width: 200, height: 300 });
    const region = document.createElement("div");
    Object.defineProperty(region, "clientHeight", { value: 200 });
    const box = () => {
      const height = 100 + (parseInt(region.style.maxHeight, 10) || 200);
      return { left: 120, right: 320, top: 320 - height, bottom: 320, width: 200, height };
    };
    const popup = { getElement: () => ({ getBoundingClientRect: box, querySelector: () => region }) as unknown as HTMLElement };
    clearControlColumn(map as never, popup);
    // Free height: attribution top 284 - 8, less the map top gap 12.
    expect(box().height).toBeLessThanOrEqual(284 - 8 - 12);
  });
});

describe("marker focus pan (#129 F2)", () => {
  function setup(open: boolean) {
    const container = document.createElement("div");
    if (open) container.classList.add(POPUP_OPEN_CLASS);
    const icon = document.createElement("div");
    const panInside = vi.fn();
    const marker = {
      getElement: () => icon,
      getLatLng: () => ({ lat: 1, lng: 2 }),
      options: { icon: { options: { iconSize: [44, 44], iconAnchor: [22, 22] } } },
    };
    panOnMarkerFocus({ getContainer: () => container, panInside } as never, marker as never);
    panOnMarkerFocus({ getContainer: () => container, panInside } as never, marker as never);
    icon.dispatchEvent(new Event("focus"));
    return panInside;
  }

  it("pans a focused marker into view once when no popup is open", () => {
    const panInside = setup(false);
    expect(panInside).toHaveBeenCalledTimes(1);
    expect(panInside).toHaveBeenCalledWith({ lat: 1, lng: 2 }, { paddingTopLeft: [32, 32], paddingBottomRight: [32, 32], animate: false });
  });

  it("does not move the map under an open popup", () => {
    expect(setup(true)).not.toHaveBeenCalled();
  });
});
