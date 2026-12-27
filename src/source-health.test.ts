import { describe, expect, it } from "vitest";
import { describeSourceHealth, localizedSourceHealth } from "./source-health";
import type { ABCEmergencyMapCardConfig } from "./types";
import type { HomeAssistant } from "custom-card-helpers";

type State = { state: string; attributes: Record<string, unknown> };

function hassWith(states: Record<string, State>): HomeAssistant {
  return { states } as unknown as HomeAssistant;
}

const base: ABCEmergencyMapCardConfig = { type: "custom:abc-emergency-map-card" };

describe("describeSourceHealth (#121)", () => {
  it("localizes each card-owned French status without changing the upstream source name", () => {
    const locale = { language: "fr-FR" } as never;
    expect(localizedSourceHealth({ state: "not-configured", message: "No sources configured", problems: [] }, locale)).toBe("Aucune source configurée");
    expect(localizedSourceHealth({ state: "populated", message: "No source problems detected", problems: [] }, locale)).toBe("Aucun problème de source détecté");
    expect(localizedSourceHealth({ state: "partial", message: "No incidents reported by NSW Feed; source may be unavailable", problems: ["No incidents reported by NSW Feed; source may be unavailable"] }, locale)).toBe("Aucun incident signalé par NSW Feed\u00a0; la source peut être indisponible");
    expect(localizedSourceHealth({ state: "unavailable", message: "Source unavailable: geo_location.fire", problems: ["Source unavailable: geo_location.fire"] }, locale)).toBe("Source indisponible :\u00a0geo_location.fire");
    expect(localizedSourceHealth({ state: "unavailable", message: "1 incident unresolved", problems: ["1 incident unresolved"] }, locale)).toBe("1 incident non résolu");
  });
  it("falls back to the English health message in French when no problem lines are listed", () => {
    const locale = { language: "fr-FR" } as never;
    expect(localizedSourceHealth({ state: "partial", message: "Partial source note", problems: [] }, locale)).toBe("Partial source note");
    expect(localizedSourceHealth({ state: "unavailable", message: "Unavailable source note", problems: [] }, locale)).toBe("Unavailable source note");
  });
  it("reports no sources when none are configured", () => {
    const health = describeSourceHealth(hassWith({}), base, 0);
    expect(health.state).toBe("not-configured");
    expect(health.message).toBe("No sources configured");
  });

  it("reports a valid empty result as No incidents, not as a failure", () => {
    const hass = hassWith({
      "sensor.abc_fire": { state: "0", attributes: { entity_ids: [] } },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 0);
    expect(health.state).toBe("empty");
    expect(health.message).toBe("No incidents");
    expect(health.problems).toEqual([]);
  });

  it("names an unavailable configured source instead of saying No incidents", () => {
    const hass = hassWith({
      "sensor.abc_fire": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("Source unavailable: sensor.abc_fire");
    expect(health.problems).toEqual(["Source unavailable: sensor.abc_fire"]);
  });

  it("distinguishes a missing source (misconfiguration) from an unavailable one", () => {
    const health = describeSourceHealth(hassWith({}), { ...base, entities: ["geo_location.gone"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("Source not found: geo_location.gone");
  });

  it("does not claim No incidents when a source is down and nothing is shown", () => {
    const hass = hassWith({
      "sensor.a": { state: "0", attributes: { entity_ids: [] } },
      "sensor.b": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.a", "sensor.b"] },
      0
    );
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("Source unavailable: sensor.b");
  });

  it("reports incidents and a failing source together when some sources are healthy", () => {
    const hass = hassWith({
      "sensor.a": { state: "2", attributes: { entity_ids: ["geo_location.x"] } },
      "geo_location.x": { state: "4", attributes: { latitude: -33.7, longitude: 150.3 } },
      "sensor.b": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.a", "sensor.b"] },
      2
    );
    expect(health.state).toBe("partial");
    expect(health.message).toBe("Source unavailable: sensor.b");
  });

  it("reports a healthy populated result with a count", () => {
    const hass = hassWith({
      "geo_location.fire": { state: "12", attributes: { latitude: -33.7, longitude: 150.3 } },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["geo_location.fire"] }, 1);
    expect(health.state).toBe("populated");
    expect(health.message).toBe("No source problems detected");
  });

  it("keeps location data out of the status text", () => {
    const hass = hassWith({
      "sensor.b": { state: "unavailable", attributes: { latitude: -33.87, longitude: 151.2 } },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.b"] }, 0);
    expect(health.message).not.toMatch(/-?\d+\.\d+/);
  });
});

describe("describeSourceHealth geo_location and native sources (#121 repair)", () => {
  it("treats a geo_location state of unknown as populated, not failed (#196)", () => {
    const hass = hassWith({
      "geo_location.fire": {
        state: "unknown",
        attributes: { source: "ABC Emergency (New South Wales)", latitude: -33.7, longitude: 150.3 },
      },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["geo_location.fire"] }, 1);
    expect(health.state).toBe("populated");
    expect(health.message).toBe("No source problems detected");
    expect(health.problems).toEqual([]);
  });

  it("still treats an unknown sensor as failed", () => {
    const hass = hassWith({ "sensor.abc_fire": { state: "unknown", attributes: {} } });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("Source unavailable: sensor.abc_fire");
  });

  it("reports a configured native source name that matches no geo_location entity", () => {
    const hass = hassWith({
      "geo_location.fire": { state: "2", attributes: { source: "Other Feed", latitude: -33, longitude: 151 } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: ["Missing Feed"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.state).not.toBe("empty");
    expect(health.problems).toEqual(["No incidents reported by Missing Feed; source may be unavailable"]);
    expect(health.message).toBe("No incidents reported by Missing Feed; source may be unavailable");
  });

  it("reports unavailable, not No incidents, when every native match is unavailable and none is shown", () => {
    const hass = hassWith({
      "geo_location.a": { state: "unavailable", attributes: { source: "ABC Feed", latitude: -33, longitude: 151 } },
      "geo_location.b": { state: "unavailable", attributes: { source: "ABC Feed", latitude: -34, longitude: 150 } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: ["ABC Feed"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("Source unavailable: ABC Feed");
    expect(health.problems).toEqual(["Source unavailable: ABC Feed"]);
  });

  it("reports unresolved, not No incidents, when a native match has no coordinates and nothing is shown (#121 F3)", () => {
    const hass = hassWith({
      "geo_location.a": { state: "unknown", attributes: { source: "ABC Feed" } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: ["ABC Feed"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("1 incident unresolved");
    expect(health.message).not.toBe("No incidents");
  });

  it("reports partial, not populated, when a native source has one healthy and one unavailable incident (#121 F1)", () => {
    const hass = hassWith({
      "geo_location.ok": { state: "1", attributes: { source: "ABC Feed", latitude: -33, longitude: 151 } },
      "geo_location.down": { state: "unavailable", attributes: { source: "ABC Feed", latitude: -34, longitude: 150 } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: ["ABC Feed"] }, 1);
    expect(health.state).toBe("partial");
    expect(health.message).not.toBe("No source problems detected");
    expect(health.problems).toContain("Source unavailable: geo_location.down");
  });

  it("reports a populated native source with no problems", () => {
    const hass = hassWith({
      "geo_location.a": { state: "unknown", attributes: { source: "ABC Feed", latitude: -33, longitude: 151 } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: ["ABC Feed"] }, 1);
    expect(health.state).toBe("populated");
    expect(health.message).toBe("No source problems detected");
    expect(health.problems).toEqual([]);
  });

  it("recovers unavailable, then empty, then populated on the same source", () => {
    const config = { ...base, geo_location_sources: ["sensor.abc_fire"] };
    const down = hassWith({ "sensor.abc_fire": { state: "unavailable", attributes: {} } });
    const empty = hassWith({ "sensor.abc_fire": { state: "0", attributes: { entity_ids: [] } } });
    const up = hassWith({
      "sensor.abc_fire": { state: "1", attributes: { entity_ids: ["geo_location.a"] } },
      "geo_location.a": { state: "4", attributes: { latitude: -33.7, longitude: 150.3 } },
    });

    expect(describeSourceHealth(down, config, 0).state).toBe("unavailable");
    expect(describeSourceHealth(empty, config, 0).state).toBe("empty");
    expect(describeSourceHealth(up, config, 1).state).toBe("populated");
    expect(describeSourceHealth(down, config, 0).state).toBe("unavailable");
  });

  it("keeps the same result when one incident is listed by several configured sources", () => {
    const hass = hassWith({
      "geo_location.shared": {
        state: "12",
        attributes: { source: "ABC Emergency (New South Wales)", latitude: -33.7, longitude: 150.3 },
      },
      "sensor.legacy": { state: "1", attributes: { entity_ids: ["geo_location.shared"] } },
    });
    const config = {
      ...base,
      entities: ["geo_location.shared"],
      geo_location_sources: ["sensor.legacy"],
      native_geo_location_sources: ["ABC Emergency (New South Wales)"],
    };
    const health = describeSourceHealth(hass, config, 1);
    expect(health.state).toBe("populated");
    expect(health.message).toBe("No source problems detected");
    expect(health.problems).toEqual([]);
  });
});

describe("describeSourceHealth unresolved IDs (#121 review)", () => {
  it("does not say No incidents when a legacy sensor lists IDs that cannot be resolved", () => {
    const hass = hassWith({
      "sensor.abc_fire": {
        state: "3",
        attributes: { entity_ids: ["geo_location.a", "geo_location.b", "geo_location.c"] },
      },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("3 incidents unresolved");
    expect(health.message).not.toBe("No incidents");
  });

  it("reports partially unresolved IDs as partial with the resolved count", () => {
    const hass = hassWith({
      "sensor.abc_fire": {
        state: "2",
        attributes: { entity_ids: ["geo_location.a", "geo_location.b", "geo_location.gone"] },
      },
      "geo_location.a": { state: "5", attributes: { latitude: -33.7, longitude: 150.3 } },
      "geo_location.b": { state: "7", attributes: { latitude: -33.8, longitude: 150.4 } },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 2);
    expect(health.state).toBe("partial");
    expect(health.message).toBe("1 of 3 listed incidents unresolved");
  });

  it("counts a listed ID with no coordinates as unresolved", () => {
    const hass = hassWith({
      "sensor.abc_fire": { state: "1", attributes: { entity_ids: ["geo_location.nocoords"] } },
      "geo_location.nocoords": { state: "5", attributes: {} },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.abc_fire"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("1 incident unresolved");
  });
});

describe("describeSourceHealth review fixes (#121)", () => {
  it("A: counts one missing ID once when two sensors list it", () => {
    const hass = hassWith({
      "sensor.one": { state: "1", attributes: { entity_ids: ["geo_location.gone"] } },
      "sensor.two": { state: "1", attributes: { entity_ids: ["geo_location.gone"] } },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.one", "sensor.two"] },
      0
    );
    expect(health.message).toBe("1 incident unresolved");
  });

  it("B: reports a failed source alongside unresolved IDs, in the message and problems", () => {
    const hass = hassWith({
      "sensor.a": {
        state: "2",
        attributes: { entity_ids: ["geo_location.x", "geo_location.gone"] },
      },
      "geo_location.x": { state: "4", attributes: { latitude: -33.7, longitude: 150.3 } },
      "sensor.b": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.a", "sensor.b"] },
      1
    );
    expect(health.state).toBe("partial");
    expect(health.message).toContain("1 of 2 listed incidents unresolved");
    expect(health.message).toContain("Source unavailable: sensor.b");
    expect(health.problems).toContain("Source unavailable: sensor.b");
  });

  it("D: a native name with no current entities is not reported as misconfigured", () => {
    const health = describeSourceHealth(
      hassWith({}),
      { ...base, native_geo_location_sources: ["ABC Emergency (New South Wales)"] },
      0
    );
    expect(health.message).not.toMatch(/not found/i);
    expect(health.message).toMatch(/no incidents reported/i);
    expect(health.message).toMatch(/may be unavailable/i);
  });
});

describe("describeSourceHealth round three (#121)", () => {
  it("does not read an incompatible list sensor as empty", () => {
    const hass = hassWith({
      "sensor.highest_alert_level": { state: "3", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.highest_alert_level"] },
      0
    );
    expect(health.state).not.toBe("empty");
    expect(health.message).not.toBe("No incidents");
    expect(health.message).toBe("Source has no incident list: sensor.highest_alert_level");
  });

  it("reports not-configured when only person or device_tracker entities are set", () => {
    const hass = hassWith({
      "person.alex": { state: "home", attributes: { latitude: -33.7, longitude: 150.3 } },
      "device_tracker.phone": { state: "home", attributes: { latitude: -33.7, longitude: 150.3 } },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, entities: ["person.alex", "device_tracker.phone"] },
      0
    );
    expect(health.state).toBe("not-configured");
  });

  it("names every failed source, not only the first", () => {
    const hass = hassWith({
      "sensor.a": { state: "unavailable", attributes: {} },
      "sensor.b": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.a", "sensor.b"] },
      0
    );
    expect(health.problems).toEqual([
      "Source unavailable: sensor.a",
      "Source unavailable: sensor.b",
    ]);
    expect(health.message).toContain("sensor.a");
    expect(health.message).toContain("sensor.b");
  });
});

describe("describeSourceHealth round four (#121)", () => {
  it("F1: a person in unknown state is not a failed source", () => {
    const hass = hassWith({
      "person.a": { state: "unknown", attributes: {} },
      "sensor.quiet": { state: "0", attributes: { entity_ids: [] } },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, entities: ["person.a"], geo_location_sources: ["sensor.quiet"] },
      0
    );
    expect(health.message).toBe("No incidents");
    expect(health.problems).toEqual([]);
  });

  it("F2: a list sensor under entity is flagged, not read as incidents", () => {
    const hass = hassWith({
      "sensor.abc": { state: "1", attributes: { entity_ids: ["geo_location.a"] } },
      "geo_location.a": { state: "4", attributes: { latitude: -33.7, longitude: 150.3 } },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["sensor.abc"] }, 0);
    expect(health.state).not.toBe("empty");
    expect(health.problems).toContain("Not an incident entity: sensor.abc");
  });

  it("F3: an incident with no coordinates is unresolved, not No incidents", () => {
    const hass = hassWith({
      "geo_location.polygon_only": { state: "5", attributes: {} },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["geo_location.polygon_only"] }, 0);
    expect(health.state).toBe("unavailable");
    expect(health.message).toBe("1 incident unresolved");
  });
});

describe("describeSourceHealth native listed count (#121 round five)", () => {
  it("A: counts native matches in the listed total, so the ratio is consistent", () => {
    const src = "ABC Feed";
    const hass = hassWith({
      "geo_location.a": { state: "1", attributes: { source: src, latitude: -33.7, longitude: 150.3 } },
      "geo_location.b": { state: "2", attributes: { source: src, latitude: -33.8, longitude: 150.4 } },
      "geo_location.poly": { state: "3", attributes: { source: src } },
    });
    const health = describeSourceHealth(hass, { ...base, native_geo_location_sources: [src] }, 2);
    expect(health.state).toBe("partial");
    expect(health.message).toBe("1 of 3 listed incidents unresolved");
  });

  it("B: an entity listed directly and matched by a native source is counted once", () => {
    const src = "ABC Feed";
    const hass = hassWith({
      "geo_location.x": { state: "4", attributes: { source: src } },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, entities: ["geo_location.x"], native_geo_location_sources: [src] },
      0
    );
    expect(health.message).toBe("1 incident unresolved");
    expect(health.message).not.toBe("2 incidents unresolved");
  });
});

describe("describeSourceHealth single report per unavailable entity (#121 round six)", () => {
  it("reports a directly listed unavailable geo_location once", () => {
    const hass = hassWith({
      "geo_location.gone": { state: "unavailable", attributes: { latitude: -33.7, longitude: 150.3 } },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["geo_location.gone"] }, 0);
    expect(health.message).toBe("Source unavailable: geo_location.gone");
    expect(health.message).not.toMatch(/unresolved/);
  });
});
