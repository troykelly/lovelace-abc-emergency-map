import { describe, expect, it, vi } from "vitest";
import { ABCEmergencyMapCard } from "./abc-emergency-map-card";
import type { HomeAssistant } from "custom-card-helpers";

type EntityState = {
  entity_id: string;
  state: string;
  last_changed: string;
  last_updated: string;
  context: Record<string, unknown>;
  attributes: Record<string, unknown>;
};

function makeEntity(entityId: string, latitude: number): EntityState {
  return {
    entity_id: entityId,
    state: "active",
    last_changed: "2026-12-04T00:00:00Z",
    last_updated: "2026-12-04T00:00:00Z",
    context: {},
    attributes: { source: "ABC Emergency", latitude, longitude: 151 },
  };
}

function makeConnection() {
  const callbacks: ((event: unknown) => void)[] = [];
  let resolve!: (unsubscribe: () => Promise<void>) => void;
  const unsubscribe = vi.fn(async () => undefined);
  return {
    callbacks,
    unsubscribe,
    subscribeEvents: vi.fn((callback: (event: unknown) => void) => {
      callbacks.push(callback);
      return new Promise<() => Promise<void>>((done) => { resolve = done; });
    }),
    resolve: () => resolve(unsubscribe),
  };
}

describe("ABCEmergencyMapCard state subscription integration", () => {
  it("buffers geo_location updates before async subscribe readiness and refreshes map entities", async () => {
    const connection = makeConnection();
    const before = makeEntity("geo_location.before", -33);
    const after = makeEntity("geo_location.after", -34);
    const card = new ABCEmergencyMapCard();
    const hass = {
      connection,
      states: { [before.entity_id]: before },
      config: { latitude: -33, longitude: 151 },
      themes: {},
    } as unknown as HomeAssistant;
    card.hass = hass;
    card.setConfig({
      type: "custom:abc-emergency-map-card",
      native_geo_location_sources: ["ABC Emergency"],
      show_warning_levels: false,
    });

    // Keep the real component lifecycle and tracker, but stub only Leaflet-dependent refresh work.
    (card as unknown as { _map: object })._map = {};
    const markerManager = {
      updateMarkers: vi.fn(),
      getMarkerPositions: vi.fn(() => []),
      markerCount: 0,
    };
    const zoneManager = { updateZones: vi.fn(), getZonePositions: vi.fn(() => []), updateConfig: vi.fn() };
    const boundsManager = { updateConfig: vi.fn(), fitToPositionsAndBounds: vi.fn() };
    const incidentManager = { updateConfig: vi.fn(), updatePolygonsForEntities: vi.fn(), getPolygonBounds: vi.fn() };
    Object.assign(card, {
      _markerManager: markerManager,
      _zoneManager: zoneManager,
      _boundsManager: boundsManager,
      _incidentManager: incidentManager,
    });

    // Invoke the actual Lit lifecycle entry for a hass property update.
    const updated = card as unknown as { updated: (props: Map<PropertyKey, unknown>) => void };
    updated.updated(new Map([["hass", undefined]]));
    expect(connection.subscribeEvents).toHaveBeenCalledTimes(1);

    // This event arrives before subscribe readiness and before the stale snapshot hook.
    connection.callbacks[0]({ data: { entity_id: after.entity_id, new_state: after } });
    // The next HA snapshot carries the new entity while the source index already has its event.
    hass.states[after.entity_id] = after as never;
    updated.updated(new Map([["hass", hass]]));

    // Simulate the stale initial snapshot that predates the buffered event.
    // The card's source index must retain the event's newer membership.
    const index = (card as unknown as { _nativeSourceIndex: { getEntityIds: (sources: string[]) => string[] } })._nativeSourceIndex;
    expect(index.getEntityIds(["ABC Emergency"])).toContain("geo_location.after");
    expect(markerManager.updateMarkers).toHaveBeenCalledWith([
      expect.objectContaining({ entityId: "geo_location.before" }),
      expect.objectContaining({ entityId: "geo_location.after" }),
    ]);
    connection.resolve();
    await Promise.resolve();
  });
});
