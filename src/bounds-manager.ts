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
} from "leaflet";
import type { ABCEmergencyMapCardConfig } from "./types";
import { french, type CardLocale } from "./ha-locale";
import {
  DEFAULT_AUTO_FIT,
  DEFAULT_FIT_PADDING,
  DEFAULT_FIT_MAX_ZOOM,
} from "./types";

/** Minimum number of positions required to calculate bounds */
const MIN_POSITIONS_FOR_BOUNDS = 1;

/** Painted reach of a pin from its centre: radius (20px) plus its soft shadow (6px). */
const PIN_REACH_PX = 26;
/** Gaps (px) to try between a painted pin and the map controls, best first. */
const CONTROL_GAPS_PX = [8, 2];

/** A box in map container pixels. */
type Box = { left: number; right: number; top: number; bottom: number };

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
  ]);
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
      const verb = config.auto_fit === false && config.default_zoom !== undefined
        ? isFrench ? "Centrer" : "Centre"
        : isFrench ? "Ajuster" : "Fit";
      const allLabel = isFrench ? "tout" : "all";
      const localLabel = "local";
      const allEntitiesLabel = isFrench ? "toutes les entités" : "all entities";
      const localEntitiesLabel = isFrench ? "les entités locales" : "local entities";
      const excludesLabel = isFrench ? "exclut" : "excludes";
      for (const all of hasPolicy ? [false, true] : [true]) {
        const button = leaflet().DomUtil.create("button", "fit-control-button", container) as HTMLButtonElement;
        button.type = "button";
        const compact = all && isFrench;
        button.textContent = compact ? "Tout" : `${verb} ${all ? allLabel : localLabel}`;
        if (compact) button.classList.add("fit-control-compact");
        button.title = all ? `${verb} ${allEntitiesLabel}` :
          `${verb} ${localEntitiesLabel}; ${excludesLabel} ${config.fit_excluded_event_types?.join(", ")}`;
        button.setAttribute("aria-label", compact ? `Tout : ${button.title}` : button.title);
        button.dataset.fit = all ? "all" : "local";
        leaflet().DomEvent.on(button, "click", (e: Event) => {
          leaflet().DomEvent.preventDefault(e);
          onClick(all);
        });
      }
      if (hasPolicy) {
        const status = leaflet().DomUtil.create("span", "fit-control-status", container);
        status.hidden = true;
        status.textContent = "No local geometry";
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

  /** Update camera inputs without changing displayed layers or incident data. */
  public updateFitInputs(
    positions: [number, number][], polygonBounds: LatLngBounds | null | undefined,
    allPositions: [number, number][], allPolygonBounds: LatLngBounds | null | undefined
  ): void {
    this._allPositions = allPositions;
    this._allPolygonBounds = allPolygonBounds;
    this.fitToPositionsAndBounds(positions, polygonBounds);
    const button = this._map.getContainer?.().querySelector<HTMLButtonElement>('[data-fit="local"]');
    if (button) {
      button.disabled = positions.length === 0 && !polygonBounds?.isValid();
      const isFrench = french(this._locale);
      const excluded = this._config.fit_excluded_event_types?.join(", ");
      button.title = button.disabled
        ? isFrench ? "Ajuster local : aucune géométrie admissible ; vue actuelle conservée. Utilisez le contrôle tout."
          : "No eligible geometry; current view preserved. Use the all control."
        : isFrench ? `${button.textContent} : exclut ${excluded}` : `${button.textContent}: excludes ${excluded}`;
      button.setAttribute("aria-label", button.title);
      const status = this._map.getContainer().querySelector<HTMLElement>(".fit-control-status");
      if (status) {
        status.textContent = isFrench ? "Aucune géométrie locale" : "No local geometry";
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
    this._lastKnownPositions = positions;
    this._lastKnownPolygonBounds = bounds;
    if (all) this._lastRequestedBounds = localExtentKey;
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
    polygonBounds?: LatLngBounds | null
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
    const animate = !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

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
      const clearView = this._viewClearOfControls(combinedBounds, positions, padding, maxZoom);
      if (clearView) {
        this._map.setView(clearView.center, clearView.zoom, { animate });
      } else {
        const options: FitBoundsOptions = { padding, maxZoom, animate };
        this._map.fitBounds(combinedBounds, options);
      }
    }
  }

  /**
   * Moves the normal fit right by the few pixels the pins need to clear the
   * top-left controls (#336). Goes one zoom level out only when a move alone
   * would push content off the map or under the count badge.
   *
   * Returns undefined to keep the normal fit: it is already clear, or there is
   * no room at either zoom.
   */
  private _viewClearOfControls(
    bounds: LatLngBounds,
    positions: [number, number][],
    padding: [number, number],
    maxZoom: number
  ): { center: LatLng; zoom: number } | undefined {
    const map = this._map;
    if (!map.getContainer?.().getBoundingClientRect().width) return undefined;

    const controls = this._visibleBoxes(".leaflet-control-zoom, .fit-control");
    const badges = this._visibleBoxes(".badge-top-right");
    const size = map.getSize();
    const totalPadding = leaflet().point(padding[0] * 2, padding[1] * 2);
    const fittedZoom = Math.min(maxZoom, map.getBoundsZoom(bounds, false, totalPadding));
    if (!Number.isFinite(fittedZoom)) return undefined;

    for (const zoom of [fittedZoom, fittedZoom - 1]) {
      if (zoom < map.getMinZoom()) break;
      const northEast = map.project(bounds.getNorthEast(), zoom);
      const middle = map.project(bounds.getSouthWest(), zoom).add(northEast).divideBy(2);
      const origin = middle.subtract(size.divideBy(2));
      const pins = positions.map((position) => map.project(position, zoom).subtract(origin));

      for (const gap of CONTROL_GAPS_PX) {
        const reach = PIN_REACH_PX + gap;
        const isLevelWith = (y: number, box: Box) => y + reach > box.top && y - reach < box.bottom;
        const overlaps = pins.flatMap((pin) =>
          controls.filter((box) => isLevelWith(pin.y, box)).map((box) => box.right + reach - pin.x)
        );
        const shift = Math.ceil(Math.max(0, ...overlaps));
        if (shift === 0 && zoom === fittedZoom) return undefined;

        const fits =
          northEast.x - origin.x + shift <= size.x &&
          pins.every((pin) => {
            const right = pin.x + shift + reach;
            return right <= size.x && badges.every((box) => !isLevelWith(pin.y, box) || right <= box.left);
          });
        if (fits) return { center: map.unproject(middle.subtract([shift, 0]), zoom), zoom };
      }
    }
    return undefined;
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
