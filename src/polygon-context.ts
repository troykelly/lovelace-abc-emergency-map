/**
 * Narrow maps: keep an incident polygon's boundary in view under its popup
 * (#116 Gate 2 round 4).
 *
 * When the user opens a polygon popup on a 480px-or-narrower map, the view pans
 * (never zooms) so the polygon's lower and side edges stay inside the map above
 * the attribution, and the popup tip is anchored in the polygon's upper part so
 * fill shows below it. A polygon too large for the map at the current zoom is
 * left to the normal popup clearance. Wide maps and points are not touched.
 */
import { CONTROL_CLEARANCE_PX, CONTROL_COLUMN_RIGHT_PX, isNarrowMap, type ClearanceMap } from "./control-clearance";

/** Distance from the popup element's bottom edge to its anchor point (px). */
const POPUP_TIP_PX = 13;
/** Gap kept from the map sides, the attribution and a top-right badge (px). */
const EDGE_PX = 8;
/** Polygon fill wanted between the popup tip and the lower edge (px). */
const FILL_PX = 110;
/** Attribution height assumed when the element is not found (px). */
const ATTRIBUTION_PX = 14;

type LatLngLike = { lat: number; lng: number };
type PointLike = { x: number; y: number };

export type PolygonBounds = {
  getNorth: () => number;
  getSouth: () => number;
  getWest: () => number;
  getEast: () => number;
};

type ContextMap = ClearanceMap & {
  getSize: () => PointLike;
  latLngToContainerPoint?: (latlng: LatLngLike) => PointLike;
  containerPointToLatLng?: (point: [number, number]) => LatLngLike;
};

type ContextPopup = {
  getElement?: () => HTMLElement | undefined;
  setLatLng?: (latlng: LatLngLike) => unknown;
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** Returns true when it placed the popup; false leaves the normal clearance to run. */
export function keepPolygonContext(map: ClearanceMap, popup: ContextPopup, bounds?: PolygonBounds): boolean {
  const m = map as ContextMap;
  const popupEl = popup.getElement?.();
  const container = m.getContainer?.();
  if (!bounds || !popupEl || !container || !popup.setLatLng) return false;
  if (!m.latLngToContainerPoint || !m.containerPointToLatLng || !isNarrowMap(m)) return false;

  const size = m.getSize() as PointLike;
  const nw = m.latLngToContainerPoint({ lat: bounds.getNorth(), lng: bounds.getWest() });
  const se = m.latLngToContainerPoint({ lat: bounds.getSouth(), lng: bounds.getEast() });
  const width = se.x - nw.x;
  const height = se.y - nw.y;
  if (width > size.x - 2 * EDGE_PX || height > size.y) return false;

  const mapRect = container.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  const popupWidth = popupRect.right - popupRect.left;
  const popupHeight = popupRect.bottom - popupRect.top;

  // Popup centre range: right of the control column, inside the right edge.
  const maxX = size.x - EDGE_PX - popupWidth / 2;
  const fitControl = container.querySelector?.(".fit-control") as HTMLElement | null | undefined;
  const columnRight = fitControl
    ? fitControl.getBoundingClientRect().right - mapRect.left
    : CONTROL_COLUMN_RIGHT_PX;
  const minX = Math.min(columnRight + CONTROL_CLEARANCE_PX + popupWidth / 2, maxX);

  // Horizontal: both side edges inside the map, and the tip over the polygon.
  const centre = (nw.x + se.x) / 2;
  const insideMin = EDGE_PX + width / 2;
  const insideMax = size.x - EDGE_PX - width / 2;
  let newCentre = clamp(centre, insideMin, insideMax);
  const popupX = clamp(newCentre, minX, maxX);
  if (Math.abs(popupX - newCentre) > width / 2) newCentre = clamp(popupX, insideMin, insideMax);

  // Vertical: popup below any top-right badge, lower edge above the attribution.
  let popupTop = CONTROL_CLEARANCE_PX;
  const badge = (container as { parentElement?: Element | null }).parentElement
    ?.querySelector?.(".badge-top-right") as HTMLElement | null | undefined;
  if (badge) {
    const rect = badge.getBoundingClientRect();
    if (rect.left - mapRect.left < popupX + popupWidth / 2) {
      popupTop = Math.max(popupTop, rect.bottom - mapRect.top + EDGE_PX);
    }
  }
  const attribution = container.querySelector?.(".leaflet-control-attribution") as HTMLElement | null | undefined;
  const attributionTop = attribution
    ? attribution.getBoundingClientRect().top - mapRect.top
    : size.y - ATTRIBUTION_PX;
  const lowest = attributionTop - EDGE_PX;
  // The local-fit explanation can widen the control beyond the historical
  // 67px column. Do not place the popup over that measured footprint (#94).
  const control = container.querySelector?.(".fit-control") as HTMLElement | null | undefined;
  if (control) {
    const rect = control.getBoundingClientRect();
    const left = mapRect.left + popupX - popupWidth / 2;
    const right = left + popupWidth;
    if (left < rect.right + CONTROL_CLEARANCE_PX && right > rect.left) {
      popupTop = Math.max(popupTop, rect.bottom - mapRect.top + CONTROL_CLEARANCE_PX);
    }
  }
  const minTip = popupTop + popupHeight + POPUP_TIP_PX;
  if (minTip >= lowest) return false;

  const fill = Math.min(FILL_PX, height, lowest - minTip);
  const bottom = clamp(se.y, minTip + fill, lowest);
  const dx = centre - newCentre;
  const dy = se.y - bottom;

  const anchor = m.containerPointToLatLng([popupX + dx, bottom - fill + dy]);
  if (dx !== 0 || dy !== 0) m.panBy([dx, dy], { animate: false });
  popup.setLatLng(anchor);
  return true;
}
