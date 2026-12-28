/**
 * Bounds Manager
 *
 * Handles auto-fitting map bounds to show all entities and zones,
 * and provides a custom control button for manual fit-to-entities.
 */

import { leaflet } from "./card-leaflet";
import type {
  Map as LeafletMap,
  Control,
  LatLng,
  LatLngBounds,
  FitBoundsOptions,
  Point,
} from "leaflet";
import type { ABCEmergencyMapCardConfig } from "./types";
import { french, type CardLocale } from "./ha-locale";
import { CARD_STRINGS, cardFormat, cardText } from "./card-strings";
import {
  DEFAULT_AUTO_FIT,
  DEFAULT_FIT_PADDING,
  DEFAULT_FIT_MAX_ZOOM,
} from "./types";
import { reducedMotion } from "./reduced-motion";

/** Minimum number of positions required to calculate bounds */
const MIN_POSITIONS_FOR_BOUNDS = 1;

/** Radius (px) of a pin without its shadow. */
const PIN_RADIUS_PX = 20;
/** Painted reach of a pin from its centre: radius (20px) plus its soft shadow (6px). */
const PIN_REACH_PX = 26;
/** Gaps (px) to try between a painted pin and the map controls, best first. */
const CONTROL_GAPS_PX = [8, 2];

/** Smallest size (px) of a warning area after a zoom out: below this it is easy to miss. */
const MIN_AREA_PX = 12;
/** Elements that lie over the map and can hide an incident. */
const COVERS = ".leaflet-control-zoom, .fit-control, .incident-badge, .leaflet-control-attribution, .basemap-neutral";

/** A box in map container pixels. */
type Box = { left: number; right: number; top: number; bottom: number };

/** Every incident drawn on the map, also those that the local fit leaves out. */
export interface ShownIncidents {
  pins: [number, number][];
  areas: LatLngBounds[];
}

