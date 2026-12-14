import { describe, expect, it, vi } from "vitest";
import { keepPolygonContext } from "./polygon-context";

/**
 * Container-pixel stand-in for the live 390px coarse-pointer capture: map
 * 364x400 at page (13,117), count badge bottom at page 149, attribution top at
 * page 503 (container 386). "LatLng" is {lat: y, lng: x} in pre-pan pixels.
 */
function fixture(o: { width?: number; popupHeight?: number; controlRight?: number; controlBottom?: number; north?: number; south?: number; west?: number; east?: number } = {}) {
  const width = o.width ?? 364;
  const h = o.popupHeight ?? 212;
  const { north = 160, south = 394, west = 65, east = 299 } = o;
  const rect = (left: number, top: number, right: number, bottom: number) => ({ getBoundingClientRect: () => ({ left, top, right, bottom }) });
  const container = {
    ...rect(13, 117, 13 + width, 517),
    parentElement: { querySelector: (s: string) => (s === ".badge-top-right" ? rect(345, 125, 369, 149) : null) },
    querySelector: (s: string) => s === ".fit-control" && o.controlRight
      ? rect(23, 251, o.controlRight, o.controlBottom ?? 379)
      : (s === ".leaflet-control-attribution" ? rect(140, 503, 377, 517) : null),
  };
  const panBy = vi.fn();
  const setZoom = vi.fn();
  const map = {
    getSize: () => ({ x: width, y: 400 }),
    getContainer: () => container,
    panBy,
    setZoom,
    setView: setZoom,
    latLngToContainerPoint: (ll: { lat: number; lng: number }) => ({ x: ll.lng, y: ll.lat }),
    containerPointToLatLng: (p: [number, number]) => ({ lat: p[1], lng: p[0] }),
  };
  const popup = { setLatLng: vi.fn(), getElement: () => rect(92, 0, 367, h) as unknown as HTMLElement };
  const bounds = { getNorth: () => north, getSouth: () => south, getWest: () => west, getEast: () => east };
  const run = () => keepPolygonContext(map as never, popup as never, bounds);
  /** Layout after the pan and re-anchor. */
  const after = () => {
    const [dx, dy] = (panBy.mock.calls[0]?.[0] ?? [0, 0]) as [number, number];
    const anchor = popup.setLatLng.mock.calls[0]![0] as { lat: number; lng: number };
    const tip = anchor.lat - dy;
    return { bottom: south - dy, left: west - dx, right: east - dx, tip, popupTop: tip - 13 - h, popupX: anchor.lng - dx };
  };
  return { run, after, panBy, setZoom, popup };
}

describe("narrow coarse-pointer pan clamp keeps the polygon boundary (#116 Gate 2 round 4)", () => {
  it.each([160, 205, 260, 300])("popup height from %ipx: bottom edge 8px above attribution, popup below badge", (south) => {
    const f = fixture({ north: south - 234, south: south + 100 });
    expect(f.run()).toBe(true);
    const a = f.after();
    expect(a.bottom).toBeLessThanOrEqual(386 - 8);
    expect(a.popupTop).toBeGreaterThanOrEqual(40);
  });

  it("leaves about 100px of fill below the popup tip without changing zoom", () => {
    const f = fixture();
    f.run();
    const a = f.after();
    expect(a.bottom - a.tip).toBeGreaterThanOrEqual(100);
    expect(a.left).toBeGreaterThanOrEqual(8);
    expect(a.right).toBeLessThanOrEqual(364 - 8);
    expect(f.setZoom).not.toHaveBeenCalled();
  });

  it("pans down as well when the polygon sits too high, so fill shows below the tip", () => {
    const f = fixture({ north: 0, south: 234 });
    f.run();
    const a = f.after();
    expect(a.bottom - a.tip).toBeGreaterThanOrEqual(100);
    expect(a.bottom).toBeLessThanOrEqual(378);
  });

  it("keeps a small polygon whole below the tip, anchored on its top edge", () => {
    const f = fixture({ north: 100, south: 140 });
    f.run();
    const a = f.after();
    expect(a.bottom - a.tip).toBeCloseTo(40);
  });

  it("brings an off-screen side edge inside when the polygon is narrower than the map", () => {
    const f = fixture({ west: 200, east: 434 });
    f.run();
    expect(f.after().right).toBeLessThanOrEqual(356);
  });

  it("keeps the popup right of the control column", () => {
    const f = fixture({ west: 20, east: 120 });
    f.run();
    expect(f.after().popupX - 275 / 2).toBeGreaterThanOrEqual(79);
  });

  it("clears the expanded mobile Fit local control in scenario 12 (#94)", () => {
    const f = fixture({ popupHeight: 90, controlRight: 151, controlBottom: 379 });
    expect(f.run()).toBe(true);
    const a = f.after();
    expect(a.popupTop + 117).toBeGreaterThanOrEqual(379 + 12);
    expect(a.tip + 117).toBeLessThanOrEqual(503 - 8);
  });

  it("uses normal clearance if the control leaves no room for polygon context", () => {
    const f = fixture({ popupHeight: 212, controlRight: 151 });
    expect(f.run()).toBe(false);
    expect(f.panBy).not.toHaveBeenCalled();
  });

  it("does not chase the edges of a polygon too large for the map", () => {
    const f = fixture({ west: -200, east: 600 });
    expect(f.run()).toBe(false);
    expect(f.panBy).not.toHaveBeenCalled();
  });

  it("leaves wide maps and shapes without bounds alone", () => {
    const wide = fixture({ width: 1240 });
    expect(wide.run()).toBe(false);
    expect(wide.panBy).not.toHaveBeenCalled();
    expect(keepPolygonContext({} as never, wide.popup as never, undefined)).toBe(false);
  });
});
