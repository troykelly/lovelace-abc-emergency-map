/**
 * View-only "open in another map" handoff for a selected person, device
 * tracker or zone (#139).
 *
 * Safety boundary: the card makes no statement that a place or a route is
 * safe. Links are view only (never directions) and are created only after the
 * user activates the trigger, so no coordinates are placed in a link, href or
 * request before that. Warning and incident areas never get this action.
 */
import { createElement } from "./safe-content";
import { french, type CardLocale } from "./ha-locale";

export type MapPlatform = "ios" | "android" | "other";

export interface MapLink {
  label: string;
  href: string;
  newTab: boolean;
  primary: boolean;
}

let panelCounter = 0;

/** Bubbling event fired when the handoff panel opens or closes. */
export const HANDOFF_RESIZE_EVENT = "map-handoff-resize";

/** True while an input method composes a key; keyCode 229 marks it where isComposing is not set. */
export function composing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

/** Gap between the popup top and the map top (px). */
const FIT_TOP_PX = 8;
/** Popup margins, tip and top gap that the scroll area leaves free (px). */
const FIT_CHROME_PX = 56;

type FitMap = {
  getContainer?: () => HTMLElement | undefined;
  panBy: (offset: [number, number], options?: object) => unknown;
  on?: (event: string, fn: () => void) => unknown;
  off?: (event: string, fn: () => void) => unknown;
};

/** Time after a popup opens in which a map move re-fits it (ms). */
const SETTLE_WINDOW_MS = 1000;

const fitBound = new WeakSet<HTMLElement>();
const settleHandlers = new WeakMap<object, () => void>();

/** Shows the "more below" cue only while the scroll area has content below. */
function syncCue(content: HTMLElement | null | undefined): void {
  const cue = content?.querySelector<HTMLElement>(".map-handoff-cue");
  if (!content || !cue) return;
  cue.hidden = !(content.scrollTop + content.clientHeight < content.scrollHeight - 1);
}

/**
 * Keeps a handoff popup, collapsed or expanded, inside the map: the popup content scrolls
 * within the map height, and the map pans down when the popup top is cut off.
 * Autopan is off at narrow width (#209), so this does not depend on it.
 */
export function fitHandoffPopup(map: FitMap, popupEl: HTMLElement): void {
  const container = map.getContainer?.();
  const content = popupEl.querySelector<HTMLElement>(".leaflet-popup-content");
  if (!container || !content) return;
  const mapRect = container.getBoundingClientRect();
  // Collapsed and expanded popups with a handoff share one placement: a long
  // title and the Close control must never sit above the map top (#139).
  if (!popupEl.querySelector(".map-handoff")) return;
  content.style.maxHeight = mapRect.height > 0 ? `${Math.round(mapRect.height) - FIT_CHROME_PX}px` : "";
  content.style.overflowY = "auto";
  syncCue(content);
  const popupRect = popupEl.getBoundingClientRect();
  let floor = mapRect.top + FIT_TOP_PX;
  // The top-right count badge sits above popups; keep the popup top (and its
  // close button) below it when they share columns.
  const badge = container.parentElement?.querySelector<HTMLElement>(".badge-top-right");
  if (badge) {
    const b = badge.getBoundingClientRect();
    if (b.left < popupRect.right && b.right > popupRect.left) floor = Math.max(floor, b.bottom + FIT_TOP_PX);
  }
  const reserved = floor - mapRect.top - FIT_TOP_PX;
  if (reserved > 0) content.style.maxHeight = `${Math.max(120, Math.round(mapRect.height) - FIT_CHROME_PX - reserved)}px`;
  const overflow = popupEl.getBoundingClientRect().top - floor;
  // Leaflet anchors the popup bottom, so the height cap shrinks a popup from its
  // top. A first open can then stop lower than a later open, or below the map.
  // A capped popup uses all the room, so its top belongs on the floor (#298).
  const capped = content.scrollHeight > content.clientHeight;
  if (overflow < 0 || (overflow >= 1 && capped)) map.panBy([0, Math.floor(overflow)], { animate: false });
  syncCue(content);
}

/** Call on each popup open. Resets the size and follows panel changes once per popup. */
export function bindHandoffFit(map: FitMap, popupEl: HTMLElement | undefined): void {
  if (!popupEl) return;
  // Fit again after the next layout, in case the popup size was not final
  // at open or click time. A popup that has left the DOM is skipped.
  const refit = () => {
    fitHandoffPopup(map, popupEl);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (popupEl.isConnected) fitHandoffPopup(map, popupEl);
      });
    }
  };
  refit();
  // A map animation that is still running at open (for example a view change
  // just before the popup opens) can move the popup out of the map after the
  // first fit. Fit again on each move end during a short window only, so a
  // deliberate user pan later is never undone.
  if (map.on && map.off) {
    const until = Date.now() + SETTLE_WINDOW_MS;
    let fitting = false;
    const onMoveEnd = () => {
      if (!popupEl.isConnected || Date.now() > until) {
        map.off?.("moveend", onMoveEnd);
        return;
      }
      // Our own pan ends in a move end: do not follow it.
      if (fitting) return;
      fitting = true;
      try {
        fitHandoffPopup(map, popupEl);
      } finally {
        fitting = false;
      }
    };
    const previous = settleHandlers.get(map);
    if (previous) map.off("moveend", previous);
    settleHandlers.set(map, onMoveEnd);
    map.on("moveend", onMoveEnd);
  }
  if (fitBound.has(popupEl)) return;
  fitBound.add(popupEl);
  popupEl.addEventListener(HANDOFF_RESIZE_EVENT, refit);
}

