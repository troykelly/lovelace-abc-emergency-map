/**
 * Shared zoom/fit control clearance for map popups (#202).
 *
 * Incident polygon popups and entity marker popups both call these helpers, so
 * the two stay identical: the same autoPan options at each width, and the same
 * post-open horizontal and vertical clear of the top-left control column.
 */

/** Right edge of the top-left zoom/fit control column (x 19..67 at 390px). */
export const CONTROL_COLUMN_RIGHT_PX = 67;
/** Clearance kept between the control column and an open popup (px). */
export const CONTROL_CLEARANCE_PX = 12;
/** Map width (px) at or below which the popup needs the narrow clearance. */
export const NARROW_MAP_WIDTH_PX = 480;
/** Top autopan padding at desktop width (px). */
const POPUP_AUTOPAN_TOP_PX = 16;
/** Top autopan padding at narrow width (px): clears the fit control by the 4px overlap. */
const POPUP_AUTOPAN_TOP_NARROW_PX = 24;
const POPUP_AUTOPAN_PADDING_LEFT_PX = CONTROL_COLUMN_RIGHT_PX + CONTROL_CLEARANCE_PX;
const POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT: [number, number] = [8, 8];

/** Minimal map surface the helpers need. */
export type ClearanceMap = {
  getSize?: () => { x: number };
  getContainer?: () => HTMLElement | undefined;
  panBy: (offset: [number, number], options?: object) => unknown;
};

/** Minimal popup surface the helpers need. */
export type ClearancePopup = { getElement?: () => HTMLElement | undefined };

/** True when the map width is at or below NARROW_MAP_WIDTH_PX (#98, #208, #209). */
export function isNarrowMap(map: ClearanceMap): boolean {
  const width = map.getSize?.().x ?? Infinity;
  return width <= NARROW_MAP_WIDTH_PX;
}

/**
 * Leaflet popup options that keep a popup clear of the control column. Autopan
 * is off at narrow width only (#209): Leaflet's autoPan re-pans on moveend and
 * undoes the vertical clear. Desktop keeps autoPan on.
 */
export function popupAutoPanOptions(map: ClearanceMap): {
  autoPanPaddingTopLeft: [number, number];
  autoPanPaddingBottomRight: [number, number];
  autoPan?: false;
} {
  const narrow = isNarrowMap(map);
  const top = narrow ? POPUP_AUTOPAN_TOP_NARROW_PX : POPUP_AUTOPAN_TOP_PX;
  return {
    autoPanPaddingTopLeft: [POPUP_AUTOPAN_PADDING_LEFT_PX, top],
    autoPanPaddingBottomRight: POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT,
    ...(narrow ? { autoPan: false as const } : {}),
  };
}

/**
 * After a popup opens, pans the map so the popup clears the zoom/fit control
 * column horizontally (#98 r3), then vertically at narrow width (#208).
 */
export function clearControlColumn(map: ClearanceMap, popup: ClearancePopup): void {
  const popupEl = popup.getElement?.();
  const container = map.getContainer?.();
  if (!popupEl || !container) return;
  const mapRect = container.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  // Column right edge in container coordinates, from the open-time layout.
  const columnRight = CONTROL_COLUMN_RIGHT_PX + CONTROL_CLEARANCE_PX;
  const popupLeftInMap = popupRect.left - mapRect.left;
  const shortfall = columnRight - popupLeftInMap;
  if (shortfall > 0) {
    // panBy moves the view; a negative x moves content right, so the popup
    // slides away from the column.
    map.panBy([-shortfall, 0], { animate: false });
  }
  clearFitControlVertically(map, popupEl);
}

/**
 * Narrow width only (#208): pans the map down so the popup top sits
 * CONTROL_CLEARANCE_PX below the bottom of the top-left fit control.
 */
export function clearFitControlVertically(map: ClearanceMap, popupEl: HTMLElement): void {
  if (!isNarrowMap(map)) return;
  const container = map.getContainer?.();
  const control = container?.querySelector?.(".fit-control") as HTMLElement | null | undefined;
  if (!container || !control) return;
  const controlBottom = control.getBoundingClientRect().bottom;
  const popupTop = popupEl.getBoundingClientRect().top;
  const delta = controlBottom + CONTROL_CLEARANCE_PX - popupTop;
  if (delta > 0) {
    // A negative y moves content up, so the view pans down and the popup
    // moves below the control.
    map.panBy([0, -delta], { animate: false });
  }
}
