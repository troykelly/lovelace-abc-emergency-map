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

  it("does not pan vertically at wide width", () => {
    const { map, panBy } = mapAt(1280, vi.fn(), 222);
    clearControlColumn(map as never, popupAt(120, 217));
    expect(panBy).not.toHaveBeenCalled();
  });

  it("does nothing when the popup element is missing", () => {
    const { map, panBy } = mapAt(390);
    clearControlColumn(map as never, { getElement: () => undefined });
    expect(panBy).not.toHaveBeenCalled();
  });
});
