export type Unsubscribe = () => void | Promise<void>;
export type SubscribeStateEvents = (callback: (event: unknown) => void) => Promise<Unsubscribe>;

/** Owns an asynchronous subscription and rejects callbacks from stale generations. */
export class StateEventSubscription {
  private generation = 0;
  private unsubscribe?: Unsubscribe;

  public start(subscribe: SubscribeStateEvents, callback: (event: unknown) => void, onReady?: () => void): void {
    const generation = ++this.generation;
    void this.unsubscribe?.();
    this.unsubscribe = undefined;
    void subscribe((event) => {
      if (this.generation === generation) callback(event);
    }).then((unsubscribe) => {
      if (this.generation !== generation) {
        void unsubscribe();
        return;
      }
      this.unsubscribe = unsubscribe;
      onReady?.();
    }).catch(() => undefined);
  }

  public stop(): void {
    this.generation++;
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = undefined;
    if (unsubscribe) void unsubscribe();
  }
}
