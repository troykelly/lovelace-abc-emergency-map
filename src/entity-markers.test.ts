import { describe, expect, it } from "vitest";
import { extractEntityMarkerData } from "./entity-markers";
import type { HassEntity } from "home-assistant-js-websocket";

function state(domain: string, entityState: string, latitude = -33.86, longitude = 151.2): HassEntity {
  return {
    entity_id: `${domain}.sample`,
    state: entityState,
    last_changed: "2026-12-04T00:00:00Z",
    last_updated: "2026-12-04T00:00:00Z",
    context: { id: "ctx", user_id: null, parent_id: null },
    attributes: { latitude, longitude, friendly_name: "Sample" },
  };
}

describe("geo_location marker availability", () => {
  it.each(["unavailable", "unknown"]) (
    "does not render retained coordinates when geo_location is %s",
    (entityState) => {
      expect(extractEntityMarkerData("geo_location.sample", state("geo_location", entityState))).toBeNull();
    }
  );

  it("renders an available geo_location with valid coordinates", () => {
    expect(extractEntityMarkerData("geo_location.sample", state("geo_location", "active"))).toMatchObject({
      entityId: "geo_location.sample",
      latitude: -33.86,
      longitude: 151.2,
    });
  });

  it("preserves existing person and device_tracker behavior when state is unavailable", () => {
    expect(extractEntityMarkerData("person.sample", state("person", "unavailable"))).not.toBeNull();
    expect(extractEntityMarkerData("device_tracker.sample", state("device_tracker", "unavailable"))).not.toBeNull();
  });
});
