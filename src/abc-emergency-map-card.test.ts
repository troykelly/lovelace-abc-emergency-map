import { describe, expect, it, vi } from "vitest";
import { NativeGeoLocationSourceIndex } from "./state-update-tracker";
import { StateEventSubscription } from "./state-event-subscription";

type EntityState = {
  entity_id: string;
  state: string;
  last_changed: string;
  last_updated: string;
  context: Record<string, unknown>;
  attributes: Record<string, unknown>;
};

function connection() {
  const callbacks: ((event: unknown) => void)[] = [];
  const pending: ((unsubscribe: () => void) => void)[] = [];
  const unsubscribe = vi.fn();
  return {
    callbacks,
    pending,
    unsubscribe,
    subscribeEvents: vi.fn((callback: (event: unknown) => void) => {
      callbacks.push(callback);
      return new Promise<() => void>((resolve) => pending.push(resolve));
    }),
  };
}

describe("card native source reconnect integration", () => {
  it("rebinds after disconnect and refreshes visible entities from the new connection", async () => {
    const first = connection();
    const second = connection();
    const firstIndex = new NativeGeoLocationSourceIndex({});
    const secondIndex = new NativeGeoLocationSourceIndex({});
    const oldState: EntityState = {
      entity_id: "geo_location.first",
      state: "active",
      last_changed: "now",
      last_updated: "now",
      context: {},
      attributes: { source: "ABC Emergency", latitude: -33, longitude: 151 },
    };
    const newState: EntityState = {
      ...oldState,
      entity_id: "geo_location.second",
      attributes: { source: "ABC Emergency", latitude: -34, longitude: 150 },
    };

    const subscription = new StateEventSubscription();
    let visibleIds: string[] = [];
    subscription.start((callback) => first.subscribeEvents(callback), (event) => {
      const data = (event as { data: { entity_id: string; new_state: EntityState | null } }).data;
      firstIndex.apply(data.entity_id, data.new_state);
      visibleIds = firstIndex.getEntityIds(["ABC Emergency"]);
    });
    first.pending[0](first.unsubscribe);
    await Promise.resolve();
    first.callbacks[0]({ data: { entity_id: oldState.entity_id, new_state: oldState } });
    expect(visibleIds).toEqual(["geo_location.first"]);

    subscription.stop();
    subscription.start((callback) => second.subscribeEvents(callback), (event) => {
      const data = (event as { data: { entity_id: string; new_state: EntityState | null } }).data;
      secondIndex.apply(data.entity_id, data.new_state);
      visibleIds = secondIndex.getEntityIds(["ABC Emergency"]);
    });
    second.pending[0](second.unsubscribe);
    await Promise.resolve();

    first.callbacks[0]({ data: { entity_id: oldState.entity_id, new_state: null } });
    expect(visibleIds).toEqual(["geo_location.first"]);
    second.callbacks[0]({ data: { entity_id: newState.entity_id, new_state: newState } });
    expect(visibleIds).toEqual(["geo_location.second"]);
    expect(first.unsubscribe).toHaveBeenCalledOnce();

    subscription.stop();
    expect(second.unsubscribe).toHaveBeenCalledOnce();
  });
});
