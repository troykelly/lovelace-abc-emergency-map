import { describe, expect, it } from "vitest";
import { describeSourceHealth } from "./source-health";
import type { ABCEmergencyMapCardConfig } from "./types";
import type { HomeAssistant } from "custom-card-helpers";

type State = { state: string; attributes: Record<string, unknown> };

function hassWith(states: Record<string, State>): HomeAssistant {
  return { states } as unknown as HomeAssistant;
}

const base: ABCEmergencyMapCardConfig = { type: "custom:abc-emergency-map-card" };

describe("describeSourceHealth (#121)", () => {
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
      "sensor.b": { state: "unavailable", attributes: {} },
    });
    const health = describeSourceHealth(
      hass,
      { ...base, geo_location_sources: ["sensor.a", "sensor.b"] },
      2
    );
    expect(health.state).toBe("partial");
    expect(health.message).toBe("2 incidents. Source unavailable: sensor.b");
  });

  it("reports a healthy populated result with a count", () => {
    const hass = hassWith({
      "geo_location.fire": { state: "12", attributes: {} },
    });
    const health = describeSourceHealth(hass, { ...base, entities: ["geo_location.fire"] }, 1);
    expect(health.state).toBe("populated");
    expect(health.message).toBe("1 incident");
  });

  it("keeps location data out of the status text", () => {
    const hass = hassWith({
      "sensor.b": { state: "unavailable", attributes: { latitude: -33.87, longitude: 151.2 } },
    });
    const health = describeSourceHealth(hass, { ...base, geo_location_sources: ["sensor.b"] }, 0);
    expect(health.message).not.toMatch(/-?\d+\.\d+/);
  });
});
