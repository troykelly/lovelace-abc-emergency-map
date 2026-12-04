import { describe, expect, it, vi } from "vitest";
import { StateEventSubscription, type SubscribeStateEvents } from "./state-event-subscription";

type Event = { entity: string };

describe("StateEventSubscription integration lifecycle", () => {
  it("buffers events before deferred subscribe resolution and runs snapshot after subscribe", async () => {
    const lifecycle = new StateEventSubscription();
    let resolve!: (unsubscribe: () => void) => void;
    let eventCallback!: (event: unknown) => void;
    let live = 0;
    const order: string[] = [];
    const received: Event[] = [];
    const stop = vi.fn(() => { live--; });
    const subscribe: SubscribeStateEvents = (callback) => {
      eventCallback = callback;
      live++;
      return new Promise((done) => { resolve = done as typeof resolve; });
    };

    lifecycle.start(subscribe, (event) => received.push(event as Event), () => {
      order.push("snapshot");
    });
    eventCallback({ entity: "zone.added-during-subscribe" });
    expect(received).toEqual([{ entity: "zone.added-during-subscribe" }]);
    expect(order).toEqual([]);
    resolve(stop);
    await Promise.resolve();
    expect(order).toEqual(["snapshot"]);
    expect(live).toBe(1);
  });

  it("short reconnect overlap keeps only latest subscription callbacks", async () => {
    const lifecycle = new StateEventSubscription();
    const callbacks: Array<(event: unknown) => void> = [];
    let live = 0;
    const stops: Array<ReturnType<typeof vi.fn>> = [];
    const subscribe: SubscribeStateEvents = (callback) => {
      callbacks.push(callback);
      live++;
      const stop = vi.fn(() => { live--; });
      stops.push(stop);
      return Promise.resolve(stop);
    };
    const events: string[] = [];

    lifecycle.start(subscribe, (event) => events.push((event as Event).entity));
    await Promise.resolve();
    lifecycle.start(subscribe, (event) => events.push(`new:${(event as Event).entity}`));
    await Promise.resolve();
    callbacks[0]({ entity: "stale" });
    callbacks[1]({ entity: "fresh" });
    expect(live).toBe(1);
    expect(stops[0]).toHaveBeenCalledOnce();
    expect(events).toEqual(["new:fresh"]);
    lifecycle.stop();
    expect(live).toBe(0);
    expect(stops[1]).toHaveBeenCalledOnce();
  });

  it("disconnect during deferred subscription resolution unsubscribes late result", async () => {
    const lifecycle = new StateEventSubscription();
    let resolve!: (unsubscribe: () => void) => void;
    const stop = vi.fn();
    const received = vi.fn();
    let callback!: (event: unknown) => void;
    const subscribe: SubscribeStateEvents = (onEvent) => {
      callback = onEvent;
      return new Promise((done) => { resolve = done as typeof resolve; });
    };
    lifecycle.start(subscribe, received);
    callback({ entity: "before-disconnect" });
    lifecycle.stop();
    callback({ entity: "after-disconnect" });
    resolve(stop);
    await Promise.resolve();
    expect(received).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledOnce();
  });
});
