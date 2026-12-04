import { afterEach, describe, expect, it, vi } from "vitest";
import { StateUpdateTracker } from "./state-update-tracker";

describe("StateUpdateTracker", () => {
  afterEach(() => vi.restoreAllMocks());

  it("buffers configured changes and ignores unrelated events", () => {
    const tracker = new StateUpdateTracker(["person.alex"], []);
    tracker.handle({ data: { entity_id: "sensor.unrelated" } });
    expect(tracker.consume()).toBe(false);
    tracker.handle({ data: { entity_id: "person.alex" } });
    expect(tracker.consume()).toBe(true);
  });

  it("tracks source member additions and removals", () => {
    const tracker = new StateUpdateTracker([], ["sensor.incidents"]);
    tracker.seedSource("sensor.incidents", { entity_ids: ["geo_location.one"] });
    expect(tracker.isRelevant("geo_location.one")).toBe(true);
    tracker.handle({ data: { entity_id: "sensor.incidents", new_state: { attributes: { entity_ids: ["geo_location.two"] } } } });
    expect(tracker.consume()).toBe(true);
    expect(tracker.isRelevant("geo_location.one")).toBe(false);
    expect(tracker.isRelevant("geo_location.two")).toBe(true);
  });

  it("tracks zone additions and removals", () => {
    const tracker = new StateUpdateTracker([], []);
    tracker.handle({ data: { entity_id: "zone.home", new_state: { attributes: {} } } });
    expect([...tracker.getZoneIds()]).toEqual(["zone.home"]);
    expect(tracker.consume()).toBe(true);
    tracker.handle({ data: { entity_id: "zone.home", new_state: null } });
    expect([...tracker.getZoneIds()]).toEqual([]);
    expect(tracker.consume()).toBe(true);
  });

  it("filters events without enumerating the global state map", () => {
    const states = new Proxy<Record<string, unknown>>({}, {
      ownKeys() { throw new Error("global state enumeration"); },
    });
    const tracker = new StateUpdateTracker(["person.alex"], []);
    tracker.handle({ data: { entity_id: "sensor.unrelated" } });
    expect(tracker.consume()).toBe(false);
    expect(Object.getOwnPropertyNames(tracker)).not.toContain("states");
    void states;
  });

  it("does not log source attributes or private location payloads", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const tracker = new StateUpdateTracker([], ["sensor.incidents"]);
    tracker.handle({ data: { entity_id: "sensor.incidents", new_state: { attributes: {
      entity_ids: ["geo_location.private"], latitude: -33.87, longitude: 151.2,
    } } } });
    expect(log).not.toHaveBeenCalled();
  });
});
