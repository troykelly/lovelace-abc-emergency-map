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

describe("HistoryTrailManager batching and late results (#119)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const START = new Date("2026-12-04T00:00:00Z");

  function rowsAt(lat: number) {
    const t = START.getTime() / 1000;
    return [
      { lu: t + 60, a: { latitude: lat, longitude: 151.0 } },
      { lu: t + 120, a: { latitude: lat + 0.01, longitude: 151.0 } },
    ];
  }

  function setup(overrides: Partial<ABCEmergencyMapCardConfig> = {}) {
    const layers: Array<{ points: unknown; removed: () => void }> = [];
    vi.stubGlobal("L", {
      polyline: (points: unknown) => {
        const layer = {
          points,
          removed: vi.fn(),
          addTo: () => layer,
          remove: () => layer.removed(),
        };
        layers.push(layer);
        return layer;
      },
    });
    const config: ABCEmergencyMapCardConfig = {
      type: "custom:abc-emergency-map-card",
      show_history: true,
      hours_to_show: 24,
      ...overrides,
    };
    const manager = new HistoryTrailManager({} as LeafletMap, config);
    // Each call stays pending until the test resolves it.
    const pending: Array<{
      ids: string[];
      resolve: (value: Record<string, unknown[]>) => void;
    }> = [];
    const callWS = vi.fn(
      (msg: { entity_ids: string[] }) =>
        new Promise<Record<string, unknown[]>>((resolve) => {
          pending.push({ ids: msg.entity_ids, resolve });
        }),
    );
    const hass = { callWS } as unknown as HomeAssistant;
    return { manager, config, layers, callWS, hass, pending };
  }

  async function answerAll(
    pending: Array<{
      ids: string[];
      resolve: (value: Record<string, unknown[]>) => void;
    }>,
    lat = -30,
  ) {
    for (const call of pending.splice(0)) {
      const body: Record<string, unknown[]> = {};
      for (const id of call.ids) body[id] = rowsAt(lat);
      call.resolve(body);
    }
    await flush();
  }

  async function flush() {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `person.t${String(i).padStart(2, "0")}`);

  it("batches 20 trackers into 2 requests and does not refetch on unrelated churn", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { manager, callWS, hass, pending } = setup();
    const all = ids(20);

    const first = manager.updateTrails(hass, all);
    expect(callWS).toHaveBeenCalledTimes(1);
    expect(pending[0].ids).toHaveLength(10);
    await answerAll(pending);
    await answerAll(pending); // second batch
    await first;
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(pending).toHaveLength(0);
    expect(manager.trailCount).toBe(20);

    // Unrelated hass state churn with the same selection: no new requests.
    for (let i = 0; i < 50; i++) {
      vi.setSystemTime(START.getTime() + (i + 1) * 1000);
      await manager.updateTrails(hass, all);
    }
    expect(callWS).toHaveBeenCalledTimes(2);
    manager.destroy();
  });

  it("requests batches of at most HISTORY_BATCH_SIZE entities", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { manager, callWS, hass, pending } = setup();
    const done = manager.updateTrails(hass, ids(25));
    await answerAll(pending);
    await answerAll(pending);
    await answerAll(pending);
    await done;
    const sizes = callWS.mock.calls.map(
      (c) => (c[0] as { entity_ids: string[] }).entity_ids.length,
    );
    expect(sizes).toEqual([10, 10, 5]);
    manager.destroy();
  });

  it("discards deferred responses after history is disabled, selection changes and detach", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { manager, config, layers, hass, pending } = setup();
    const oldIds = ids(2);

    const stale = manager.updateTrails(hass, oldIds);
    // Disable history while the request is still in flight.
    config.show_history = false;
    manager.updateConfig(config);
    await manager.updateTrails(hass, oldIds);
    await answerAll(pending);
    await stale;
    expect(layers).toHaveLength(0);
    expect(manager.getTrailPositions()).toEqual([]);

    // Re-enable with new IDs, then change the selection while in flight.
    config.show_history = true;
    manager.updateConfig(config);
    vi.setSystemTime(START.getTime() + 10_000);
    const first = manager.updateTrails(hass, ["person.old"]);
    vi.setSystemTime(START.getTime() + 20_000);
    const second = manager.updateTrails(hass, ["person.new"]);
    await answerAll(pending, -10); // answers both calls; old one must be discarded
    await Promise.all([first, second]);
    const drawn = manager.getTrailPositions().map((p) => p[0]);
    expect(drawn.every((lat) => lat === -10 || lat === -9.99)).toBe(true);
    expect(manager.trailCount).toBe(1);

    // Detach while a request for the new selection is in flight.
    vi.setSystemTime(START.getTime() + 30_000);
    const late = manager.updateTrails(hass, ["person.other"]);
    manager.destroy();
    const layersBeforeLate = layers.length;
    await answerAll(pending, -50);
    await late;
    expect(layers).toHaveLength(layersBeforeLate);
    expect(manager.getTrailPositions()).toEqual([]);
    expect(manager.trailCount).toBe(0);
  });

  it("discards an in-flight response for the old selection when it changes inside the debounce window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { manager, layers, callWS, hass, pending } = setup();

    // Fetch entity set A; its response stays pending.
    const first = manager.updateTrails(hass, ["person.a"]);
    expect(callWS).toHaveBeenCalledTimes(1);

    // Change to set B inside the 5 s debounce window (no fetch starts yet).
    vi.setSystemTime(START.getTime() + 1_000);
    const second = manager.updateTrails(hass, ["person.b"]);
    expect(callWS).toHaveBeenCalledTimes(1);

    // A's response resolves late: it must not draw layers or write cache.
    await answerAll(pending, -20);
    await first;
    expect(layers).toHaveLength(0);
    expect(manager.getTrailPositions()).toEqual([]);
    expect(manager.trailCount).toBe(0);

    // Advance past the debounce: B is fetched and rendered.
    vi.setSystemTime(START.getTime() + 6_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await second;
    expect(callWS).toHaveBeenCalledTimes(2);
    expect((callWS.mock.calls[1][0] as { entity_ids: string[] }).entity_ids).toEqual(["person.b"]);
    await answerAll(pending, -30);
    expect(manager.trailCount).toBe(1);
    expect(manager.getTrailPositions().every((p) => p[0] === -30 || p[0] === -29.99)).toBe(true);
    manager.destroy();
  });

  it("evicts removed IDs from polylines and cached positions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { manager, layers, hass, pending } = setup();
    const all = ids(20);

    const first = manager.updateTrails(hass, all);
    await answerAll(pending, -30);
    await answerAll(pending, -30);
    await first;
    expect(manager.getTrailPositions()).toHaveLength(40);

    vi.setSystemTime(START.getTime() + 10_000);
    const next = manager.updateTrails(hass, all.slice(0, 5));
    await answerAll(pending, -30);
    await next;
    expect(manager.trailCount).toBe(5);
    expect(manager.getTrailPositions()).toHaveLength(10);
    // 20 initial layers + 5 rebuilt layers. Removed = 15 evicted + 5 replaced.
    // Live = the 5 rebuilt layers only.
    const isRemoved = (l: { removed: unknown }) =>
      (l.removed as unknown as { mock: { calls: unknown[] } }).mock.calls.length > 0;
    expect(layers).toHaveLength(25);
    expect(layers.filter(isRemoved)).toHaveLength(20);
    expect(layers.filter((l) => !isRemoved(l))).toHaveLength(5);
    manager.destroy();
  });
});
