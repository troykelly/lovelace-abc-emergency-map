import { describe, expect, it } from "vitest";
import {
  decodeHistoryRows,
  MAX_GAP_MINUTES,
  splitByGaps,
} from "./history-trails";

describe("decodeHistoryRows", () => {
  it("decodes Home Assistant compact recorder rows with seconds timestamps", () => {
    const points = decodeHistoryRows([
      { lu: 1764800100, a: { latitude: -33.9, longitude: 151.2 } },
      { lu: 1764800040, a: { latitude: -34.0, longitude: 151.0 } },
    ]);
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual({
      timestamp: new Date(1764800040000),
      latitude: -34,
      longitude: 151,
    });
    expect(points[1]).toEqual({
      timestamp: new Date(1764800100000),
      latitude: -33.9,
      longitude: 151.2,
    });
  });

  it("keeps valid coordinates from attribute-only changes and filters invalid rows", () => {
    const points = decodeHistoryRows([
      { lu: 1764800100, a: { latitude: -33.8, longitude: 151.2 } },
      { lu: 1764800200, a: { latitude: 91, longitude: 151 } },
      { lu: 1764800300, a: { latitude: -33.7, longitude: "151.3" } },
      { lu: 1764800400, a: { latitude: -33.6, longitude: 151.4 } },
      null,
    ]);
    expect(points.map((point) => point.latitude)).toEqual([-33.8, -33.6]);
  });

  it("accepts expanded history rows and safely returns empty for unavailable data", () => {
    expect(
      decodeHistoryRows([
        {
          last_changed: "2026-12-04T00:00:00Z",
          attributes: { latitude: 0, longitude: 0 },
        },
      ]),
    ).toHaveLength(1);
    expect(decodeHistoryRows(undefined)).toEqual([]);
  });
});

describe("history trail segmentation", () => {
  it("creates a trail from two recorder coordinate changes without crossing gaps", () => {
    const points = decodeHistoryRows([
      { lu: 1764800100, a: { latitude: -33.8, longitude: 151.2 } },
      { lu: 1764800160, a: { latitude: -33.7, longitude: 151.3 } },
      { lu: 1764804000, a: { latitude: -33.6, longitude: 151.4 } },
      { lu: 1764804060, a: { latitude: -33.5, longitude: 151.5 } },
    ]);
    const trails = splitByGaps(points, MAX_GAP_MINUTES);
    expect(trails).toHaveLength(2);
    expect(trails.map((segment) => segment.length)).toEqual([2, 2]);
  });
});
