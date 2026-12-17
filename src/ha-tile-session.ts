import type { HomeAssistant } from "custom-card-helpers";

const RASTER_PATH = "/api/map_tiles/raster/{z}/{x}/{y}.png";
const REFRESH_INTERVAL = 25 * 60 * 1000;

/** Only the dashboard's own HTTP(S) origin can receive a scoped tile token. */
export function haRasterTemplate(
  hass: HomeAssistant | undefined,
  page: Location,
): string | undefined {
  if (!hass?.connection || !/^https?:$/.test(page.protocol)) return;
  try {
    const endpoint = new URL(hass.hassUrl?.(RASTER_PATH) ?? "", page.href);
    if (
      endpoint.origin !== page.origin ||
      endpoint.username ||
      endpoint.password ||
      decodeURI(endpoint.pathname) !== RASTER_PATH ||
      endpoint.search ||
      endpoint.hash
    )
      return;
    return `${page.origin}${RASTER_PATH}`;
  } catch {
    return;
  }
}

/** Scoped credentials stay in this session, never in config, image URLs, or logs. */
export class HaTileSession {
  private token?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private pending?: Promise<boolean>;
  private readonly reconnect = () => {
    void this.refresh().catch(() => undefined);
  };

  constructor(
    private readonly connection: HomeAssistant["connection"],
    private readonly onToken: (changed: boolean) => void,
  ) {
    connection.addEventListener?.("ready", this.reconnect);
  }

  async refresh(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.pending) return this.pending;
    const operation = this.requestToken();
    this.pending = operation;
    try {
      return await operation;
    } finally {
      if (this.pending === operation) this.pending = undefined;
    }
  }

  private async requestToken(): Promise<boolean> {
    const response = await this.connection.sendMessagePromise<{
      token?: unknown;
    }>({ type: "map_tiles/access_token" });
    if (this.disposed) return false;
    // Core 2026.12 issues 32-byte hex tokens. Treat other formats as an API change.
    if (
      typeof response?.token !== "string" ||
      !/^[0-9a-f]{64}$/.test(response.token)
    ) {
      throw new Error("Invalid Home Assistant map tiles response");
    }
    const changed = this.token !== response.token;
    this.token = response.token;
    clearTimeout(this.timer);
    this.timer = setTimeout(this.reconnect, REFRESH_INTERVAL);
    this.onToken(changed);
    return true;
  }

  async fetchTile(url: string, signal: AbortSignal): Promise<Blob> {
    const endpoint = new URL(url);
    if (
      !this.token ||
      this.disposed ||
      endpoint.origin !== window.location.origin ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !/^\/api\/map_tiles\/raster\/\d+\/\d+\/\d+\.png$/.test(endpoint.pathname)
    ) {
      throw new Error("Invalid Home Assistant raster tile request");
    }
    const response = await fetch(endpoint.href, {
      mode: "same-origin",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "X-Map-Tiles-Token": this.token },
      signal,
    });
    if (
      !response.ok ||
      response.headers.get("Content-Type")?.split(";", 1)[0] !== "image/png"
    ) {
      throw new Error("Home Assistant raster tile unavailable");
    }
    return response.blob();
  }

  dispose(): void {
    this.disposed = true;
    this.token = undefined;
    clearTimeout(this.timer);
    this.connection.removeEventListener?.("ready", this.reconnect);
  }
}
