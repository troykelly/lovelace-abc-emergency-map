import { describe, expect, it, vi } from "vitest";
import { NativeSourceSubscription, type NativeSourceEventConnection } from "./native-source-subscription";

function connection() {
  const callbacks: ((event: { data?: { entity_id?: string } }) => void)[] = [];
  const resolvers: ((unsubscribe: () => Promise<void>) => void)[] = [];
  const unsubscribes = vi.fn(async () => undefined);
  const instance: NativeSourceEventConnection = {
    subscribeEvents: vi.fn((callback: (event: { data?: { entity_id?: string } }) => void) => {
      callbacks.push(callback);
      return new Promise<() => Promise<void>>((resolve) => resolvers.push(resolve));
    }),
  };
  return { instance, callbacks, resolvers, unsubscribes };
}

describe("NativeSourceSubscription lifecycle", () => {
  it("ignores callbacks after disconnect and unsubscribes a late pending subscription", async () => {
    const conn = connection();
    const subscription = new NativeSourceSubscription();
    const callback = vi.fn();
    subscription.start(conn.instance, callback);
    const staleListener = conn.callbacks[0];

    subscription.stop();
    staleListener({ data: { entity_id: "geo_location.stale" } });
    expect(callback).not.toHaveBeenCalled();

    conn.resolvers[0](conn.unsubscribes);
    await Promise.resolve();
    expect(conn.unsubscribes).toHaveBeenCalledOnce();
  });

  it("re-subscribes on reconnect and keeps one active listener", async () => {
    const conn = connection();
    const subscription = new NativeSourceSubscription();
    const callback = vi.fn();
    subscription.start(conn.instance, callback);
    conn.resolvers[0](conn.unsubscribes);
    await Promise.resolve();

    subscription.stop();
    subscription.start(conn.instance, callback);
    expect(conn.instance.subscribeEvents).toHaveBeenCalledTimes(2);
    conn.resolvers[1](conn.unsubscribes);
    await Promise.resolve();

    const firstListener = conn.callbacks[0];
    const secondListener = conn.callbacks[1];
    firstListener({ data: { entity_id: "geo_location.stale" } });
    secondListener({ data: { entity_id: "geo_location.live" } });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(conn.unsubscribes).toHaveBeenCalledTimes(1);
  });

  it("rebinds when the connection instance changes", async () => {
    const first = connection();
    const second = connection();
    const subscription = new NativeSourceSubscription();
    const callback = vi.fn();
    subscription.start(first.instance, callback);
    first.resolvers[0](first.unsubscribes);
    await Promise.resolve();

    subscription.start(second.instance, callback);
    first.callbacks[0]({ data: { entity_id: "geo_location.stale" } });
    second.resolvers[0](second.unsubscribes);
    await Promise.resolve();
    second.callbacks[0]({ data: { entity_id: "geo_location.current" } });

    expect(first.unsubscribes).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
