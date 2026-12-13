/**
 * Keeps a keyboard-focused map marker visible (#129).
 *
 * An open popup, a control, the badge, the attribution or the map edge can hide
 * the focused marker. The camera and the popup stay where they are: the real,
 * focused marker element is moved on screen to the nearest clear spot, with its
 * name, until it loses focus or its true place is clear again.
 */

/** Set on a marker that is shown away from its place. */
export const FOCUS_PROXY_ATTR = "data-focus-proxy";
/** Accessible-name-independent text shown beside a moved marker. */
export const FOCUS_NAME_ATTR = "data-focus-name";
const LABEL_CLASS = "focus-proxy-label";
/** Room for the focus outline around the marker (px). */
const RING_PX = 6;
const STEP_PX = 4;

const OBSTACLES = ".leaflet-control, .leaflet-popup-content-wrapper, .leaflet-popup-tip-container";
const SIBLING_OBSTACLES = ".incident-badge, .basemap-status:not(.is-visually-hidden), .basemap-neutral:not(.is-visually-hidden)";

type Box = { left: number; top: number; right: number; bottom: number };

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function obstacleBoxes(container: HTMLElement): Box[] {
  const found = [
    ...container.querySelectorAll<HTMLElement>(OBSTACLES),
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

/** Puts a moved marker back on its place. */
export function restoreMarkerPlace(el: HTMLElement): void {
  const saved = el.getAttribute(FOCUS_PROXY_ATTR);
  if (saved === null) return;
  const [left = "", top = ""] = saved.split(",");
  el.style.marginLeft = left;
  el.style.marginTop = top;
  el.removeAttribute(FOCUS_PROXY_ATTR);
  el.querySelector(`.${LABEL_CLASS}`)?.remove();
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

/** Everything the focused marker draws: the icon, its chip and its name. */
function drawnBox(el: HTMLElement): Box {
  const parts = [el, ...el.querySelectorAll<HTMLElement>(`.incident-keyboard-opener-chip, .${LABEL_CLASS}`)]
    .map((part) => part.getBoundingClientRect())
    .filter((box) => box.right > box.left && box.bottom > box.top);
  return {
    left: Math.min(...parts.map((b) => b.left)) - RING_PX,
    top: Math.min(...parts.map((b) => b.top)) - RING_PX,
    right: Math.max(...parts.map((b) => b.right)) + RING_PX,
    bottom: Math.max(...parts.map((b) => b.bottom)) + RING_PX,
  };
}

/** The move (px) to the clear spot nearest the box, or undefined when none is clear. */
function nearestClear(box: Box, map: Box, obstacles: Box[]): [number, number] | undefined {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  let best: [number, number] | undefined;
  let distance = Infinity;
  for (let top = map.top; top + height <= map.bottom; top += STEP_PX) {
    for (let left = map.left; left + width <= map.right; left += STEP_PX) {
      const d = (left - box.left) ** 2 + (top - box.top) ** 2;
      if (d >= distance) continue;
      const spot = { left, top, right: left + width, bottom: top + height };
      if (obstacles.some((o) => overlaps(spot, o))) continue;
      best = [left - box.left, top - box.top];
      distance = d;
    }
  }
  return best;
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
 * Shows the focused marker of a map, where needed, away from what hides it.
 * `scroll` is for the reader's own actions (focus, popup close): the page then
 * moves by the least needed. A redraw or resize must never scroll the page.
 */
export function revealFocusedMarker(container: HTMLElement | undefined, { scroll = false } = {}): void {
  if (!container?.querySelectorAll) return;
  container.querySelectorAll<HTMLElement>(`[${FOCUS_PROXY_ATTR}]`).forEach(restoreMarkerPlace);
  const el = (container.getRootNode() as ShadowRoot | Document).activeElement as HTMLElement | null;
  if (!el || !container.contains(el) || !el.classList.contains("leaflet-marker-icon") || !showsFocus(el)) return;
  // Native focus scrolls the clipped map towards a marker outside it, which
  // shifts the whole map under the popup. The map moves by panning only.
  for (const box of [container, container.parentElement]) {
    if (box && (box.scrollLeft || box.scrollTop)) box.scrollLeft = box.scrollTop = 0;
  }
  // The reader's focus keeps an open popup on screen: a tall map can be higher
  // than the window, so the marker then comes to the popup, not the reverse.
  const popup = [...container.querySelectorAll<HTMLElement>(".leaflet-popup")]
    .find((p) => p.style.opacity !== "0")?.querySelector<HTMLElement>(".leaflet-popup-content-wrapper");
  if (scroll) popup?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  const own = el.getBoundingClientRect();
  if (own.right <= own.left || own.bottom <= own.top) return;

  const map = container.getBoundingClientRect();
  const obstacles = obstacleBoxes(container);
  const place = drawnBox(el);
  const room = popup ? onScreen(el, map) : map;
  if (place.left >= room.left && place.top >= room.top && place.right <= room.right && place.bottom <= room.bottom
    && !obstacles.some((o) => overlaps(place, o))) {
    if (scroll && !popup) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    return;
  }

  const saved = `${el.style.marginLeft},${el.style.marginTop}`;
  const name = el.getAttribute(FOCUS_NAME_ATTR);
  let label: HTMLElement | undefined;
  if (name) {
    label = document.createElement("span");
    label.className = LABEL_CLASS;
    label.setAttribute("aria-hidden", "true");
    label.textContent = name;
    el.appendChild(label);
  }
  el.setAttribute(FOCUS_PROXY_ATTR, saved);
  // A spot on screen first, so the page need not scroll the popup away. In each
  // area: the full name, a shorter one, one on the marker, then no name at all.
  let move: [number, number] | undefined;
  for (const area of [onScreen(el, map), map]) {
    for (const variant of ["", "is-compact", "is-over", "none"]) {
      if (move || (!label && variant)) break;
      if (label) {
        label.className = `${LABEL_CLASS} ${variant}`.trim();
        label.style.display = variant === "none" ? "none" : "";
      }
      move = nearestClear(drawnBox(el), area, obstacles);
    }
  }
  if (!move) return restoreMarkerPlace(el);
  el.style.marginLeft = `${(parseFloat(el.style.marginLeft) || 0) + move[0]}px`;
  el.style.marginTop = `${(parseFloat(el.style.marginTop) || 0) + move[1]}px`;
  if (scroll && !popup) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
