/**
 * Tracks whether the card is shown and defers refresh work while it is not.
 *
 * A hidden card (for example one inside a closed popup) must not redraw on
 * every Home Assistant update. Requests made while hidden are remembered as a
 * single pending refresh, which the caller runs once the card is visible again.
 */
export class VisibilityGate {
  private visible: boolean;
  private pending = false;

  constructor(initiallyVisible: boolean) {
    this.visible = initiallyVisible;
  }

  /** Update the visibility state. */
  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  /**
   * Request a refresh.
   * @returns true when the caller should refresh now; false when the refresh
   *          was deferred until the card is visible.
   */
  request(): boolean {
    if (this.visible) return true;
    this.pending = true;
    return false;
  }

  /**
   * Return whether a deferred refresh is waiting, then clear it.
   */
  takePending(): boolean {
    const wasPending = this.pending;
    this.pending = false;
    return wasPending;
  }
}
