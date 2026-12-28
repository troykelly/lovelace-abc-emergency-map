import { describe, expect, it } from "vitest";
import type { HassEntity } from "home-assistant-js-websocket";
import { clearOf, IncidentChangeTracker, visibleInterior } from "./incident-change-status";

const incident = (id: string, attributes: Record<string, unknown> = {}, overrides = {}) => ({
  entity_id: `geo_location.${id}`, state: "12", attributes, ...overrides,
} as HassEntity);

describe("incident change status", () => {
  it.each(["agency", "external_link", "link", "url"])("detects a popup-only %s change", (field) => {
    const tracker = new IncidentChangeTracker();
    const value = field === "agency" ? "Service" : "https://example.org/incident";
    tracker.update([incident("a", { [field]: value })], 0, 20);
    tracker.update([incident("a", { [field]: `${value}2` })], 5, 20);
    expect(tracker.active.get("geo_location.a")).toMatchObject({ kind: "updated", until: 25 });
  });

  it("ignores a link alias when the popup uses the primary link", () => {
    const tracker = new IncidentChangeTracker();
    const a = { external_link: "https://example.org/main" };
    tracker.update([incident("a", a)], 0, 20);
    tracker.update([incident("a", { ...a, link: "https://example.org/old" })], 5, 20);
    expect(tracker.active.size).toBe(0);
  });

  it("seeds silently, detects source and area changes, and expires without refresh", () => {
    const tracker = new IncidentChangeTracker();
    const a = incident("a", { updated: "a", alert_level: "extreme" });
    const shape = (x: number) => ({ type: "Polygon", coordinates: [[[0, 0], [x, 0], [x, 2], [0, 0]]] });
    const b = incident("b", { geojson: {}, geometry: shape(1) });
    tracker.update([a, b], 0, 20);
    expect(tracker.active.size).toBe(0);
    const c = incident("c");
    tracker.update([incident("a", { ...a.attributes, updated: "b" }),
      incident("b", { geojson: {}, geometry: shape(2) }), c], 10, 20);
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

describe("visible warning-area status placement", () => {
  const view = { left: 0, top: 0, right: 600, bottom: 300 };
  const project = (lat: number, lng: number) => ({ x: lng, y: lat });
  const box = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];

  it("uses the clear component of two 110×90 islands ±140px from the bounds centre", () => {
    const shape = { type: "MultiPolygon", coordinates: [[box(105, 105, 110, 90)], [box(385, 105, 110, 90)]] };
    const control = { left: 100, top: 100, bottom: 200, right: 220 };
    expect(visibleInterior(shape, view, project, (x, y) => clearOf({ left: x - 45, top: y - 12, right: x + 45, bottom: y + 12 }, [control])))
      .toEqual([440, 150]);
  });

  it("clips an offscreen centre to the visible area and excludes holes", () => {
    const shape = { type: "Polygon", coordinates: [box(-900, 50, 1300, 200), box(100, 70, 250, 160)] };
    expect(visibleInterior(shape, view, project, () => true)).toEqual([50, 150]);
    expect(visibleInterior(shape, { left: 150, right: 300, top: 90, bottom: 210 }, project, () => true)).toBeUndefined();
  });

  it("bounds projections and collision attempts without dropping hole rings", () => {
    const shape = { type: "MultiPolygon", coordinates: Array.from({ length: 500 }, () => [box(25, 25, 100, 100)]) };
    let trials = 0;
    expect(visibleInterior(shape, view, project, () => { trials++; return false; })).toBeUndefined();
    expect(trials).toBe(64);
    const many = { type: "Polygon", coordinates: [box(0, 0, 100, 100), Array(9000).fill([12, 34])] };
    expect(visibleInterior(many, view, project, () => true)).toBeUndefined();
  });
});
