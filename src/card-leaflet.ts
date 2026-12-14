/**
 * The Leaflet that the card draws with (#314).
 *
 * The card uses the package that ships inside it, never an object that another
 * part of the page put in window.L. A host object can be incomplete or another
 * version, and a change to it (icon defaults) would reach other users of it.
 *
 * The bundled package assigns window.L while it is evaluated. noConflict()
 * restores the previous value. The bundled copy takes window.L only when the
 * page had none.
 */

import * as BundledLeaflet from "leaflet";

type Leaflet = typeof BundledLeaflet;

const global = globalThis as unknown as { L?: unknown };

export const bundledLeaflet: Leaflet =
  (BundledLeaflet as unknown as { default?: Leaflet }).default ?? BundledLeaflet;

/** Puts the bundled copy in window.L, only if the page has no value there. */
export function exposeBundledLeaflet(): void {
  if (global.L === undefined) global.L = bundledLeaflet;
}

if (global.L === bundledLeaflet) {
  (bundledLeaflet as unknown as { noConflict: () => void }).noConflict();
}
exposeBundledLeaflet();

let selected: Leaflet | undefined;

/** Makes the card draw with the bundled copy from now on. */
export function selectBundledLeaflet(): void {
  selected = bundledLeaflet;
  exposeBundledLeaflet();
}

/**
 * The selected Leaflet. Without a selection (the bundled copy was unusable and
 * the loader took a fallback that sets window.L) this is window.L.
 */
export function leaflet(): Leaflet {
  return selected ?? (global.L as Leaflet);
}
