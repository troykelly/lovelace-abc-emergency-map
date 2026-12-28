import { describe, expect, it } from "vitest";
import type { HassEntity } from "home-assistant-js-websocket";
import { clearOf, IncidentChangeTracker } from "./incident-change-status";

const incident = (id: string, attributes: Record<string, unknown> = {}, overrides = {}) => ({
  entity_id: `geo_location.${id}`, state: "12", attributes, ...overrides,
} as HassEntity);

describe("incident change status", () => {
  it("seeds silently, detects source and area changes, and expires without refresh", () => {
    const tracker = new IncidentChangeTracker();
    const a = incident("a", { updated: "a", alert_level: "extreme" });
    const b = incident("b", { geojson: { type: "Polygon", coordinates: [] } });
    tracker.update([a, b], 0, 20);
    expect(tracker.active.size).toBe(0);
    const c = incident("c");
    tracker.update([incident("a", { ...a.attributes, updated: "b" }),
      incident("b", { geometry: { type: "Polygon", coordinates: [[[1, 2]]] } }), c], 10, 20);
    expect([...tracker.active.values()].map(({kind, until}) => [kind, until])).toEqual([
      ["updated", 30], ["updated", 30], ["new", 30],
    ]);
    tracker.expire(29);
    expect(tracker.active.size).toBe(3);
    tracker.expire(30);
    expect(tracker.active.size).toBe(0);
  });

  it("ignores HA metadata churn, does not prolong a refresh, and clears a removed entity", () => {
    const tracker = new IncidentChangeTracker();
    const a = incident("a");
    tracker.update([a], 0, 20);
    const refresh = incident("a", {}, { state: "42", last_updated: "later" });
    tracker.update([refresh], 5, 20);
    expect(tracker.active.size).toBe(0);
    const b = incident("b");
    tracker.update([refresh, b], 10, 20);
    tracker.update([refresh, b], 22, 20);
    expect(tracker.active.get(b.entity_id)?.until).toBe(30);
    tracker.update([refresh], 23, 20);
    expect(tracker.active.size).toBe(0);
  });

  it("rejects occupied rectangles including the visual safety gap", () => {
    const pin = { left: 30, right: 50, top: 40, bottom: 60 };
    expect(clearOf({ left: 0, right: 29, top: 42, bottom: 59 }, [pin])).toBe(false);
    expect(clearOf({ left: 0, right: 26, top: 42, bottom: 59 }, [pin])).toBe(true);
  });
});
