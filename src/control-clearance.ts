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
  on?: (event: string, fn: () => void) => unknown;
  off?: (event: string, fn: () => void) => unknown;
};

/** Pending one-shot settled re-clear per map, so reopening never stacks listeners (#202). */
const pendingSettledClear = new WeakMap<object, () => void>();

/** Minimal popup surface the helpers need. */
export type ClearancePopup = {
  getElement?: () => HTMLElement | undefined;
  options?: { maxWidth?: number; minWidth?: number };
  update?: () => unknown;
};

/** Re-measure on open and resize, not only when a layer is first bound. */
export function refreshPopupSize(map: ClearanceMap, popup: ClearancePopup): void {
  if (!popup.options || !popup.update) return;
  const options = popupAutoPanOptions(map);
  popup.options.maxWidth = options.maxWidth ?? 260;
  popup.options.minWidth = options.minWidth ?? 200;
  (popup.options as { autoPanPaddingTopLeft?: [number, number] }).autoPanPaddingTopLeft = options.autoPanPaddingTopLeft;
  popup.update();
}

/** Smallest popup content width (px) that keeps agency text readable and upright (#135). */
export const MIN_READABLE_POPUP_WIDTH_PX = 140;

/**
 * True when an expanded Fit all control leaves less than a readable popup width
 * on a narrow map (#135). Wide-label locales at 320px reach this; the card then
 * hides Fit all while the popup is open, as it does for place handoffs (#139).
 */
export function fitControlCrowdsPopup(map: ClearanceMap): boolean {
  if (!isNarrowMap(map)) return false;
  const container = map.getContainer?.();
  const control = container?.querySelector?.(".fit-control");
  if (!container || !control) return false;
  const available = container.getBoundingClientRect().right - control.getBoundingClientRect().right
    - CONTROL_CLEARANCE_PX - 8 - 26;
  return available < MIN_READABLE_POPUP_WIDTH_PX;
}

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
  maxWidth?: number;
  minWidth?: number;
} {
  const narrow = isNarrowMap(map);
  const top = narrow ? POPUP_AUTOPAN_TOP_NARROW_PX : POPUP_AUTOPAN_TOP_PX;
  const container = map.getContainer?.();
  const control = container?.querySelector?.(".fit-control");
  const hidden = !!container?.classList?.contains?.("fit-control-suppressed");
  const available = narrow && container && control
    ? container.getBoundingClientRect().right
      - (hidden ? container.getBoundingClientRect().left + CONTROL_COLUMN_RIGHT_PX : control.getBoundingClientRect().right)
      - CONTROL_CLEARANCE_PX - 8 - 26
    : 260;
  const width = Math.max(100, Math.min(260, Math.floor(available)));
  // Fit all is wider than the zoom column; autopan must clear it too (#129).
  const controlRight = !narrow && !hidden && container && control
    ? control.getBoundingClientRect().right - container.getBoundingClientRect().left + CONTROL_CLEARANCE_PX
    : 0;
  return {
    ...(narrow && width < 260 ? { maxWidth: width, minWidth: Math.min(200, width) } : {}),
    autoPanPaddingTopLeft: [Math.max(POPUP_AUTOPAN_PADDING_LEFT_PX, Math.ceil(controlRight)), top],
    autoPanPaddingBottomRight: POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT,
    ...(narrow ? { autoPan: false as const } : {}),
  };
}

/**
 * After a popup opens, pans the map so the popup clears the zoom/fit control
 * column horizontally (#98 r3), then vertically at narrow width (#208).
 */
export function clearControlColumn(map: ClearanceMap, popup: ClearancePopup): void {
  refreshPopupSize(map, popup);
  const popupEl = popup.getElement?.();
  const container = map.getContainer?.();
  if (!popupEl || !container) return;
  const mapRect = container.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  // Column right edge in container coordinates, from the open-time layout.
  const control = container.querySelector?.(".fit-control");
  const measuredRight = container.classList?.contains?.("fit-control-suppressed")
    ? undefined
    : control?.getBoundingClientRect().right;
  const columnRight = Math.max(CONTROL_COLUMN_RIGHT_PX,
    measuredRight === undefined ? 0 : measuredRight - mapRect.left) + CONTROL_CLEARANCE_PX;
  const popupLeftInMap = popupRect.left - mapRect.left;
  const shortfall = columnRight - popupLeftInMap;
  if (shortfall > 0) {
    // panBy moves the view; a negative x moves content right, so the popup
    // slides away from the column.
    map.panBy([-shortfall, 0], { animate: false });
  }
  keepPopupInsideRight(map, popupEl, columnRight);
  clearFitControlVertically(map, popupEl);
  scheduleSettledVerticalClear(map, popupEl);
}

