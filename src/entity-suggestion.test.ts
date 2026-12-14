import { describe, expect, it } from "vitest";
import { getEntitySuggestion } from "./entity-suggestion";

type Hass = { states: Record<string, { state: string; attributes: Record<string, unknown> }> };
const incident = (state = "unknown", latitude: unknown = -33.86, longitude: unknown = 151.2) => ({
  state,
  attributes: { latitude, longitude },
});

describe("getEntitySuggestion", () => {
  it("suggests an eligible incident without requiring a healthy state", () => {
    const hass: Hass = { states: { "geo_location.fire": incident("unavailable") } };
    expect(getEntitySuggestion(hass, "geo_location.fire")).toEqual({ config: {
      type: "custom:abc-emergency-map-card", entities: ["geo_location.fire"],
    } });
  });

  it("rejects invalid coordinates and unrelated entities", () => {
    expect(getEntitySuggestion({ states: { "geo_location.bad": incident("2", Infinity) } }, "geo_location.bad")).toBeNull();
    expect(getEntitySuggestion({ states: { "sensor.temp": incident() } }, "sensor.temp")).toBeNull();
    expect(getEntitySuggestion({ states: {} }, "geo_location.missing")).toBeNull();
  });

  it("suggests valid list sources, including empty lists, without inventory enumeration", () => {
    const states = new Proxy({ "sensor.feed": { state: "0", attributes: { entity_ids: [], containing_entity_ids: [] } } }, {
      ownKeys() { throw new Error("state inventory enumerated"); },
    });
    expect(getEntitySuggestion({ states }, "sensor.feed")).toEqual({ config: {
      type: "custom:abc-emergency-map-card", geo_location_sources: ["sensor.feed"],
    } });
  });

  it("rejects every candidate with any malformed list member", () => {
    const states = { "sensor.feed": { state: "0", attributes: { entity_ids: ["geo_location.fire"], containing_entity_ids: ["sensor.temp"] } } };
    expect(getEntitySuggestion({ states }, "sensor.feed")).toBeNull();
  });
});
