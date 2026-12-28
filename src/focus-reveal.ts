/**
 * Keeps the keyboard selection visible (#129).
 *
 * An open popup, a control, the badge, the attribution or the map edge can hide
 * the focused marker. The marker always stays on its geographic place, and the
 * camera and the popup stay where they are. A separate control, which is not a
 * marker and has no place on the map, then names the selection. Focus stays on
 * the marker, so the native Tab order is unchanged.
 */

/** Visible text of the selection control, localized by the marker's owner. */
export const FOCUS_LABEL_ATTR = "data-focus-label";
export const FOCUS_TOOLTIP_ATTR = "data-focus-tooltip";
/** Set on a focused marker while the selection control stands in for it. */
export const FOCUS_SELECTED_ATTR = "data-focus-selected";
const CONTROL_CLASS = "focus-selection";
/** Room for the focus outline around the marker (px). */
const RING_PX = 8;
const STEP_PX = 4;
/** Cover of the marker's edge that does not hide it (px). */
const SLIVER_PX = 4;
/** Space between the control and the area edge (px). */
const EDGE_PX = 8;
/** Widths that are tried for the control, widest first (px). */
const WIDTHS = [260, 200, 160, 120, 96];

const CHROME = ".leaflet-control";
const POPUP_SURFACE = ".leaflet-popup-content-wrapper, .leaflet-popup-tip-container";
/** What the control never covers, also when a popup fills the map. */
const POPUP_ESSENTIALS = ".incident-popup-header, .entity-popup-title, .leaflet-popup-close-button, .leaflet-popup a, .leaflet-popup button";
const SIBLING_OBSTACLES = ".incident-badge, .basemap-neutral:not(.is-visually-hidden)";

type Box = { left: number; top: number; right: number; bottom: number };

const controls = new WeakMap<HTMLElement, HTMLElement>();