/**
 * Narrow width keeps autoPan off, so the immediate clear is final there. At
 * wide width Leaflet's autoPan can re-pan the popup under the control after
 * the immediate clear (#202). Re-run the vertical clear once on the next
 * moveend, which runs after that autoPan settles. The listener removes itself
 * and is replaced, not stacked, when the popup reopens. A popup that has left
 * the DOM is skipped so a close never pans the map.
 */
export function scheduleSettledVerticalClear(map: ClearanceMap, popupEl: HTMLElement): void {
  if (isNarrowMap(map) || !map.on || !map.off) return;
  const previous = pendingSettledClear.get(map);
  if (previous) map.off("moveend", previous);
  const settle = (): void => {
    map.off?.("moveend", settle);
    if (pendingSettledClear.get(map) === settle) pendingSettledClear.delete(map);
    if ((popupEl as { isConnected?: boolean }).isConnected === false) return;
    panPopupBelowFitControl(map, popupEl);
  };
  pendingSettledClear.set(map, settle);
  map.on("moveend", settle);
}

/**
 * Every width (#202): pans the map down so the popup top sits
 * CONTROL_CLEARANCE_PX below the bottom of the top-left fit control. Only an
 * overlapping popup moves (delta > 0); a popup already clear is left alone.
 */
export function clearFitControlVertically(map: ClearanceMap, popupEl: HTMLElement): void {
  panPopupBelowFitControl(map, popupEl);
}

/**
 * Map height (px) kept clear below an incident popup for its marker or polygon
 * (#116 Gate 2): a whole marker, or the lower part of a polygon with its boundary.
 */
export const GEOMETRY_CONTEXT_PX = 140;

/** Gap kept between a top-right count badge and a popup below it (px). */
const BADGE_CLEARANCE_PX = 8;

/**
 * Pans so the popup top sits below the fit control. Width-independent (#202).
 *
 * A popup that is horizontally clear of the control column cannot cover the
 * control, so its downward pan is capped (#116 Gate 2): the popup bottom stays
 * GEOMETRY_CONTEXT_PX above the map bottom, so the clicked marker or polygon
 * stays in view below the tip. The popup top still stays inside the map. A popup
 * that overlaps the column horizontally gets the full clear, as before.
 */
function panPopupBelowFitControl(map: ClearanceMap, popupEl: HTMLElement): void {
  const container = map.getContainer?.();
  const control = container?.querySelector?.(".fit-control") as HTMLElement | null | undefined;
  if (!container || !control) return;
  // A hidden Fit all control (#135) has nothing to clear: only the map top and badge apply.
  const hidden = !!container.classList?.contains?.("fit-control-suppressed");
  const controlRect = control.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  const popupTop = popupRect.top;
  let delta = (hidden ? container.getBoundingClientRect().top : controlRect.bottom) + CONTROL_CLEARANCE_PX - popupTop;
  const clearOfColumn = hidden || popupRect.left >= controlRect.right + CONTROL_CLEARANCE_PX;
  if (clearOfColumn && delta > 0) {
    const mapRect = container.getBoundingClientRect();
    const contextCap = mapRect.bottom - GEOMETRY_CONTEXT_PX - popupRect.bottom;
    // The popup top stays inside the map and below a top-right count badge it
    // would run under (the badge sits above popups, z-index 800).
    let topFloor = mapRect.top + CONTROL_CLEARANCE_PX;
    const badge = (container as { parentElement?: Element | null }).parentElement
      ?.querySelector?.(".badge-top-right") as HTMLElement | null | undefined;
    if (badge) {
      const b = badge.getBoundingClientRect();
      if (b.left < popupRect.right && b.right > popupRect.left) {
        topFloor = Math.max(topFloor, b.bottom + BADGE_CLEARANCE_PX);
      }
    }
    const insideMapTop = topFloor - popupTop;
    delta = Math.min(delta, Math.max(contextCap, insideMapTop));
  }
  if (delta > 0) {
    // A negative y moves content up, so the view pans down and the popup
    // moves below the control.
    map.panBy([0, -delta], { animate: false });
  }

}

/** Gap kept between an open popup and the right edge of the map (px). */
const POPUP_RIGHT_GAP_PX = 8;

/**
 * Narrow maps run with autoPan off, so a popup opened near the right edge can
 * clip (#135). Pan the view left until the popup is inside the map, but never
 * so far that it slides under the control column.
 */
function keepPopupInsideRight(map: ClearanceMap, popupEl: HTMLElement, columnRight: number): void {
  if (!isNarrowMap(map)) return;
  const container = map.getContainer?.();
  if (!container) return;
  const mapRect = container.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  let overflow = popupRect.right - (mapRect.right - POPUP_RIGHT_GAP_PX);
  // After the pan the left edge must stay at or beyond the control column.
  overflow = Math.min(overflow, popupRect.left - mapRect.left - columnRight);
  if (overflow > 0) map.panBy([overflow, 0], { animate: false });
}
