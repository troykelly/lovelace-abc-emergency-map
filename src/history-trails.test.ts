import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeHistoryRows,
  MAX_GAP_MINUTES,
  splitByGaps,
  HistoryTrailManager,
} from "./history-trails";
import type { HomeAssistant } from "custom-card-helpers";
import type { Map as LeafletMap } from "leaflet";
import type { ABCEmergencyMapCardConfig } from "./types";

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

describe("HistoryTrailManager WebSocket integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function makeHarness() {
    const map = {} as LeafletMap;
    const addedLayers: Array<{ points: unknown; options: unknown }> = [];
    const remove = vi.fn();
    vi.stubGlobal("L", {
      polyline: (points: unknown, options: unknown) => {
        addedLayers.push({ points, options });
        return { addTo: () => ({ remove }) };
      },
    });
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      show_history: true,
      hours_to_show: 24,
    };
    const manager = new HistoryTrailManager(map, config);
    const callWS = vi.fn().mockResolvedValue({
      "person.walker": [
        { lu: 1764800100, a: { latitude: -33.8, longitude: 151.2 } },
        { lu: 1764800160, a: { latitude: -33.7, longitude: 151.3 } },
        { lu: 1764804000, a: { latitude: -33.6, longitude: 151.4 } },
        { lu: 1764804060, a: { latitude: -33.5, longitude: 151.5 } },
      ],
    });
    return {
      manager,
      addedLayers,
      remove,
      callWS,
      hass: { callWS } as unknown as HomeAssistant,
    };
  }

  it("fetches compact recorder rows and adds separate polylines across >30 minute gaps", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    const { manager, addedLayers, callWS, hass } = makeHarness();

    await manager.updateTrails(hass, ["person.walker"]);

    expect(callWS).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "history/history_during_period",
        entity_ids: ["person.walker"],
        minimal_response: false,
      }),
    );
    expect(addedLayers).toHaveLength(2);
    expect(addedLayers.map((layer) => layer.points)).toEqual([
      [
        [-33.8, 151.2],
        [-33.7, 151.3],
      ],
      [
        [-33.6, 151.4],
        [-33.5, 151.5],
      ],
    ]);
    expect(manager.trailCount).toBe(1);
    expect(manager.getTrailPositions()).toHaveLength(4);
    manager.destroy();
  });

  it("renders no path when history is missing or the WebSocket is unavailable", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    const { manager, addedLayers, callWS, hass } = makeHarness();
    callWS.mockResolvedValueOnce({});
    await manager.updateTrails(hass, ["person.walker"]);
    expect(addedLayers).toHaveLength(0);
    expect(manager.trailCount).toBe(0);
    expect(manager.getTrailPositions()).toEqual([]);

    manager.destroy();
    vi.setSystemTime(new Date("2026-12-04T00:01:00Z"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    callWS.mockRejectedValueOnce(new Error("Recorder is unavailable"));
    await manager.updateTrails(hass, ["person.walker"]);
    expect(addedLayers).toHaveLength(0);
    expect(manager.trailCount).toBe(0);
    expect(manager.getTrailPositions()).toEqual([]);
    manager.destroy();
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
