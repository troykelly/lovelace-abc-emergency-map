import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant } from "custom-card-helpers";
import { HaTileSession, haRasterTemplate } from "./ha-tile-session";

const TOKEN = "a".repeat(64);
const rasterUrl = () =>
  `${window.location.origin}/api/map_tiles/raster/0/0/0.png`;
const asConnection = (connection: unknown) =>
  connection as HomeAssistant["connection"];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("experimental Home Assistant credentials", () => {
  it("rejects foreign, altered or credential-bearing API URLs", () => {
    for (const hassUrl of [
      () => "https://another.example/api/map_tiles/raster/{z}/{x}/{y}.png",
      () => `${window.location.origin}/elsewhere`,
      (path: string) => `${window.location.origin}${path}?token=not-accepted`,
      (path: string) =>
        `${window.location.origin.replace("://", "://user@")}${path}`,
    ]) {
      const hass = { connection: {}, hassUrl } as HomeAssistant;
      expect(haRasterTemplate(hass, window.location)).toBeUndefined();
    }
  });

  it("rejects malformed tokens and ignores a late result after disposal", async () => {
    const onToken = vi.fn();
    const sendMessagePromise = vi
      .fn()
      .mockResolvedValueOnce({ token: ["not-a-token"] });
    const connection = asConnection({ sendMessagePromise });
    const session = new HaTileSession(connection, onToken);
    await expect(session.refresh()).rejects.toThrow(
      "Invalid Home Assistant map tiles response",
    );
    let resolve!: (value: unknown) => void;
    sendMessagePromise.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = session.refresh();
    session.dispose();
    resolve({ token: TOKEN });
    await expect(pending).resolves.toBe(false);
    expect(onToken).not.toHaveBeenCalled();
  });

  it("checks the response type, rejects foreign requests, and refreshes without duplicate calls", async () => {
    vi.useFakeTimers();
    const sendMessagePromise = vi.fn().mockResolvedValue({ token: TOKEN });
    const onToken = vi.fn();
    const session = new HaTileSession(
      asConnection({ sendMessagePromise }),
      onToken,
    );
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("not a tile", {
          headers: { "Content-Type": "text/html" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { "Content-Type": "image/png" },
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    try {
      await Promise.all([session.refresh(), session.refresh()]);
      expect(sendMessagePromise).toHaveBeenCalledExactlyOnceWith({
        type: "map_tiles/access_token",
      });
      await expect(
        session.fetchTile(
          "https://another.example/api/map_tiles/raster/0/0/0.png",
          signal,
        ),
      ).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
      await expect(session.fetchTile(rasterUrl(), signal)).rejects.toThrow(
        "Home Assistant raster tile unavailable",
      );
      await expect(
        session.fetchTile(rasterUrl(), signal),
      ).resolves.toMatchObject({ type: "image/png" });
      await vi.advanceTimersByTimeAsync(25 * 60 * 1000);
      expect(sendMessagePromise).toHaveBeenCalledTimes(2);
      expect(onToken.mock.calls).toEqual([[true], [false]]);
    } finally {
      session.dispose();
    }
    await vi.advanceTimersByTimeAsync(25 * 60 * 1000);
    expect(sendMessagePromise).toHaveBeenCalledTimes(2);
  });
});
