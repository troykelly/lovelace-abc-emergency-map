import { afterEach, describe, expect, it, vi } from "vitest";
import { HaTileSession } from "./ha-tile-session";

afterEach(() => vi.useRealTimers());

describe("HaTileSession", () => {
  it("requests scoped auth through the feature command and never stores a long-lived token", async () => {
    const sendMessagePromise = vi.fn().mockResolvedValue({ token: "scoped-secret" });
    const session = new HaTileSession({ sendMessagePromise }, "https://ha.example/prefix");
    await session.start();
    expect(sendMessagePromise).toHaveBeenCalledWith({ type: "map_tiles/access_token" });
    expect(session.getTileUrl()).toBe("https://ha.example/prefix/api/map_tiles/raster/{z}/{x}/{y}.png?token=scoped-secret");
    session.dispose();
    expect(session.getTileUrl()).toBeUndefined();
  });

  it("refreshes tokens and notifies tile URL listeners without logging them", async () => {
    const sendMessagePromise = vi.fn().mockResolvedValueOnce({ token: "one" }).mockResolvedValueOnce({ token: "two" });
    const session = new HaTileSession({ sendMessagePromise });
    const changed = vi.fn();
    session.onUrlChange(changed);
    await session.start();
    await session.refresh();
    expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("token=two"));
    session.dispose();
  });

  it("rejects unsupported servers without silently selecting another provider", async () => {
    const session = new HaTileSession({ sendMessagePromise: vi.fn().mockRejectedValue(new Error("unsupported")) });
    await expect(session.start()).rejects.toThrow("unsupported");
    expect(session.getTileUrl()).toBeUndefined();
    session.dispose();
  });

  it("retries a failed refresh and then recovers with a new scoped token", async () => {
    vi.useFakeTimers();
    const sendMessagePromise = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ token: "recovered" });
    const session = new HaTileSession({ sendMessagePromise });
    await expect(session.start()).rejects.toThrow("offline");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.getTileUrl()).toContain("token=recovered");
    session.dispose();
  });

  it("cancels a pending response after disposal", async () => {
    let resolve!: (value: unknown) => void;
    const session = new HaTileSession({ sendMessagePromise: <T>() => new Promise<T>((r) => (resolve = r as (value: unknown) => void)) });
    const starting = session.start();
    session.dispose();
    resolve({ token: "late" });
    await expect(starting).rejects.toThrow("not available");
    expect(session.getTileUrl()).toBeUndefined();
  });
});