/** Shift only the popup surface. Leaflet still owns the anchor and camera. */
function clearMarkerRing(container: HTMLElement, map: Box, ring: Box, surface: HTMLElement): void {
  const popup = surface.closest<HTMLElement>(".leaflet-popup");
  if (!popup || !overlaps(surface.getBoundingClientRect(), ring)) return;
  const rect = surface.getBoundingClientRect();
  const blockers = boxes(container, CHROME);
  const edges = [ring, ...blockers];
  const xs = [0, ...edges.flatMap((box) => [box.left - rect.right - 2, box.right - rect.left + 2])];
  const ys = [0, ...edges.flatMap((box) => [box.top - rect.bottom - 2, box.bottom - rect.top + 2])];
  const moves = xs.flatMap((x) => ys.map((y) => ({ x, y }))).sort((a, b) =>
    Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  for (const { x, y } of moves) {
    const moved = { left: rect.left + x, top: rect.top + y, right: rect.right + x, bottom: rect.bottom + y };
    if (moved.left < map.left + 2 || moved.top < map.top + 2 || moved.right > map.right - 2 ||
      moved.bottom > map.bottom - 2 || overlaps(moved, ring) || blockers.some((b) => overlaps(moved, b))) continue;
    popup.style.translate = `${x}px ${y}px`;
    popup.classList.add("keyboard-popup-offset");
    return;
  }
}

export function restorePopup(container: Element | null | undefined): void {
  const popup = container?.querySelector<HTMLElement>(".keyboard-popup-offset");
  popup?.style.removeProperty("translate");
  popup?.classList.remove("keyboard-popup-offset");
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const inset = (b: Box, by: number): Box =>
  ({ left: b.left + by, top: b.top + by, right: b.right - by, bottom: b.bottom - by });

function boxes(container: HTMLElement, selector: string): Box[] {
  const found = [
    ...container.querySelectorAll<HTMLElement>(selector),
    ...(container.parentElement?.querySelectorAll<HTMLElement>(SIBLING_OBSTACLES) ?? []),
  ];
  const suppressed = container.classList.contains("fit-control-suppressed");
  return found
    // A closed popup stays in the DOM while Leaflet fades it out.
    .filter((el) => el.closest<HTMLElement>(".leaflet-popup")?.style.opacity !== "0")
    .filter((el) => !(suppressed && el.classList.contains("fit-control")))
    .map((el) => el.getBoundingClientRect())
    .filter((box) => box.right > box.left && box.bottom > box.top);
}

/** Removes the selection control that stands in for a marker. */
export function removeSelectionControl(marker: HTMLElement): void {
  controls.get(marker)?.remove();
  controls.delete(marker);
  marker.removeAttribute(FOCUS_SELECTED_ATTR);
  marker.closest(".leaflet-container")?.classList.remove("has-keyboard-tooltip");
  marker.closest(".leaflet-container")?.querySelector(".keyboard-marker-tooltip")?.remove();
  marker.closest(".map-wrapper")?.nextElementSibling?.querySelector(".keyboard-marker-tooltip")?.remove();
}

/** A pointer focus draws no ring; only a warning opener always shows its focus. */
function showsFocus(el: HTMLElement): boolean {
  if (el.classList.contains("incident-keyboard-opener")) return true;
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** Everything the focused marker draws: the icon, its chip and its ring. */
function drawnBox(el: HTMLElement): Box {
  const parts = [el, ...el.querySelectorAll<HTMLElement>(".incident-keyboard-opener-chip")]
    .map((part) => part.getBoundingClientRect())
    .filter((box) => box.right > box.left && box.bottom > box.top);
  return {
    left: Math.min(...parts.map((b) => b.left)) - RING_PX,
    top: Math.min(...parts.map((b) => b.top)) - RING_PX,
    right: Math.max(...parts.map((b) => b.right)) + RING_PX,
    bottom: Math.max(...parts.map((b) => b.bottom)) + RING_PX,
  };
}

/**
 * The part of the map that is on screen now, below a sticky page header. The
 * header height is the marker's scroll margin (see styles).
 */
function onScreen(el: HTMLElement, map: Box): Box {
  const header = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  return {
    left: Math.max(map.left, 0),
    top: Math.max(map.top, header),
    right: Math.min(map.right, window.innerWidth),
    bottom: Math.min(map.bottom, window.innerHeight),
  };
}

/**
 * A button for the focused marker. It is pointer-only: the marker keeps focus
 * and its accessible name, and a press on the button is a press of Enter on it.
 */
function selectionControl(marker: HTMLElement, text: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = CONTROL_CLASS;
  button.tabIndex = -1;
  button.setAttribute("aria-hidden", "true");
  button.textContent = text;
  // The press must not move focus, drag the map or close an open popup.
  for (const type of ["pointerdown", "mousedown", "touchstart", "dblclick"]) {
    button.addEventListener(type, (event) => {
      event.stopPropagation();
      if (type === "mousedown") event.preventDefault();
    });
  }
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    marker.focus({ preventScroll: true });
    marker.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
  });
  return button;
}

/**
 * Puts the button in a clear spot of the area: low and central first. The spot
 * comes from the area only, never from the marker, so it implies no place.
 */
function dock(button: HTMLElement, container: HTMLElement, map: Box, area: Box, obstacles: Box[]): boolean {
  const room = area.right - area.left - 2 * EDGE_PX;
  for (const wanted of WIDTHS) {
    const width = Math.min(wanted, room);
    if (width <= 0) return false;
    button.style.width = `${width}px`;
    const height = button.getBoundingClientRect().height;
    const lefts = [(area.left + area.right - width) / 2, area.left + EDGE_PX, area.right - EDGE_PX - width];
    for (let top = area.bottom - EDGE_PX - height; top >= area.top; top -= STEP_PX) {
      for (const left of lefts) {
        const spot = { left, top, right: left + width, bottom: top + height };
        if (obstacles.some((o) => overlaps(spot, o))) continue;
        button.style.left = `${left - map.left - container.clientLeft}px`;
        button.style.top = `${top - map.top - container.clientTop}px`;
        return true;
      }
    }
  }
  return false;
}

/**
 * Shows the selection control of a map where its focused marker is hidden.
 * `scroll` is for the reader's own actions (focus, keyboard open, popup close):
 * the page then moves by the least needed. A redraw or resize never scrolls it.
 */
export function revealFocusedMarker(container: HTMLElement | undefined, { scroll = false } = {}): void {
  if (!container?.querySelectorAll) return;
  container.classList.remove("has-keyboard-tooltip");
  container.querySelector(".keyboard-marker-tooltip")?.remove();
  container.parentElement?.nextElementSibling?.querySelector(".keyboard-marker-tooltip")?.remove();
  container.querySelectorAll(`.${CONTROL_CLASS}`).forEach((control) => control.remove());
  container.querySelectorAll(`[${FOCUS_SELECTED_ATTR}]`).forEach((m) => m.removeAttribute(FOCUS_SELECTED_ATTR));
  const el = (container.getRootNode() as ShadowRoot | Document).activeElement as HTMLElement | null;
  if (!el || !container.contains(el) || !el.classList.contains("leaflet-marker-icon") || !showsFocus(el)) return;
  // Keep the popup fixed when focus leaves a marker. In particular pressing
  // Close moves focus on mousedown, before the click can activate the link.
  // Only another keyboard marker or popup close can change this placement.
  restorePopup(container);
  // Native focus scrolls the clipped map towards a marker outside it, which
  // shifts the whole map under the popup. The map moves by panning only.
  for (const box of [container, container.parentElement]) {
    if (box && (box.scrollLeft || box.scrollTop)) box.scrollLeft = box.scrollTop = 0;
  }
  // The reader's focus keeps an open popup on screen: a tall map can be higher
  // than the window.
  const popup = [...container.querySelectorAll<HTMLElement>(".leaflet-popup")]
    .find((p) => p.style.opacity !== "0")?.querySelector<HTMLElement>(".leaflet-popup-content-wrapper");
  if (scroll) popup?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  const own = el.getBoundingClientRect();
  if (own.right <= own.left || own.bottom <= own.top) return;

  const map = container.getBoundingClientRect();
  const place = drawnBox(el);
  const room = popup ? onScreen(el, map) : map;
  if (popup && el.classList.contains("entity-marker") && place.top >= room.top && place.bottom <= room.bottom &&
    place.left >= room.left && place.right <= room.right) clearMarkerRing(container, room, place, popup);
  const obstacles = boxes(container, `${CHROME}, ${POPUP_SURFACE}`);
  const fallback = container.parentElement?.nextElementSibling;
  const tooltipText = el.getAttribute(FOCUS_TOOLTIP_ATTR);
  if (place.left >= room.left && place.top >= room.top && place.right <= room.right && place.bottom <= room.bottom
    && !obstacles.some((o) => overlaps(inset(place, RING_PX + SLIVER_PX), o))) {
    if (scroll && !popup) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (tooltipText) {
      const tooltip = document.createElement("span");
      tooltip.className = "keyboard-marker-tooltip";
      tooltip.textContent = tooltipText;
      // The incident name is already in the focused marker's accessible name.
      tooltip.setAttribute("aria-hidden", "true");
      container.classList.add("has-keyboard-tooltip");
      container.append(tooltip);
      const pins = boxes(container, ".entity-marker:not(.zoom-hidden)");
      if (!dock(tooltip, container, map, room, [...obstacles, ...pins, place])) {
        tooltip.removeAttribute("style");
        if (fallback?.classList.contains("map-focus-caption")) fallback.append(tooltip);
        else tooltip.remove();
      }
    }
    return;
  }

  const text = el.getAttribute(FOCUS_LABEL_ATTR);
  if (!text) return;
  const button = selectionControl(el, text);
  container.appendChild(button);
  // On screen first, then clear of everything. A popup can fill a short window:
  // the control then sits on its scrolling body, never on its header, Close or
  // actions.
  const clear = [...obstacles, place];
  const essential = [...boxes(container, `${CHROME}, ${POPUP_ESSENTIALS}`), place];
  const placed = [onScreen(el, map), map].some((area) =>
    [clear, essential].some((avoid) => dock(button, container, map, area, avoid)));
  if (!placed) return button.remove();
  controls.set(el, button);
  el.setAttribute(FOCUS_SELECTED_ATTR, "");
  if (scroll && !popup) button.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
