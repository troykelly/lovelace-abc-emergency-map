export interface NativeSourceStateChangedEvent {
  data?: {
    entity_id?: string;
    new_state?: import("home-assistant-js-websocket").HassEntity | null;
  };
}

export interface NativeSourceEventConnection {
  subscribeEvents(
    callback: (event: NativeSourceStateChangedEvent) => void,
    eventType: string
  ): Promise<() => Promise<void>>;
}

/** Owns one async event subscription and suppresses callbacks after stop/rebind. */
export class NativeSourceSubscription {
  private _generation = 0;
  private _connection?: NativeSourceEventConnection;
  private _unsubscribe?: () => Promise<void>;

  public start(
    connection: NativeSourceEventConnection,
    callback: (event: NativeSourceStateChangedEvent) => void
  ): void {
    if (this._connection === connection) return;
    this.stop();
    const generation = ++this._generation;
    this._connection = connection;
    void connection.subscribeEvents((event) => {
      if (generation === this._generation && this._connection === connection) callback(event);
    }, "state_changed").then((unsubscribe) => {
      if (generation !== this._generation || this._connection !== connection) {
        void unsubscribe();
      } else {
        this._unsubscribe = unsubscribe;
      }
    }).catch(() => {
      if (generation === this._generation && this._connection === connection) {
        this._connection = undefined;
      }
    });
  }

  public stop(): void {
    this._generation += 1;
    this._connection = undefined;
    const unsubscribe = this._unsubscribe;
    this._unsubscribe = undefined;
    if (unsubscribe) void unsubscribe();
  }
}
