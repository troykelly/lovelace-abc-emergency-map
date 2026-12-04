import { describe, expect, it, vi } from "vitest";
import { StateEventSubscription, type SubscribeStateEvents } from "./state-event-subscription";

describe("StateEventSubscription", () => {
  it("unsubscribes when an async subscribe resolves after stop", async () => {
    const lifecycle = new StateEventSubscription();
    let resolve!: (unsubscribe: () => void) => void;
    const stop = vi.fn();
    const subscribe: SubscribeStateEvents = () => new Promise((done) => { resolve = done as typeof resolve; });
    lifecycle.start(subscribe, vi.fn());
    lifecycle.stop();
    resolve(stop);
    await Promise.resolve();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("ignores callbacks after reconnect or teardown", () => {
    const lifecycle = new StateEventSubscription();
    const callbacks: Array<(event: unknown) => void> = [];
    const subscribe: SubscribeStateEvents = (callback) => {
      callbacks.push(callback);
      return Promise.resolve(() => undefined);
    };
    const first = vi.fn();
    const second = vi.fn();
    lifecycle.start(subscribe, first);
    lifecycle.start(subscribe, second);
    callbacks[0]("stale");
    callbacks[1]("fresh");
    lifecycle.stop();
    callbacks[1]("after teardown");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledWith("fresh");
  });
});