function overlapArea(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

function around(point: Point, radius: number): Box {
  return { left: point.x - radius, right: point.x + radius, top: point.y - radius, bottom: point.y + radius };
}

/** Debounce delay for auto-fit on entity updates (ms) */
const AUTO_FIT_DEBOUNCE_MS = 300;

/**
 * Normalizes padding config to Leaflet's expected format.
 * Leaflet expects [topBottom, leftRight] or a single number.
 */
function normalizePadding(
  padding: number | [number, number] | undefined
): [number, number] {
  if (padding === undefined) {
    return [DEFAULT_FIT_PADDING, DEFAULT_FIT_PADDING];
  }
  if (typeof padding === "number") {
    return [padding, padding];
  }
  return padding;
}

/**
 * Serialises only the config options that influence the fitted camera.
 */
function fitOptionsKey(config: ABCEmergencyMapCardConfig): string {
  return JSON.stringify([
    config.auto_fit ?? DEFAULT_AUTO_FIT,
    config.fit_padding ?? null,
    config.fit_max_zoom ?? DEFAULT_FIT_MAX_ZOOM,
    config.default_zoom ?? null,
    // It limits how far the fit may zoom out to clear the controls (#336).
    config.marker_min_zoom ?? null,
  ]);
}

export const FRENCH_EVENT_TYPES: Readonly<Record<string, string>> = {
  Fire: "incendie",
  Flood: "inondation",
  Heat: "chaleur",
  Rain: "pluie",
  Bushfire: "feu de forêt",
  Storm: "tempête",
};

export function eventTypeLabel(type: string, locale?: CardLocale): string {
  if (!french(locale)) return type;
  const key = Object.keys(FRENCH_EVENT_TYPES).find((name) => name.toLowerCase() === type.toLowerCase());
  return key ? FRENCH_EVENT_TYPES[key] ?? type : type;
}

export function eventTypesLabel(types: readonly string[], locale?: CardLocale): string {
  return types.map((type) => eventTypeLabel(type, locale)).join(", ");
}

/**
 * Creates a custom Leaflet control for the "Fit to Entities" button.
 */
function createFitControl(onClick: (all: boolean) => void, config: ABCEmergencyMapCardConfig, locale?: CardLocale): Control {
  const FitControl = leaflet().Control.extend({
    options: {
      position: "topleft" as const,
    },

    onAdd(): HTMLElement {
      const container = leaflet().DomUtil.create(
        "div",
        "leaflet-bar leaflet-control fit-control"
      );

      const hasPolicy = Boolean(config.fit_excluded_event_types?.length);
      const isFrench = french(locale);
      for (const all of hasPolicy ? [false, true] : [true]) {
        const button = leaflet().DomUtil.create("button", "fit-control-button", container) as HTMLButtonElement;
        button.type = "button";
        const compact = all && isFrench;
        button.textContent = compact
          ? "Tout"
          : all
            ? cardText(
                config.auto_fit === false && config.default_zoom !== undefined
                  ? CARD_STRINGS.fit.allCentre
                  : CARD_STRINGS.fit.allCompact,
                locale,
              )
            : cardText(CARD_STRINGS.fit.local, locale);
        if (isFrench && !all) {
          const full = leaflet().DomUtil.create("span", "fit-local-full");
          full.textContent = button.textContent;
          const short = leaflet().DomUtil.create("span", "fit-local-short");
          short.textContent = "Local";
          button.replaceChildren(full, short);
        }
        if (isFrench) button.classList.add("fit-control-compact");
        button.title = all ? cardText(CARD_STRINGS.fit.all, locale) :
          cardFormat(CARD_STRINGS.fit.localExplanation, locale, { eventTypes: eventTypesLabel(config.fit_excluded_event_types ?? [], locale) });
        button.setAttribute("aria-label", compact
          ? `Tout${isFrench ? "\u00a0:" : ":"} ${button.title}`
          : isFrench ? `${cardText(CARD_STRINGS.fit.local, locale)}. ${button.title}` : button.title);
        button.dataset.fit = all ? "all" : "local";
        leaflet().DomEvent.on(button, "click", (e: Event) => {
          leaflet().DomEvent.preventDefault(e);
          onClick(all);
        });
      }
      if (hasPolicy) {
        const status = leaflet().DomUtil.create("span", "fit-control-status", container);
        status.hidden = true;
        status.textContent = cardText(CARD_STRINGS.fit.localGeometryUnavailable, locale);
      }
      leaflet().DomEvent.disableClickPropagation(container);

      return container;
    },
  });

  return new FitControl();
}

/**
 * Manages map bounds fitting and provides fit-to-entities control.
 */
export class BoundsManager {
  /** Called when the camera move of a fit ends (#129). */
  public onFitEnd?: () => void;
  public onChromePlacement?: (external: boolean) => void;
  private _map: LeafletMap;
  private _config: ABCEmergencyMapCardConfig;
  private _locale?: CardLocale;
  private _fitControl?: Control;
  private _debounceTimer?: number;
  private _hasUserInteracted = false;
  private _initialFitDone = false;
  private _lastRequestedBounds?: string;
  private _programmaticFit = false;
  /** Identifies the most recent programmatic fit so stale cleanups are ignored. */
  private _fitToken = 0;
  /** Fallback timer that clears the programmatic-fit flag if moveend never fires. */
  private _programmaticFitTimer?: number;

  constructor(map: LeafletMap, config: ABCEmergencyMapCardConfig, locale?: CardLocale) {
    this._map = map;
    this._config = config;
    this._locale = locale;
    this._setupUserInteractionTracking();
  }

  public updateLocale(locale?: CardLocale): void {
    this._locale = locale;
    if (!this._fitControl) return;
    this.removeFitControl();
    this.addFitControl();
  }

  /**
   * Updates the configuration.
   */
  public updateConfig(config: ABCEmergencyMapCardConfig): void {
    const fitOptionsChanged =
      fitOptionsKey(this._config) !== fitOptionsKey(config);
    const controlsChanged = JSON.stringify(this._config.fit_excluded_event_types ?? []) !== JSON.stringify(config.fit_excluded_event_types ?? []) ||
      (this._config.auto_fit === false && this._config.default_zoom !== undefined) !==
      (config.auto_fit === false && config.default_zoom !== undefined);
    this._config = config;
    if (controlsChanged && this._fitControl) {
      this.removeFitControl();
      this.addFitControl();
    }
    // Config changes that affect the fit (padding, max zoom, default zoom,
    // auto-fit) must refit even though the extent is unchanged. Unrelated
    // config refreshes on every HA update must not, so only reset on change.
    if (fitOptionsChanged) {
      this._lastRequestedBounds = undefined;
    }
  }

  /**
   * Adds the fit-to-entities control button to the map.
   */
  public addFitControl(): void {
    if (this._fitControl) {
      return;
    }

    this._fitControl = createFitControl((all) => this.fitCurrent(all), this._config, this._locale);

    this._fitControl.addTo(this._map);
    if (this._externalChrome) this._dockFitControl(this._externalChrome);
  }

  /**
   * Removes the fit-to-entities control button from the map.
   */
  public removeFitControl(): void {
    if (this._fitControl) {
      this._fitControl.remove();
      this._fitControl = undefined;
    }
  }

  private _allPositions: [number, number][] = [];
  private _allPolygonBounds?: LatLngBounds | null;
  private _shown?: ShownIncidents;
  private _fitAll = false;
  private _onMapKeydown = (event: KeyboardEvent): void => {
    if (event.target === this._map.getContainer() &&
      (event.key.startsWith("Arrow") || ["+", "-", "="].includes(event.key))) {
      this._hasUserInteracted = true;
    }
  };
  private _externalChrome?: { toolbar: HTMLElement; footer: HTMLElement; restore: (() => void)[] };

  /** Update camera inputs without changing displayed layers or incident data. */
  public updateFitInputs(
    positions: [number, number][], polygonBounds: LatLngBounds | null | undefined,
    allPositions: [number, number][], allPolygonBounds: LatLngBounds | null | undefined,
    shown?: ShownIncidents
  ): void {
    this._shown = shown;
    this._allPositions = allPositions;
    this._allPolygonBounds = allPolygonBounds;
    this.fitToPositionsAndBounds(positions, polygonBounds);
    const control = this._fitControl?.getContainer?.() ?? this._map.getContainer?.();
    const button = control?.querySelector<HTMLButtonElement>('[data-fit="local"]');
    if (button) {
      button.disabled = positions.length === 0 && !polygonBounds?.isValid();
      const excluded = eventTypesLabel(this._config.fit_excluded_event_types ?? [], this._locale);
      button.title = button.disabled
        ? cardText(CARD_STRINGS.fit.noGeometry, this._locale)
        : cardFormat(CARD_STRINGS.fit.localExplanation, this._locale, { eventTypes: excluded });
      button.setAttribute("aria-label", french(this._locale) ? `${cardText(CARD_STRINGS.fit.local, this._locale)}. ${button.title}` : button.title);
      const status = control?.querySelector<HTMLElement>(".fit-control-status");
      if (status) {
        status.textContent = cardText(CARD_STRINGS.fit.localGeometryUnavailable, this._locale);
        status.hidden = !button.disabled;
      }
    }
  }

  /** Explicit camera action; does not enable automatic fit or clear pan suppression. */
  public fitCurrent(all = false): void {
    const positions = this._lastKnownPositions;
    const bounds = this._lastKnownPolygonBounds;
    const localExtentKey = this._lastRequestedBounds;
    this.fitToPositionsAndBounds(all ? this._allPositions : positions,
       all ? this._allPolygonBounds : bounds, true);
    this._fitAll = all;
    this._lastKnownPositions = positions;
    this._lastKnownPolygonBounds = bounds;
    if (all) this._lastRequestedBounds = localExtentKey;
  }

  public refitAfterWidthChange(): void {
    if (!this._initialFitDone || this._hasUserInteracted || this._debounceTimer !== undefined ||
      !(this._config.auto_fit ?? DEFAULT_AUTO_FIT)) return;
    this._performFitWithPolygons(this._fitAll ? this._allPositions : this._lastKnownPositions,
      this._fitAll ? this._allPolygonBounds : this._lastKnownPolygonBounds, true);
  }

  public get hasManualCamera(): boolean {
    return this._hasUserInteracted || !(this._config.auto_fit ?? DEFAULT_AUTO_FIT);
  }

  private _restoreChrome(): void {
    const external = this._externalChrome;
    if (!external) return;
    for (const restore of external.restore) restore();
    this._externalChrome = undefined;
    this.onChromePlacement?.(false);
  }

  private _dockFitControl(external: NonNullable<BoundsManager["_externalChrome"]>): void {
    const node = this._fitControl?.getContainer();
    if (!node?.parentNode) return;
    const next = document.createComment("fit-control-position");
    node.before(next);
    external.toolbar.append(node);
    external.restore.push(() => node.parentNode === external.toolbar ? next.replaceWith(node) : next.remove());
  }

  private _moveChromeOutside(): void {
    if (this._externalChrome) return;
    const map = this._map.getContainer();
    const wrapper = map.parentElement;
    if (!wrapper?.classList.contains("map-wrapper")) return;
    const toolbar = wrapper.previousElementSibling?.querySelector<HTMLElement>(".map-external-controls");
    const footer = wrapper.parentElement?.querySelector<HTMLElement>(".map-external-attribution");
    if (!toolbar || !footer) return;
    const restore: (() => void)[] = [];
    for (const [node, target] of [
      [map.querySelector(".leaflet-control-zoom"), toolbar],
      [map.querySelector(".leaflet-control-attribution"), footer],
    ] as const) {
      if (!node?.parentNode) continue;
      const next = document.createComment("map-control-position");
      node.before(next);
      target.append(node);
      restore.push(() => node.parentNode === target ? next.replaceWith(node) : next.remove());
    }
    this._externalChrome = { toolbar, footer, restore };
    this._dockFitControl(this._externalChrome);
    this.onChromePlacement?.(true);
  }

  /** Brings positions into the view at any zoom, also in fixed-zoom mode (#357). */
  public showPositions(positions: [number, number][]): void {
    if (positions.length === 0) return;
    // This is the person's choice of view: a waiting automatic fit must not undo it.
    window.clearTimeout(this._debounceTimer);
    this._debounceTimer = undefined;
    this._hasUserInteracted = true;
    const animate = !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    this._map.fitBounds(leaflet().latLngBounds(positions), {
      padding: normalizePadding(this._config.fit_padding),
      maxZoom: this._config.fit_max_zoom ?? DEFAULT_FIT_MAX_ZOOM,
      animate,
    });
  }

  /** Stores the last known positions for the fit control button */
  private _lastKnownPositions: [number, number][] = [];
  /** Stores the last known polygon bounds for the fit control button */
  private _lastKnownPolygonBounds?: LatLngBounds;

  /**
   * Fits the map to show all provided positions.
   *
   * @param positions Array of [lat, lng] coordinate pairs
   * @param force If true, fits even if user has interacted with map
   */
  public fitToPositions(
    positions: [number, number][],
    force = false
  ): void {
    this.fitToPositionsAndBounds(positions, undefined, force);
  }

  /**
   * Fits the map to show all provided positions AND polygon bounds.
   * This properly handles polygons by using their actual bounds, not just centroids.
   *
   * @param positions Array of [lat, lng] coordinate pairs (markers, zones)
   * @param polygonBounds Optional LatLngBounds from polygon layers
   * @param force If true, fits even if user has interacted with map
   */
  public fitToPositionsAndBounds(
    positions: [number, number][],
    polygonBounds?: LatLngBounds | null,
    force = false
  ): void {
    // Store for the fit control button
    this._lastKnownPositions = positions;
    this._lastKnownPolygonBounds = polygonBounds || undefined;

    // Check if auto-fit is enabled
    const autoFit = this._config.auto_fit ?? DEFAULT_AUTO_FIT;

    // Skip if auto-fit disabled and not forced (unless initial fit)
    if (!autoFit && !force && this._initialFitDone) {
      return;
    }

    // Skip if user has manually interacted with map (unless forced or initial)
    if (this._hasUserInteracted && !force && this._initialFitDone) {
      return;
    }

    // Need at least one position OR polygon bounds to fit
    const hasPositions = positions.length >= MIN_POSITIONS_FOR_BOUNDS;
    const hasPolygonBounds = polygonBounds?.isValid();
    if (!hasPositions && !hasPolygonBounds) {
      if (this._debounceTimer) window.clearTimeout(this._debounceTimer);
      this._debounceTimer = undefined;
      this._lastRequestedBounds = undefined;
      return;
    }

    // Compare the complete extent (including polygons) rather than the HA
    // snapshot identity: unrelated state updates must not change the camera.
    const extentKey = this._getExtentKey(positions, polygonBounds);
    if (!force && extentKey === this._lastRequestedBounds) {
      return;
    }
    this._lastRequestedBounds = extentKey;

    // Clear any pending debounce
    if (this._debounceTimer) {
      window.clearTimeout(this._debounceTimer);
    }

    // Debounce to avoid rapid updates
    this._debounceTimer = window.setTimeout(() => {
      this._debounceTimer = undefined;
      // A user can zoom or pan while an update is waiting in the debounce.
      if (!force && this._hasUserInteracted && this._initialFitDone) {
        return;
      }
      if (!force) this._fitAll = false;
      this._performFitWithPolygons(positions, polygonBounds);
      this._initialFitDone = true;
    }, force ? 0 : AUTO_FIT_DEBOUNCE_MS);
  }

  private _getExtentKey(
    positions: [number, number][],
    polygonBounds?: LatLngBounds | null
  ): string {
    const latitudes = positions.map(([lat]) => lat);
    const longitudes = positions.map(([, lng]) => lng);
    if (polygonBounds?.isValid()) {
      const southWest = polygonBounds.getSouthWest();
      const northEast = polygonBounds.getNorthEast();
      latitudes.push(southWest.lat, northEast.lat);
      longitudes.push(southWest.lng, northEast.lng);
    }
    return [
      Math.min(...latitudes), Math.min(...longitudes),
      Math.max(...latitudes), Math.max(...longitudes),
    ].join(",");
  }

  /**
   * Performs the actual bounds fitting, including polygon bounds.
   */
  private _performFitWithPolygons(
    positions: [number, number][],
    polygonBounds?: LatLngBounds | null,
    resize = false
  ): void {
    const padding = normalizePadding(this._config.fit_padding);
    const maxZoom = this._config.fit_max_zoom ?? DEFAULT_FIT_MAX_ZOOM;

    // Start with polygon bounds if available, or create empty bounds
    let combinedBounds: LatLngBounds;
    if (polygonBounds?.isValid()) {
      combinedBounds = leaflet().latLngBounds(polygonBounds.getSouthWest(), polygonBounds.getNorthEast());
    } else {
      combinedBounds = leaflet().latLngBounds([]);
    }

    // Extend bounds with all positions
    for (const [lat, lng] of positions) {
      combinedBounds.extend([lat, lng]);
    }

    // Check if we have valid bounds
    if (!combinedBounds.isValid()) {
      return;
    }

    // Check if bounds represent a single point (or very small area)
    const boundsSize = combinedBounds.getNorthEast().distanceTo(combinedBounds.getSouthWest());
    const isSinglePoint = boundsSize < 1; // Less than 1 meter
    const animate = !resize && !reducedMotion();

    // Suppress zoom events generated by the fit itself while retaining tracking
    // for user wheel, pinch, keyboard, and zoom-control interactions.
    this._programmaticFit = true;
    const token = ++this._fitToken;

    // Only the most recent fit may clear the flag; a stale moveend or timer
    // from an earlier fit must not end the suppression of a newer fit.
    const clearProgrammaticFit = () => {
      if (token === this._fitToken) {
        this._programmaticFit = false;
      }
    };
    this._map.once("moveend", () => {
      // A fit that did not move leaves this listener for a later user pan: skip that.
      const fitEnded = token === this._fitToken && this._programmaticFit;
      clearProgrammaticFit();
      if (fitEnded) this.onFitEnd?.();
    });
    // A zero-distance view may not emit moveend; don't suppress later input.
    if (this._programmaticFitTimer !== undefined) {
      window.clearTimeout(this._programmaticFitTimer);
    }
    this._programmaticFitTimer = window.setTimeout(() => {
      this._programmaticFitTimer = undefined;
      clearProgrammaticFit();
    }, 1000);

    // With auto-fit off, an explicitly configured default_zoom is the camera
    // the user asked for: centre on the extent at that zoom instead of
    // fitting bounds, which would overwrite it (see #99).
    const autoFit = this._config.auto_fit ?? DEFAULT_AUTO_FIT;
    const configuredZoom = this._config.default_zoom;
    if (!autoFit && configuredZoom !== undefined) {
      // Fixed-zoom mode: honour the configured zoom exactly, even above
      // fit_max_zoom, which only constrains auto-fitting.
      this._map.setView(combinedBounds.getCenter(), configuredZoom, { animate });
    } else if (isSinglePoint) {
      // Single position: center and use default zoom
      const center = combinedBounds.getCenter();
      const zoom = Math.min(
        this._config.default_zoom ?? 10,
        maxZoom
      );
      this._map.setView(center, zoom, { animate });
    } else {
      this._restoreChrome();
      const clearView = this._viewClearOfControls(combinedBounds, positions, padding, maxZoom,
        resize ? this._map.getZoom() : undefined);
      if (clearView) {
        this._map.setView(clearView.center, clearView.zoom, { animate });
      } else {
        const options: FitBoundsOptions = { padding, maxZoom, animate };
        if (resize) {
          this._moveChromeOutside();
          const outside = this._fitWithoutOverlays(combinedBounds, positions, maxZoom);
          if (outside) this._map.setView(outside.center, outside.zoom, { animate: false });
          else clearProgrammaticFit();
          return;
        }
        this._map.fitBounds(combinedBounds, options);
      }
    }
  }

  /** Fit the painted extent, not just its coordinates, once chrome is outside. */
  private _fitWithoutOverlays(
    bounds: LatLngBounds, positions: [number, number][], maxZoom: number
  ): { center: LatLng; zoom: number } | undefined {
    const map = this._map;
    const current = map.getZoom();
    const threshold = this._config.marker_min_zoom ?? 0;
    const size = map.getSize();
    const viewport = { left: 0, top: 0, right: size.x, bottom: size.y };
    const start = map.project(map.getCenter(), current).subtract(size.divideBy(2));
    const shown = this._shown ?? { pins: positions, areas: [] };
    const visiblePins = current >= threshold ? shown.pins : [];
    const hidesVisiblePin = visiblePins.some((pin) =>
      overlapArea(around(map.project(pin, current).subtract(start), PIN_RADIUS_PX), viewport) > 0);
    const keepsVisible = this._visibilityGuard({ pins: hidesVisiblePin ? visiblePins : [], areas: shown.areas }, current, start, false);
    const step = map.options.zoomSnap || 1;
    const min = Math.max(map.getMinZoom(), hidesVisiblePin ? threshold : -Infinity);

    for (let zoom = Math.min(current, maxZoom); zoom >= min; zoom -= step) {
      const sw = map.project(bounds.getSouthWest(), zoom);
      const ne = map.project(bounds.getNorthEast(), zoom);
      const edge = { left: sw.x, right: ne.x, top: ne.y, bottom: sw.y };
      if (zoom >= threshold) for (const pin of positions) {
        const box = around(map.project(pin, zoom), PIN_REACH_PX + 1);
        edge.left = Math.min(edge.left, box.left);
        edge.right = Math.max(edge.right, box.right);
        edge.top = Math.min(edge.top, box.top);
        edge.bottom = Math.max(edge.bottom, box.bottom);
      }
      if (edge.right - edge.left > size.x || edge.bottom - edge.top > size.y) continue;
      const center = leaflet().point((edge.left + edge.right) / 2, (edge.top + edge.bottom) / 2);
      if (keepsVisible(zoom, center.subtract(size.divideBy(2)))) return { center: map.unproject(center, zoom), zoom };
    }
    return undefined;
  }

  /**
   * Moves the normal fit right by the few pixels the pins need to clear the
   * top-left controls (#336). Goes one zoom level out only when a move alone
   * would push content off the map or under the count badge.
   *
   * A move must never hide an incident that the normal fit shows. Returns undefined
   * to keep the normal fit: it is already clear, or no other view is safe.
   */
  private _viewClearOfControls(
    bounds: LatLngBounds,
    positions: [number, number][],
    padding: [number, number],
    maxZoom: number,
    currentZoom?: number
  ): { center: LatLng; zoom: number } | undefined {
    const map = this._map;
    if (!map.getContainer?.().getBoundingClientRect().width) return undefined;

    const totalPadding = leaflet().point(padding[0] * 2, padding[1] * 2);
    const boundsZoom = Math.min(maxZoom, map.getBoundsZoom(bounds, false, totalPadding));
    if (!Number.isFinite(boundsZoom)) return undefined;
    // Leaflet rounds the requested zoom and keeps it in the range of the map.
    const snap = map.options.zoomSnap ?? 1;
    const snapped = snap ? Math.round(boundsZoom / snap) * snap : boundsZoom;
    const fittedZoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), snapped));
    // Below marker_min_zoom the card hides every pin.
    const pinMinZoom = this._config.marker_min_zoom ?? 0;
    if (fittedZoom < pinMinZoom && currentZoom === undefined) return undefined;

    const controls = this._visibleBoxes(".leaflet-control-zoom, .fit-control");
    const badges = this._visibleBoxes(".incident-badge, .leaflet-control-attribution");
    const size = map.getSize();
    const shown = this._shown ?? { pins: positions, areas: [] };
    const middleAt = (zoom: number) =>
      map.project(bounds.getSouthWest(), zoom).add(map.project(bounds.getNorthEast(), zoom)).divideBy(2);
    const originAt = (zoom: number) => middleAt(zoom).subtract(size.divideBy(2));
    const pinsAt = (zoom: number) => positions.map((position) => map.project(position, zoom).subtract(originAt(zoom)));
    const touchesBadge = (pin: Point, reach: number) => badges.some((box) => overlapArea(around(pin, reach), box) > 0);
    const plainPins = pinsAt(fittedZoom);
    const referenceZoom = Math.max(currentZoom ?? fittedZoom, fittedZoom);
    const resizeBelowPinThreshold = currentZoom !== undefined && currentZoom < pinMinZoom;
    const keepsVisible = this._visibilityGuard(resizeBelowPinThreshold ? { ...shown, pins: [] } : shown,
      referenceZoom, originAt(referenceZoom));

    for (const zoom of new Set(currentZoom === undefined ? [fittedZoom, fittedZoom - 1] :
      [currentZoom, Math.min(currentZoom, fittedZoom), Math.min(currentZoom, fittedZoom) - 1])) {
      if (zoom < Math.max(map.getMinZoom(), resizeBelowPinThreshold ? 0 : pinMinZoom)) break;
      const origin = originAt(zoom);
      const east = map.project(bounds.getNorthEast(), zoom).x - origin.x;
      const pins = zoom >= pinMinZoom ? pinsAt(zoom) : [];

      if (currentZoom !== undefined) {
        const obstacles = [...controls, ...badges];
        const reach = PIN_REACH_PX + 2;
        const left = map.project(bounds.getSouthWest(), zoom).subtract(origin);
        const right = map.project(bounds.getNorthEast(), zoom).subtract(origin);
        const xs = new Set([0, Math.ceil(reach - left.x), Math.floor(size.x - reach - right.x)]);
        const ys = new Set([0, Math.ceil(reach - right.y), Math.floor(size.y - reach - left.y)]);
        for (const pin of pins) for (const box of obstacles) {
          xs.add(Math.floor(box.left - reach - pin.x));
          xs.add(Math.ceil(box.right + reach - pin.x));
          ys.add(Math.floor(box.top - reach - pin.y));
          ys.add(Math.ceil(box.bottom + reach - pin.y));
        }
        const edge = pins.reduce((box, pin) => ({
          left: Math.min(box.left, pin.x - reach), right: Math.max(box.right, pin.x + reach),
          top: Math.min(box.top, pin.y - reach), bottom: Math.max(box.bottom, pin.y + reach),
        }), { left: left.x, right: right.x, top: right.y, bottom: left.y });
        const xFits = (x: number) => edge.left + x >= 0 && edge.right + x <= size.x;
        const yFits = (y: number) => edge.top + y >= 0 && edge.bottom + y <= size.y;
        const orderedX = [...xs].filter(xFits).sort((a, b) => Math.abs(a) - Math.abs(b));
        const orderedY = [...ys].filter(yFits).sort((a, b) => Math.abs(a) - Math.abs(b));
        let best: Point | undefined;
        // Keep work bounded for a card with thousands of markers. If the
        // candidate grid is dense, the toolbar is safer than blocking input.
        let budget = Math.max(8, Math.floor(50_000 / Math.max(1, pins.length)));
        candidates: for (const x of orderedX) for (const y of orderedY) {
          if (--budget < 0) break candidates;
          const move = leaflet().point(x, y);
          if (best && move.distanceTo([0, 0]) >= best.distanceTo([0, 0])) break;
          if (pins.some((pin) => obstacles.some((box) => overlapArea(around(pin.add(move), reach), box))) ||
            !keepsVisible(zoom, origin.subtract(move))) continue;
          best = move;
        }
        if (best) return { center: map.unproject(middleAt(zoom).subtract(best), zoom), zoom };
        continue;
      }

      for (const gap of CONTROL_GAPS_PX) {
        const reach = PIN_REACH_PX + gap;
        const isLevelWith = (y: number, box: Box) => y + reach > box.top && y - reach < box.bottom;
        const overlaps = pins.flatMap((pin) =>
          controls.filter((box) => isLevelWith(pin.y, box)).map((box) => box.right + reach - pin.x)
        );
        const shift = Math.ceil(Math.max(0, ...overlaps));
        if (shift === 0 && zoom === fittedZoom) return undefined;

        const move = leaflet().point(shift, 0);
        const fits =
          east + shift <= size.x &&
          pins.every((pin, index) => {
            const moved = pin.add(move);
            return moved.x + reach <= size.x && (!touchesBadge(moved, reach) || touchesBadge(plainPins[index], PIN_REACH_PX));
          });
        if (fits && keepsVisible(zoom, origin.subtract(move))) {
          return { center: map.unproject(middleAt(zoom).subtract(move), zoom), zoom };
        }
      }
    }
    return undefined;
  }

  /**
   * Returns a test for other views: true when each incident that the normal fit
   * shows stays visible. A pin must keep all of its visible part, and an area at
   * least half of itself. After a zoom out no pin may cover the centre of another
   * pin that was free before, and no area may become too small to see.
   */
  private _visibilityGuard(
    shown: ShownIncidents,
    fittedZoom: number,
    fittedOrigin: Point,
    overlays = true
  ): (zoom: number, origin: Point) => boolean {
    const map = this._map;
    const size = map.getSize();
    const covers = overlays ? this._visibleBoxes(COVERS) : [];
    const visibleShare = (box: Box) => {
      const total = (box.right - box.left) * (box.bottom - box.top);
      const covered = covers.reduce((sum, cover) => sum + overlapArea(box, cover), 0);
      return Math.max(0, overlapArea(box, { left: 0, top: 0, right: size.x, bottom: size.y }) - covered) / total;
    };
    const view = (zoom: number, origin: Point) => ({
      pins: shown.pins.map((position) => map.project(position, zoom).subtract(origin)),
      areas: shown.areas.map((area): Box => {
        const southWest = map.project(area.getSouthWest(), zoom).subtract(origin);
        const northEast = map.project(area.getNorthEast(), zoom).subtract(origin);
        // At least 1px, so a flat area has a size.
        return {
          left: southWest.x, right: Math.max(northEast.x, southWest.x + 1),
          top: northEast.y, bottom: Math.max(southWest.y, northEast.y + 1),
        };
      }),
    });
    const plain = view(fittedZoom, fittedOrigin);
    const pinShares = plain.pins.map((pin) => visibleShare(around(pin, PIN_RADIUS_PX)));
    const areaShares = plain.areas.map(visibleShare);

    return (zoom, origin) => {
      const next = view(zoom, origin);
      // Projection has rounding errors far below a pixel.
      if (!next.pins.every((pin, i) => visibleShare(around(pin, PIN_RADIUS_PX)) >= pinShares[i] - 1e-6)) return false;
      if (!next.areas.every((area, i) => visibleShare(area) >= Math.min(areaShares[i], 0.5) - 1e-6)) return false;
      if (zoom >= fittedZoom) return true;
      return next.areas.every((area) => Math.max(area.right - area.left, area.bottom - area.top) >= MIN_AREA_PX) &&
        next.pins.every((pin, i) => next.pins.every((other, j) =>
          j <= i || pin.distanceTo(other) >= PIN_RADIUS_PX || plain.pins[i].distanceTo(plain.pins[j]) < PIN_RADIUS_PX));
    };
  }

  /** Boxes of the visible card elements that match a selector. The badge is a sibling of the map. */
  private _visibleBoxes(selector: string): Box[] {
    const container = this._map.getContainer();
    const map = container.getBoundingClientRect();
    return [...(container.parentElement ?? container).querySelectorAll(selector)]
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0)
      .map((rect) => ({
        left: rect.left - map.left,
        right: rect.right - map.left,
        top: rect.top - map.top,
        bottom: rect.bottom - map.top,
      }));
  }

  /**
   * Sets up tracking for user interaction with the map.
   * Once the user manually pans or zooms, auto-fit is disabled
   * until they explicitly use the fit control button.
   */
  private _setupUserInteractionTracking(): void {
    // Track user-initiated drag/zoom
    this._map.on("dragstart", () => {
      this._hasUserInteracted = true;
    });
    // Leaflet keyboard arrows pan without a dragstart event.
    this._map.getContainer?.()?.addEventListener?.("keydown", this._onMapKeydown, true);

    this._map.on("zoomstart", () => {
      if (!this._programmaticFit) {
        this._hasUserInteracted = true;
      }
    });
  }

  /**
   * Resets the user interaction flag.
   * Called when user explicitly clicks "fit to entities".
   */
  public resetUserInteraction(): void {
    this._hasUserInteracted = false;
  }

  /**
   * Cleans up resources.
   */
  public destroy(): void {
    this._map.getContainer?.()?.removeEventListener?.("keydown", this._onMapKeydown, true);
    this._restoreChrome();
    if (this._debounceTimer) {
      window.clearTimeout(this._debounceTimer);
      this._debounceTimer = undefined;
    }
    if (this._programmaticFitTimer !== undefined) {
      window.clearTimeout(this._programmaticFitTimer);
      this._programmaticFitTimer = undefined;
    }
    this._programmaticFit = false;
    this.removeFitControl();
  }
}
