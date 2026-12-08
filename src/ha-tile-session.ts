/** Authenticated, in-memory Home Assistant map tile token lifecycle. */
export interface HaTileConnection {
  sendMessagePromise<T>(message: { type: string }): Promise<T>;
  addEventListener?(type: string, listener: unknown): void;
  removeEventListener?(type: string, listener: unknown): void;
}

interface TokenResponse {
  token: string;
}

export class HaTileSession {
  private token?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private epoch = 0;
  private retryDelay = 5_000;
  private listeners = new Set<(url: string) => void>();
  private readonly reconnectListener = () => { void this.refresh().catch(() => undefined); };

  constructor(private readonly connection: HaTileConnection, private readonly baseUrl = "") {
    connection.addEventListener?.("ready", this.reconnectListener);
  }

  async start(): Promise<void> {
    await this.refresh();
  }

  getTileUrl(): string | undefined {
    if (!this.token || this.disposed) return undefined;
    return `${this.baseUrl}/api/map_tiles/raster/{z}/{x}/{y}.png?token=${encodeURIComponent(this.token)}`;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  onUrlChange(listener: (url: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async refresh(): Promise<void> {
    if (this.disposed) return;
    if (this.refreshPromise) return this.refreshPromise;
    const operation = this.performRefresh();
    this.refreshPromise = operation;
    try { await operation; } finally { if (this.refreshPromise === operation) this.refreshPromise = undefined; }
  }

  private refreshPromise?: Promise<void>;

  private async performRefresh(): Promise<void> {
    if (this.disposed) return;
    const epoch = ++this.epoch;
    try {
      const response = await this.connection.sendMessagePromise<TokenResponse>({ type: "map_tiles/access_token" });
      if (this.disposed || epoch !== this.epoch) throw new Error("Home Assistant map tiles are not available");
      if (!response?.token) throw new Error("Home Assistant map tiles are not available");
      this.token = response.token;
      this.retryDelay = 5_000;
      this.schedule(25 * 60 * 1000);
      const url = this.getTileUrl()!;
      this.listeners.forEach((listener) => listener(url));
    } catch (error) {
      if (!this.disposed && epoch === this.epoch) this.schedule(this.retryDelay);
      throw error;
    }
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.refresh().catch(() => undefined);
      this.retryDelay = Math.min(this.retryDelay * 2, 60_000);
    }, delay);
  }

  async refreshAfterExpiry(): Promise<string> {
    await this.refresh();
    const url = this.getTileUrl();
    if (!url) throw new Error("Home Assistant map tiles are not available");
    return url;
  }

  dispose(): void {
    this.disposed = true;
    this.epoch++;
    this.token = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.listeners.clear();
    this.connection.removeEventListener?.("ready", this.reconnectListener);
  }
}
