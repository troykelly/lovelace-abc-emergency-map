import { describe, expect, it } from "vitest";
import type { HomeAssistant } from "custom-card-helpers";
import { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Suggestion = { config: Record<string, unknown> } | null;
const registration = (
  window as unknown as {
    customCards: {
      type: string;
      getEntitySuggestion: (hass: HomeAssistant, id: string) => Suggestion;
    }[];
  }
).customCards.find((card) => card.type === "abc-emergency-map-card")!;
const suggest = (
  id: string,
  attributes: Record<string, unknown> = {},
  state = "0",
) =>
  registration.getEntitySuggestion(
    { states: { [id]: { attributes, state } } } as unknown as HomeAssistant,
    id,
  );
const type = "custom:abc-emergency-map-card";

describe("By entity suggestions (#133)", () => {
  it.each(["0", "unknown", "unavailable"])(
    "suggests a finite incident with state %s",
    (state) => {
      expect(
        suggest("geo_location.fire", { latitude: -33, longitude: 151 }, state),
      ).toEqual({
        config: { type, entities: ["geo_location.fire"] },
      });
    },
  );

  it.each([
    {},
    { latitude: -33 },
    { latitude: "-33", longitude: 151 },
    { latitude: NaN, longitude: 151 },
    { latitude: -33, longitude: Infinity },
    { latitude: 91, longitude: 151 },
    { latitude: -91, longitude: 151 },
    { latitude: -33, longitude: 181 },
    { latitude: -33, longitude: -181 },
  ])("rejects invalid coordinates %j", (attrs) => {
    expect(suggest("geo_location.fire", attrs)).toBeNull();
  });

  it.each([
    { latitude: 90, longitude: 180 },
    { latitude: -90, longitude: -180 },
    { latitude: 0, longitude: 0 },
  ])("accepts coordinate boundaries %j", (attrs) => {
    expect(suggest("geo_location.fire", attrs)).toEqual({
      config: { type, entities: ["geo_location.fire"] },
    });
  });

  for (const domain of ["sensor", "binary_sensor"]) {
    it.each([
      { entity_ids: [] },
      { containing_entity_ids: [] },
      { entity_ids: ["geo_location.missing"] },
      {
        entity_ids: ["geo_location.fire", "geo_location.fire"],
        containing_entity_ids: [],
      },
    ])(`suggests a compatible ${domain} source %j`, (attrs) => {
      expect(suggest(`${domain}.incidents`, attrs)).toEqual({
        config: { type, geo_location_sources: [`${domain}.incidents`] },
      });
    });
  }

  it.each(["unknown", "unavailable"])(
    "preserves structurally valid source state %s",
    (state) => {
      expect(suggest("sensor.incidents", { entity_ids: [] }, state)).toEqual({
        config: { type, geo_location_sources: ["sensor.incidents"] },
      });
    },
  );

  it.each([
    {},
    { source: "ABC Emergency", latitude: -33, longitude: 151 },
    { entity_ids: null },
    { entity_ids: "geo_location.fire" },
    { entity_ids: ["geo_location.fire", "sensor.temperature"] },
    { entity_ids: ["geo_location.fire", 3] },
    { entity_ids: ["geo_location."] },
    { entity_ids: ["geo_location.Fire"] },
    { entity_ids: ["geo_location.fire.extra"] },
    { entity_ids: [], containing_entity_ids: null },
    { entity_ids: [], containing_entity_ids: ["bad"] },
    { entity_ids: undefined, containing_entity_ids: [] },
  ])("rejects the whole malformed source %j", (attrs) => {
    expect(suggest("sensor.incidents", attrs)).toBeNull();
  });

  it.each([
    "light.fire",
    "device_tracker.fire",
    "geo_location.",
    "sensor.Bad",
    "sensor.fire.extra",
  ])("rejects unrelated or malformed candidate %s", (id) => {
    expect(
      suggest(id, { latitude: -33, longitude: 151, entity_ids: [] }),
    ).toBeNull();
  });

  it("returns null for missing candidate data", () => {
    expect(
      registration.getEntitySuggestion(
        { states: {} } as HomeAssistant,
        "geo_location.fire",
      ),
    ).toBeNull();
  });

  it("reads only the selected candidate, without scanning or resolving list members", () => {
    const states = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error("inventory scan");
        },
        get(_target, id) {
          if (id !== "sensor.incidents")
            throw new Error("unrelated state read");
          return {
            state: "0",
            attributes: { entity_ids: ["geo_location.missing"] },
          };
        },
      },
    );
    const hass = { states } as HomeAssistant;
    const before = JSON.stringify(hass.states["sensor.incidents"]);
    expect(registration.getEntitySuggestion(hass, "sensor.incidents")).toEqual({
      config: { type, geo_location_sources: ["sensor.incidents"] },
    });
    expect(JSON.stringify(hass.states["sensor.incidents"])).toBe(before);
  });

  it("keeps the existing By card stub unchanged", () => {
    expect(ABCEmergencyMapCard.getStubConfig()).toEqual({
      type,
      title: "ABC Emergency Map",
    });
  });
});
