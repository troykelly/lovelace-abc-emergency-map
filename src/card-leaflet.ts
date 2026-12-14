/**
 * The Leaflet that the card draws with (#314).
 *
 * The card uses the package that ships inside it, never an object that another
 * part of the page put in window.L. A host object can be incomplete or another
 * version, and a change to it (icon defaults) would reach other users of it.
 *
 * The import is Leaflet's ESM build. Unlike the package's default (UMD) entry,
 * it never writes window.L, so a non-writable or accessor property that the
 * page already has is not touched.
 */

import * as BundledLeaflet from "leaflet/dist/leaflet-src.esm.js";

type Leaflet = typeof BundledLeaflet;

const global = globalThis as unknown as { L?: unknown };

export const bundledLeaflet: Leaflet = BundledLeaflet;

/**
 * Puts a copy of the bundled Leaflet in window.L, only if the page has no such
 * property. "in" neither reads nor writes an existing one. The copy is mutable,
 * so that a plugin can extend it, as it could extend the UMD object.
 */
export function exposeBundledLeaflet(): void {
  if ("L" in global) return;
  global.L = {
    ...bundledLeaflet,
    // The UMD build offers this. The page had no value to restore.
    noConflict() {
      global.L = undefined;
      return this;
    },
  };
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