/**
 * Detects the platform only to choose which maps-app link is offered.
 * iPadOS reports a Macintosh user agent; touch support separates it.
 */
export function detectMapPlatform(userAgent: string, maxTouchPoints = 0): MapPlatform {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  return "other";
}

function currentPlatform(): MapPlatform {
  if (typeof navigator === "undefined") return "other";
  return detectMapPlatform(navigator.userAgent ?? "", navigator.maxTouchPoints ?? 0);
}

/** True for finite, in-range WGS84 coordinates. */
export function validHandoffCoordinates(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function coordinate(value: number): string {
  // Fixed decimals avoid exponent notation and never carry a name or ID.
  return value.toFixed(5);
}

/**
 * Builds the view-only links for valid coordinates. Only coordinates are
 * included: never a name, entity ID or history. No link requests directions.
 */
export function buildMapLinks(latitude: number, longitude: number, platform: MapPlatform, locale?: CardLocale): MapLink[] {
  const lat = coordinate(latitude);
  const lon = coordinate(longitude);
  const isFrench = french(locale);
  const links: MapLink[] = [];
  if (platform === "ios") {
    links.push({
      label: isFrench ? "Plans d’Apple (affichage seul)" : "Apple Maps (view only)",
      href: `https://maps.apple.com/?ll=${lat},${lon}&q=${lat},${lon}`,
      newTab: false,
      primary: true,
    });
  } else if (platform === "android") {
    links.push({
      label: isFrench ? "Application de cartes (affichage seul)" : "Maps app (view only)",
      href: `geo:${lat},${lon}?q=${lat},${lon}`,
      newTab: false,
      primary: true,
    });
  }
  links.push({
    label: isFrench ? "OpenStreetMap dans le navigateur (affichage seul) ↗" : "OpenStreetMap in browser (view only) ↗",
    href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
    newTab: true,
    primary: links.length === 0,
  });
  return links;
}

const handoffUpdaters = new WeakMap<HTMLElement, (latitude: number, longitude: number) => void>();

/**
 * Gives an existing handoff a new destination without rebuilding its controls.
 * False when it cannot: no trigger, or coordinates that are not valid.
 */
export function updateMapHandoff(root: HTMLElement, latitude: unknown, longitude: unknown): boolean {
  const update = handoffUpdaters.get(root);
  if (!update || !validHandoffCoordinates(latitude, longitude)) return false;
  update(latitude as number, longitude as number);
  return true;
}

/**
 * Creates the handoff control: a trigger button and, after activation, an
 * inline panel with a fixed caution, a disclosure and the view-only links.
 * Invalid coordinates give a plain reason line and no trigger.
 */
export function createMapHandoff(
  latitude: unknown,
  longitude: unknown,
  locale?: CardLocale,
  platform: MapPlatform = currentPlatform()
): HTMLElement {
  const isFrench = french(locale);
  const root = createElement("div", "map-handoff");

  if (!validHandoffCoordinates(latitude, longitude)) {
    root.appendChild(createElement("p", "map-handoff-reason",
      isFrench ? "Aucun lien de carte\u00a0: les coordonnées ne sont pas valides." : "No map link: coordinates are not valid."));
    return root;
  }
  let lat = latitude as number;
  let lon = longitude as number;

  const panelId = `map-handoff-panel-${++panelCounter}`;
  const trigger = createElement("button", "map-handoff-trigger");
  trigger.type = "button";
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", panelId);
  trigger.appendChild(createElement("span", undefined, isFrench ? "Voir dans une autre carte" : "View in another map"));
  const chevron = createElement("span", "map-handoff-chevron", "▾");
  chevron.setAttribute("aria-hidden", "true");
  trigger.appendChild(chevron);
  root.appendChild(trigger);

  let panel: HTMLElement | undefined;
  let footerEl: HTMLElement | undefined;
  let scroller: HTMLElement | null = null;

  const onScroll = () => syncCue(scroller);
  const onScrollerKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || composing(event)) return;
    // First Escape closes only the panel; the next one reaches the map.
    event.stopPropagation();
    event.preventDefault();
    collapse();
  };
  const releaseScroller = () => {
    if (!scroller) return;
    scroller.removeEventListener("scroll", onScroll);
    scroller.removeEventListener("keydown", onScrollerKey);
    scroller.removeAttribute("tabindex");
    scroller.removeAttribute("role");
    scroller.removeAttribute("aria-label");
    scroller = null;
  };

  const resized = () => root.dispatchEvent(new CustomEvent(HANDOFF_RESIZE_EVENT, { bubbles: true }));

  const collapse = () => {
    if (!panel) return;
    panel.remove();
    footerEl?.remove();
    footerEl = undefined;
    panel = undefined;
    // A scrolled expanded popup must not leave the title scrolled out of view.
    if (scroller) scroller.scrollTop = 0;
    releaseScroller();
    trigger.setAttribute("aria-expanded", "false");
    chevron.textContent = "▾";
    resized();
    // preventScroll: focus must not scroll the map container and push the title out of view.
    trigger.focus({ preventScroll: true });
  };

  const coordinates = () => `${isFrench ? "Coordonnées\u00a0:" : "Coordinates:"} ${coordinate(lat)}, ${coordinate(lon)}`;

  handoffUpdaters.set(root, (newLat, newLon) => {
    lat = newLat;
    lon = newLon;
    if (!panel) return;
    panel.querySelector(".map-handoff-coordinates")!.textContent = coordinates();
    const links = buildMapLinks(lat, lon, platform, locale);
    panel.querySelectorAll<HTMLAnchorElement>(".map-handoff-link").forEach((anchor, i) => { anchor.href = links[i].href; });
  });

  const expand = () => {
    panel = createElement("div", "map-handoff-panel");
    panel.id = panelId;
    panel.setAttribute("role", "region");
    const headingId = `${panelId}-heading`;
    panel.setAttribute("aria-labelledby", headingId);

    const heading = createElement("h4", "map-handoff-heading",
      isFrench ? "Ouvrir ce lieu dans une autre carte" : "Open this place in another map");
    heading.id = headingId;
    heading.tabIndex = -1;
    panel.appendChild(heading);

    panel.appendChild(createElement("p", "map-handoff-caution", isFrench
      ? "Affichage seul. Cette carte ne vérifie pas si ce lieu, ou un itinéraire vers ce lieu, est sûr. Consultez les alertes officielles avant de vous déplacer. En cas de danger, appelez le 000."
      : "View only. This card does not check whether this place, or a route to it, is safe. Check official warnings before you travel. In danger, call 000."));
    panel.appendChild(createElement("p", "map-handoff-note", isFrench
      ? "Le service de cartes choisi reçoit ces coordonnées. Le nom et l’identifiant de l’entité ne sont pas envoyés."
      : "The map service you choose receives these coordinates. The name and entity ID are not sent."));
    panel.appendChild(createElement("p", "map-handoff-note map-handoff-coordinates", coordinates()));

    const links = buildMapLinks(lat, lon, platform, locale);
    for (const link of links) {
      const anchor = createElement("a", link.primary ? "map-handoff-link primary" : "map-handoff-link", link.label);
      anchor.href = link.href;
      anchor.rel = "noopener noreferrer";
      if (link.newTab) anchor.target = "_blank";
      panel.appendChild(anchor);
    }
    if (links.length > 1) {
      panel.appendChild(createElement("p", "map-handoff-note", isFrench
        ? "Si aucune application de cartes ne s’ouvre, utilisez le lien du navigateur."
        : "If no maps app opens, use the browser link."));
    }

    // Only the safe exits are pinned: the scroll cue and Cancel.
    const footer = createElement("div", "map-handoff-footer");
    const cue = createElement("div", "map-handoff-cue", isFrench ? "Suite ci-dessous ▾ Faites défiler pour voir les liens" : "More below ▾ Scroll for links");
    cue.setAttribute("aria-hidden", "true");
    cue.hidden = true;
    footer.appendChild(cue);
    const cancel = createElement("button", "map-handoff-cancel", isFrench ? "Annuler" : "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", (event) => {
      // The clicked node is removed here. Without this, Leaflet no longer finds
      // it inside the popup, reads a map click and closes the whole popup.
      event.stopPropagation();
      collapse();
    });
    footer.appendChild(cancel);
    footerEl = footer;

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || composing(event)) return;
      // Collapse only the panel; do not let the map close the whole popup.
      event.stopPropagation();
      event.preventDefault();
      collapse();
    };
    // Cancel is outside the panel, so the footer needs the same handler.
    panel.addEventListener("keydown", onEscape);
    footer.addEventListener("keydown", onEscape);

    root.appendChild(panel);
    // Sibling of the panel: with `display: contents` on the root, the scroll area is its sticky container.
    root.appendChild(footer);
    // The popup content is the one scroll area: make it keyboard reachable and named.
    scroller = root.closest<HTMLElement>(".leaflet-popup-content");
    if (scroller) {
      scroller.tabIndex = 0;
      scroller.setAttribute("role", "region");
      scroller.setAttribute("aria-label", isFrench ? "Détails du lieu et lien vers une autre carte" : "Place details and map handoff");
      scroller.addEventListener("scroll", onScroll);
      scroller.addEventListener("keydown", onScrollerKey);
      scroller.scrollTop = 0;
    }
    trigger.setAttribute("aria-expanded", "true");
    chevron.textContent = "▴";
    resized();
    // preventScroll: focus must not scroll the map container itself.
    heading.focus({ preventScroll: true });
    syncCue(scroller);
  };

  trigger.addEventListener("click", () => {
    if (panel) collapse();
    else expand();
  });

  return root;
}
