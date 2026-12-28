/**
 * Shared zoom/fit control clearance for map popups (#202).
 *
 * Incident polygon popups and entity marker popups both call these helpers, so
 * the two stay identical: the same autoPan options at each width, and the same
 * post-open horizontal and vertical clear of the top-left control column.
 */

import { removeSelectionControl, revealFocusedMarker } from "./focus-reveal";
import { refreshPopupCue } from "./incident-popup";

/** Right edge of the top-left zoom/fit control column (x 19..67 at 390px). */
export const CONTROL_COLUMN_RIGHT_PX = 67;
/** Clearance kept between the control column and an open popup (px). */
export const CONTROL_CLEARANCE_PX = 12;
/** Map width (px) at or below which the popup needs the narrow clearance. */
export const NARROW_MAP_WIDTH_PX = 480;
/** Set on the map container while a popup is open (#129). */
export const POPUP_OPEN_CLASS = "popup-open";
/** Smallest scroll region kept when a popup is shortened to fit (px). */
const MIN_SCROLL_REGION_PX = 48;
/** Gap kept between an open popup and the attribution (px). */
const ATTRIBUTION_CLEARANCE_PX = 8;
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
export type ClearancePopup = {
  getElement?: () => HTMLElement | undefined;
  options?: { maxWidth?: number; minWidth?: number };
  update?: () => unknown;
};

