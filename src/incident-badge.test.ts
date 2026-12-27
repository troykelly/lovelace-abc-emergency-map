/**
 * Regression tests for #128: the incident badge counts unique incidents, and
 * "new" applies only to incidents that appear after the first render.
 */

import { describe, it, expect } from "vitest";
import { IncidentBadgeTracker } from "./incident-badge";
import { NEW_INCIDENT_THRESHOLD_MS } from "./types";

describe("IncidentBadgeTracker (#128)", () => {
  it("counts unique incident ids", () => {
    const tracker = new IncidentBadgeTracker(() => 0);
    const state = tracker.update(["geo_location.a", "geo_location.b", "geo_location.a"]);
    expect(state.count).toBe(2);
  });

  it("does not mark incidents present at first render as new", () => {
    let now = 1_000_000;
    const tracker = new IncidentBadgeTracker(() => now);
    const first = tracker.update(["geo_location.a", "geo_location.b"]);
    expect(first.count).toBe(2);
    expect(first.newCount).toBe(0);

    // Still inside the window, and still no new incidents.
    now += 1000;
    expect(tracker.update(["geo_location.a", "geo_location.b"]).newCount).toBe(0);
  });

  it("marks only incidents that appear after the first render as new", () => {
    let now = 1_000_000;
    const tracker = new IncidentBadgeTracker(() => now);
    tracker.update(["geo_location.a"]);

    now += 1000;
    const state = tracker.update(["geo_location.a", "geo_location.c"]);
    expect(state.count).toBe(2);
    expect(state.newCount).toBe(1);
  });

  it("stops marking an incident as new after the threshold", () => {
    let now = 1_000_000;
    const tracker = new IncidentBadgeTracker(() => now);
    tracker.update(["geo_location.a"]);

    now += 1000;
    expect(tracker.update(["geo_location.a", "geo_location.c"]).newCount).toBe(1);

    now += NEW_INCIDENT_THRESHOLD_MS + 1;
    expect(tracker.update(["geo_location.a", "geo_location.c"]).newCount).toBe(0);
  });

  it("drops removed incidents from the count and from new", () => {
    let now = 1_000_000;
    const tracker = new IncidentBadgeTracker(() => now);
    tracker.update(["geo_location.a"]);

    now += 1000;
    tracker.update(["geo_location.a", "geo_location.c"]);
    const state = tracker.update(["geo_location.a"]);
    expect(state.count).toBe(1);
    expect(state.newCount).toBe(0);
  });

  it("does not treat a reconnect with the same incidents as new", () => {
    let now = 1_000_000;
    const tracker = new IncidentBadgeTracker(() => now);
    tracker.update(["geo_location.a", "geo_location.b"]);

    now += 1000;
    // An update with an empty list (for example during a reconnect) is not
    // a new feed, so the same incidents afterwards are still not new.
    tracker.update([]);
    now += 1000;
    expect(tracker.update(["geo_location.a", "geo_location.b"]).newCount).toBe(0);
  });
});

import { badgeLabel, resolveBadgePosition } from "./incident-badge";

describe("badge view helpers (#128)", () => {
  it("shows the localized marker count without a new suffix when nothing is new", () => {
    expect(badgeLabel({ count: 3, newCount: 0 }, true)).toEqual({ count: "3", newText: null });
    expect(badgeLabel({ count: 3, newCount: 0 }, true, { language: "fr" } as never)).toEqual({ count: "3 repères affichés", newText: null });
    expect(badgeLabel({ count: 1, newCount: 0 }, true, { language: "fr" } as never).count).toBe("1 repère affiché");
  });

  it("shows the new suffix only when there are new incidents and it is enabled", () => {
    expect(badgeLabel({ count: 3, newCount: 2 }, true)).toEqual({ count: "3", newText: "+2 new" });
    expect(badgeLabel({ count: 3, newCount: 2 }, false)).toEqual({ count: "3", newText: null });
  });

  it("falls back to top-right for an unknown position", () => {
    expect(resolveBadgePosition(undefined)).toBe("top-right");
    expect(resolveBadgePosition("middle")).toBe("top-right");
    expect(resolveBadgePosition("bottom-left")).toBe("bottom-left");
  });
});
