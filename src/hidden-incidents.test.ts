import { describe, expect, it } from "vitest";
import { areaSizeAtZoom0, countSuffix, hiddenText, shownText, toggleAction, withoutVisibleArea } from "./hidden-incidents";

const square = (lng: number, lat: number, size: number) => [[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]];
const fr = { language: "fr" } as never;

describe("incidents without a visible area (#357)", () => {
  it("measures the larger side in map pixels", () => {
    // 360 degrees are 256 px at zoom 0.
    expect(areaSizeAtZoom0({ type: "Polygon", coordinates: [[[0, 0], [36, 0], [36, 1], [0, 1], [0, 0]]] })).toBeCloseTo(25.6, 5);
  });

  it("uses the largest part, not the distance between small parts", () => {
    const parts = { type: "MultiPolygon", coordinates: [[square(100, 0, 0.1)], [square(150, 0, 0.2)]] };
    expect(areaSizeAtZoom0(parts)).toBeLessThan(0.2);
  });

  it("counts an area as visible from 12 px, and an incident with no area as hidden", () => {
    const incidents = [
      { id: "point", position: [0, 0] as [number, number], areaSize: 0 },
      { id: "area", position: [0, 0] as [number, number], areaSize: 0.75 },
    ];
    expect(withoutVisibleArea(incidents, 3.9).map((i) => i.id)).toEqual(["point", "area"]);
    expect(withoutVisibleArea(incidents, 4).map((i) => i.id)).toEqual(["point"]);
  });

  it("has correct singular and plural texts in both languages", () => {
    expect(hiddenText(1)).toBe("1\u00a0incident hidden at this\u00a0zoom");
    expect(hiddenText(4)).toBe("4\u00a0incidents hidden at this\u00a0zoom");
    expect(hiddenText(0)).toBe("No incidents hidden at this\u00a0zoom");
    expect(hiddenText(1, fr)).toBe("1\u00a0incident masqué à ce niveau de\u00a0zoom");
    expect(hiddenText(4, fr)).toBe("4\u00a0incidents masqués à ce niveau de\u00a0zoom");
    expect(hiddenText(0, fr)).toBe("Aucun incident masqué à ce niveau de\u00a0zoom");
    expect([1, 4].map((n) => countSuffix(n, true))).toEqual(["shown at every\u00a0zoom", "shown at every\u00a0zoom"]);
    expect([1, 4].map((n) => countSuffix(n, true, fr))).toEqual(["affiché à tous les niveaux de\u00a0zoom", "affichés à tous les niveaux de\u00a0zoom"]);
    expect(shownText(2)).toBe("2\u00a0incidents now shown on the map");
    expect([1, 2].map((n) => shownText(n, fr))).toEqual(["1\u00a0incident désormais affiché sur la carte", "2\u00a0incidents désormais affichés sur la carte"]);
  });

  it("names the button after its visible label", () => {
    for (const locale of [undefined, fr]) for (const count of [1, 4]) for (const shown of [true, false]) for (const busy of [true, false]) {
      const { label, name } = toggleAction(count, shown, busy, locale);
      expect(name.startsWith(label)).toBe(true);
    }
    expect(toggleAction(4, true, false)).toEqual({ label: "Hide", name: "Hide these 4\u00a0incidents again" });
    expect(toggleAction(1, true, false, fr)).toEqual({ label: "Masquer", name: "Masquer de nouveau cet incident" });
  });
});