/** Re-measure on open and resize, not only when a layer is first bound. */
export function refreshPopupSize(map: ClearanceMap, popup: ClearancePopup): void {
  if (!popup.options || !popup.update) return;
  const options = popupAutoPanOptions(map);
  const maxWidth = options.maxWidth ?? 260;
  const minWidth = options.minWidth ?? 200;
  (popup.options as { autoPanPaddingTopLeft?: [number, number] }).autoPanPaddingTopLeft = options.autoPanPaddingTopLeft;
  // update() re-attaches the content, which drops focus and scroll: only for a new width.
  if (popup.options.maxWidth === maxWidth && popup.options.minWidth === minWidth) return;
  popup.options.maxWidth = maxWidth;
  popup.options.minWidth = minWidth;
  const popupEl = popup.getElement?.();
  const region = popupEl?.querySelector?.(".incident-popup-scroll") as HTMLElement | null | undefined;
  const scrolled = region?.scrollTop ?? 0;
  const active = (popupEl?.getRootNode?.() as ShadowRoot | Document | undefined)?.activeElement as HTMLElement | null | undefined;
  const focused = active && popupEl?.contains(active) ? active : undefined;
  popup.update();
  if (region) region.scrollTop = scrolled;
  focused?.focus({ preventScroll: true });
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
 * Leaflet popup options that keep a popup clear of the control column. Leaflet's
 * autoPan is off at every width (#129): its animated pan and its moveend re-pans
 * competed with the card's clear and could push a popup out of the map.
 * clearControlColumn is the only placement owner.
 */
export function popupAutoPanOptions(map: ClearanceMap): {
  autoPanPaddingTopLeft: [number, number];
  autoPanPaddingBottomRight: [number, number];
  autoPan: false;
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
    autoPan: false,
  };
}

/**
 * Map height (px) kept clear below an incident popup for its marker or polygon
 * (#116 Gate 2): a whole marker, or the lower part of a polygon with its boundary.
 */
export const GEOMETRY_CONTEXT_PX = 140;

/** Gap kept between a top-right count badge and a popup below it (px). */
const BADGE_CLEARANCE_PX = 8;
/** Gap kept between an open popup and the right edge of the map (px). */
const POPUP_RIGHT_GAP_PX = 8;

/** Rounds a pan away from zero, ignoring floating point noise. */
const wholePixels = (value: number): number => Math.sign(value) * Math.ceil(Math.abs(value) - 0.01);

/**
 * The only placement owner of an open popup (#129): one measurement and at most
 * one pan, never a zoom and never a later correction.
 *
 * Horizontal: clear of the top-left control column, then inside the right edge.
 * Vertical: below the map top, a badge it would run under and (when it cannot
 * clear the column) the fit control; above the attribution. The top wins when a
 * popup cannot fit, because it holds the warning header and Close.
 *
 * A first open also prefers the popup below the fit control (#202), but leaves
 * GEOMETRY_CONTEXT_PX of map for a horizontally clear popup (#116 Gate 2).
 * `minimal` (resize, re-fit, data reopen) keeps the chosen camera and only
 * restores a popup that is no longer safe.
 */
export function clearControlColumn(map: ClearanceMap, popup: ClearancePopup, { minimal = false } = {}): void {
  refreshPopupSize(map, popup);
  const popupEl = popup.getElement?.();
  const container = map.getContainer?.();
  if (!popupEl || !container) return;
  const mapRect = container.getBoundingClientRect();
  // Measure at the stylesheet height first, so a larger map restores the room.
  const region = popupEl.querySelector?.(".incident-popup-scroll") as HTMLElement | null | undefined;
  const scrolled = region?.scrollTop ?? 0;
  if (region) region.style.maxHeight = "";
  // The scroll cue is part of the popup height: show it before measuring.
  refreshPopupCue(popupEl);
  let popupRect = popupEl.getBoundingClientRect();
  // A hidden Fit all control (#135) has nothing to clear.
  const hidden = !!container.classList?.contains?.("fit-control-suppressed");
  const control = container.querySelector?.(".fit-control") as HTMLElement | null | undefined;
  const controlRect = hidden ? undefined : control?.getBoundingClientRect();
  const columnRight = mapRect.left + CONTROL_CLEARANCE_PX
    + Math.max(CONTROL_COLUMN_RIGHT_PX, controlRect ? controlRect.right - mapRect.left : 0);

  // Positive dx and dy move the popup right and down.
  let dx = Math.max(0, columnRight - popupRect.left);
  const overflow = popupRect.right + dx - (mapRect.right - POPUP_RIGHT_GAP_PX);
  if (overflow > 0) dx -= Math.max(0, Math.min(overflow, popupRect.left + dx - columnRight));
  dx = wholePixels(dx);
  const left = popupRect.left + dx;
  const right = popupRect.right + dx;

  let topFloor = mapRect.top + CONTROL_CLEARANCE_PX;
  const badge = (container as { parentElement?: Element | null }).parentElement
    ?.querySelector?.(".badge-top-right") as HTMLElement | null | undefined;
  if (badge) {
    const b = badge.getBoundingClientRect();
    if (b.left < right && b.right > left) topFloor = Math.max(topFloor, b.bottom + BADGE_CLEARANCE_PX);
  }
  const belowControl = controlRect ? controlRect.bottom + CONTROL_CLEARANCE_PX : topFloor;
  if (left < columnRight - 1) topFloor = Math.max(topFloor, belowControl);
  const attribution = container.querySelector?.(".leaflet-control-attribution") as HTMLElement | null | undefined;
  const lowest = attribution
    ? attribution.getBoundingClientRect().top - ATTRIBUTION_CLEARANCE_PX
    : mapRect.bottom - POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT[1];
  // Too tall for the free height (a short map, a wrapped attribution): shorten the
  // one scroll region, so all the advice stays reachable there.
  const excess = popupRect.bottom - popupRect.top - (lowest - topFloor);
  if (region && excess > 0) {
    region.style.maxHeight = `${Math.max(MIN_SCROLL_REGION_PX, Math.floor(region.clientHeight - excess))}px`;
    popupRect = popupEl.getBoundingClientRect();
  }
  if (region) region.scrollTop = scrolled;

  let dy = Math.max(0, topFloor - popupRect.top);
  if (!minimal && control) {
    let preferred = (hidden ? mapRect.top + CONTROL_CLEARANCE_PX : belowControl) - popupRect.top;
    // A popup that needed no sideways move cannot cover the control: cap the move.
    if (hidden || popupRect.left >= columnRight - 1) {
      preferred = Math.min(preferred, mapRect.bottom - GEOMETRY_CONTEXT_PX - popupRect.bottom);
    }
    dy = Math.max(dy, preferred);
  }
  dy = wholePixels(Math.max(topFloor - popupRect.top, Math.min(dy, lowest - popupRect.bottom)));

  // Keep a keyboard opener's painted focus ring in view when the popup's
  // preferred below-control position would otherwise pan it off the map.
  const active = (container.getRootNode?.() as Document | ShadowRoot | undefined)?.activeElement;
  if (active?.classList.contains("entity-marker") && container.contains(active) && active.matches(":focus-visible")) {
    const pin = active.getBoundingClientRect();
    const limit = Math.floor(mapRect.bottom - 12 - pin.bottom);
    if (limit < dy && popupRect.top + limit >= topFloor) dy = limit;
  }

  // panBy moves the view, so content moves the opposite way.
  if (dx !== 0 || dy !== 0) map.panBy([0 - dx, 0 - dy], { animate: false });
}

const focusPanBound = new WeakSet<HTMLElement>();

/** Now, and again once the browser has done its own focus scroll. */
function revealAfterFocus(map: FocusMap): void {
  revealFocusedMarker(map.getContainer?.(), { scroll: true });
  requestAnimationFrame(() => revealFocusedMarker(map.getContainer?.(), { scroll: true }));
}

type FocusMap = {
  getContainer?: () => HTMLElement | undefined;
  panInside?: (latlng: never, options: object) => unknown;
};

type FocusMarker = {
  getElement?: () => HTMLElement | undefined;
  getLatLng?: () => unknown;
  options?: { icon?: { options?: { iconSize?: unknown; iconAnchor?: unknown } } };
};

/**
 * Replaces Leaflet's autoPanOnFocus (#129): a focused marker is panned into view
 * as before, but never while a popup is open, so keyboard traversal cannot push
 * the popup and its Close control out of the map. A marker that is still hidden
 * is then named by revealFocusedMarker. Markers that use this must be created
 * with `autoPanOnFocus: false`.
 */
export function panOnMarkerFocus(map: FocusMap, marker: FocusMarker): void {
  const el = marker.getElement?.();
  if (!el || focusPanBound.has(el)) return;
  focusPanBound.add(el);
  el.addEventListener("blur", () => removeSelectionControl(el));
  el.addEventListener("focus", () => {
    const latlng = marker.getLatLng?.();
    if (map.getContainer?.()?.classList.contains(POPUP_OPEN_CLASS) || !latlng) {
      revealAfterFocus(map);
      return;
    }
    const icon = marker.options?.icon?.options;
    const size = (icon?.iconSize ?? [0, 0]) as [number, number];
    const anchor = (icon?.iconAnchor ?? [0, 0]) as [number, number];
    const focusGutter = 10;
    const container = map.getContainer?.();
    const footer = container?.querySelector?.(".leaflet-control-attribution")?.getBoundingClientRect().height ?? 0;
    map.panInside?.(latlng as never, {
      paddingTopLeft: [anchor[0] + focusGutter, anchor[1] + focusGutter],
      paddingBottomRight: [size[0] - anchor[0] + focusGutter, size[1] - anchor[1] + focusGutter + footer],
      animate: false,
    });
    revealAfterFocus(map);
  });
}
