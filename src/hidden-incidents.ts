/**
 * Incidents that `marker_min_zoom` leaves without anything to see (#357).
 *
 * People and devices are not incidents and never count. The place of an incident
 * does not matter: the count must not change while a person moves the map.
 */

import { cardNumber, french, type CardLocale } from "./ha-locale";

/** Smallest size (px) at which a drawn warning area counts as visible. */
export const MIN_VISIBLE_AREA_PX = 12;

/** An incident with a position on the map. */
export interface MapIncident {
  id: string;
  position: [number, number];
  /** Size of the drawn warning area in pixels at zoom 0; 0 when no area is drawn. */
  areaSize: number;
}

const sizes = new WeakMap<object, number>();

function ringSize(ring: number[][]): number {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const [lng, lat] of ring) {
    const x = (lng / 360) * 256;
    const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    const y = (Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return Math.max(right - left, bottom - top);
}

/**
 * Larger side of a Polygon or MultiPolygon in Web Mercator pixels at zoom 0. Of
 * separate parts only the largest counts: small parts far apart stay small.
 */
export function areaSizeAtZoom0(geometry: object): number {
  let size = sizes.get(geometry);
  if (size === undefined) {
    const { type, coordinates } = geometry as { type: string; coordinates: unknown };
    const parts = (type === "Polygon" ? [coordinates] : coordinates) as number[][][][];
    size = Math.max(0, ...parts.map((part) => ringSize(part[0])));
    sizes.set(geometry, size);
  }
  return size;
}

/** Incidents whose warning area is missing or too small to see at this zoom. */
export function withoutVisibleArea(incidents: readonly MapIncident[], zoom: number): MapIncident[] {
  const scale = 2 ** zoom;
  return incidents.filter((incident) => incident.areaSize * scale < MIN_VISIBLE_AREA_PX);
}

/** The part of a sentence that stands out: "34 incidents". */
export function incidentCount(count: number, locale?: CardLocale): string {
  return `${cardNumber(count, locale)}\u00a0incident${count === 1 ? "" : "s"}`;
}

/** What follows the count under the map: hidden, or shown at the person's request. */
export function countSuffix(count: number, shown: boolean, locale?: CardLocale): string {
  const s = count === 1 ? "" : "s";
  if (french(locale)) return shown ? `affiché${s} à tous les niveaux de\u00a0zoom` : `masqué${s} à ce niveau de\u00a0zoom`;
  return shown ? "shown at every\u00a0zoom" : "hidden at this\u00a0zoom";
}

export function hiddenText(count: number, locale?: CardLocale): string {
  if (count === 0) return french(locale) ? "Aucun incident masqué à ce niveau de\u00a0zoom" : "No incidents hidden at this\u00a0zoom";
  return `${incidentCount(count, locale)} ${countSuffix(count, false, locale)}`;
}

/** Spoken after "Show". */
export function shownText(count: number, locale?: CardLocale): string {
  return `${incidentCount(count, locale)} ${french(locale) ? `désormais affiché${count === 1 ? "" : "s"} sur la carte` : "now shown on the map"}`;
}

/** Visible label and accessible name of the button; the name starts with the label. */
export function toggleAction(count: number, shown: boolean, busy: boolean, locale?: CardLocale): { label: string; name: string } {
  const n = cardNumber(count, locale);
  const one = count === 1;
  if (french(locale)) {
    if (busy) return { label: "Affichage…", name: "Affichage…" };
    return shown
      ? { label: "Masquer", name: one ? "Masquer de nouveau cet incident" : `Masquer de nouveau ces ${n}\u00a0incidents` }
      : { label: "Afficher", name: one ? "Afficher l’incident masqué" : `Afficher les ${n}\u00a0incidents masqués` };
  }
  if (busy) return { label: "Showing…", name: "Showing…" };
  return shown
    ? { label: "Hide", name: one ? "Hide this incident again" : `Hide these ${n}\u00a0incidents again` }
    : { label: "Show", name: one ? "Show the hidden incident" : `Show the ${n}\u00a0hidden incidents` };
}
