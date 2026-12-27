/**
 * The reader's reduced-motion setting (#336, #348). It is read at each movement,
 * so a change of the setting applies at once, without a reload.
 *
 * CSS transitions and animations follow the same setting in styles.ts.
 */

export function reducedMotion(): boolean {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

/** The Leaflet members that move the camera with animation. */
type MovingMap = {
  options?: object;
  on?: (event: string, handler: () => void) => unknown;
  off?: (event: string, handler: () => void) => unknown;
  stop?: () => unknown;
  panBy?: (offset: unknown, options?: object) => unknown;
  _tryAnimatedZoom?: (...args: unknown[]) => boolean;
};

/**
 * Makes one Leaflet map move without animation while motion is reduced: every
 * pan (keys, focus, popup, setView), every zoom (keys, buttons, wheel, double
 * click, pinch end) and the glide after a drag. With normal motion every call
 * reaches Leaflet unchanged.
 */
export function followReducedMotion(leafletMap: object): void {
  const map = leafletMap as MovingMap;

  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const stopForReducedMotion = (event: MediaQueryListEvent) => {
    if (event.matches) map.stop?.();
  };
  media?.addEventListener?.("change", stopForReducedMotion);
  const cleanup = () => media?.removeEventListener?.("change", stopForReducedMotion);
  map.on?.("unload", cleanup);

  const panBy = map.panBy;
  if (panBy) {
    map.panBy = function (this: unknown, offset, options) {
      return panBy.call(this, offset, reducedMotion() ? { ...options, animate: false } : options);
    };
  }

  // Leaflet reads zoomAnimation for zooms only once, at creation: refuse here.
  const zoom = map._tryAnimatedZoom;
  if (zoom) {
    map._tryAnimatedZoom = function (this: unknown, ...args) {
      return !reducedMotion() && zoom.apply(this, args);
    };
  }

  // Read by the drag and pinch handlers at the end of each gesture.
  const options = map.options;
  if (!options) return;
  for (const name of ["inertia", "zoomAnimation"]) {
    let value = (options as Record<string, unknown>)[name];
    Object.defineProperty(options, name, {
      configurable: true,
      enumerable: true,
      get: () => (reducedMotion() ? false : value),
      set: (next: unknown) => {
        value = next;
      },
    });
  }
}
