import { describe, it, expect } from "vitest";
import { buildPlaces, clusterTargets, highestKnownLevel, pointInGeometry, type GroupItem } from "./marker-groups";

const item = (id: string, lat: number, lng: number, warning: boolean, level = "unknown"): GroupItem =>
  ({ id, lat, lng, warning, level, name: id }) as GroupItem;

describe("#134 places", () => {
  it("groups only identical warning coordinates and never counts a person", () => {
    const places = buildPlaces([
      item("a", -33, 150, true, "minor"),
      item("b", -33, 150, true, "extreme"),
      item("p", -33, 150, false),
      item("c", -33.00001, 150, true, "severe"),
    ]);
    expect(places.map((p) => [p.warning, p.items.map((i) => i.id)])).toEqual([
      [true, ["b", "a"]],
      [true, ["c"]],
      [false, ["p"]],
    ]);
  });

  it("names the highest known level and never ranks unknown as known", () => {
    expect(highestKnownLevel([item("a", 0, 0, true), item("b", 0, 0, true, "moderate")])).toBe("moderate");
    expect(highestKnownLevel([item("a", 0, 0, true)])).toBeUndefined();
  });
});

describe("#134 target collisions", () => {
  it("merges overlapping 24px targets transitively and leaves separate ones alone", () => {
    const clusters = clusterTargets([
      { key: "a", x: 100, y: 100 },
      { key: "b", x: 140, y: 100 },
      { key: "c", x: 120, y: 100 },
      { key: "d", x: 300, y: 100 },
    ]);
    expect(clusters.map((c) => c.keys)).toEqual([["a", "b", "c"], ["d"]]);
    expect(clusters[0]).toMatchObject({ left: 88, right: 152 });
  });

  it("never joins a point through the empty corner of a merged envelope", () => {
    const clusters = clusterTargets([{ key: "a", x: 100, y: 100 }, { key: "b", x: 122, y: 122 }, { key: "c", x: 130, y: 94 }]);
    expect(clusters.map((c) => c.keys)).toEqual([["a", "b"], ["c"]]);
  });

  it("merges diagonal rectangle overlap and keeps touching edges separate", () => {
    expect(clusterTargets([{ key: "a", x: 0, y: 0 }, { key: "b", x: 20, y: 20 }])).toHaveLength(1);
    expect(clusterTargets([{ key: "a", x: 0, y: 0 }, { key: "b", x: 24, y: 0 }])).toHaveLength(2);
  });
});

describe("#134 covered polygons", () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const hole = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  it("finds containment in Polygon and MultiPolygon, excluding holes", () => {
    expect(pointInGeometry(2, 2, { type: "Polygon", coordinates: [square, hole] })).toBe(true);
    expect(pointInGeometry(5, 5, { type: "Polygon", coordinates: [square, hole] })).toBe(false);
    expect(pointInGeometry(2, 2, { type: "MultiPolygon", coordinates: [[square]] })).toBe(true);
    expect(pointInGeometry(20, 2, { type: "Polygon", coordinates: [square] })).toBe(false);
    expect(pointInGeometry(2, 2, { type: "Point", coordinates: [2, 2] })).toBe(false);
  });
});
