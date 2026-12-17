/**
 * ABC Emergency Map Card
 *
 * A custom Lovelace card for Home Assistant that displays
 * ABC Emergency incident polygons on a Leaflet map.
 */

import { LitElement, html, PropertyValues, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant } from "custom-card-helpers";
import { styles } from "./styles";
import { describeSourceHealth, sourceStatusIcon } from "./source-health";
import type { ABCEmergencyMapCardConfig, TileProviderConfig } from "./types";
import {
  DEFAULT_DARK_MODE,
  DEFAULT_HIDE_MARKERS_FOR_POLYGONS,
  validateVisibilityConfig,
} from "./types";
import { isMarkerHiddenByPolygon, polygonExtentCache } from "./geometry-utils";
import { loadLeaflet, injectLeafletCSS } from "./leaflet-loader";
import { waitForElementById } from "./wait-for-element";
import { resolveTileProvider } from "./tile-providers";
import { HaTileSession } from "./ha-tile-session";
import { EntityMarkerManager, getAllEntities, getBadgeEntityIds, NativeGeoLocationSourceIndex } from "./entity-markers";
import { NativeSourceSubscription } from "./native-source-subscription";
import { ZoneManager, getAllZones } from "./zone-renderer";
import { BoundsManager } from "./bounds-manager";
import { HistoryTrailManager } from "./history-trails";
import { IncidentPolygonManager } from "./incident-polygons";
import { IncidentBadgeTracker, badgeLabel, resolveBadgePosition, type IncidentBadgeState } from "./incident-badge";
import { DEFAULT_SHOW_BADGE, DEFAULT_SHOW_NEW_INDICATOR } from "./types";
import { buildIncidentRows, isIncidentListEnabled, renderIncidentList, type IncidentListRow } from "./incident-list";
import { StateUpdateTracker, type StateChangedEventLike } from "./state-update-tracker";
import { StateEventSubscription } from "./state-event-subscription";
import { VisibilityGate } from "./visibility-gate";
import {
  isCastEnvironment,
  classifyCastError,
  getCastErrorMessage,
} from "./cast-compat";
import type { Map as LeafletMap, TileEvent, TileLayer } from "leaflet";

// The editor loads on demand through the loader (#137).
import "./editor-loader";
import { EDITOR_LOADER_TAG } from "./editor-loader";

// Note: The global L declaration is in leaflet-types.d.ts

/** Default center point for Australia */
const DEFAULT_CENTER: [number, number] = [-25.2744, 133.7751];

/** Default zoom level showing most of Australia */
const DEFAULT_ZOOM = 4;

/** Card loading states */
type LoadingState = "loading" | "ready" | "error";

@customElement("abc-emergency-map-card")
export class ABCEmergencyMapCard extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;
  @state() private _config?: ABCEmergencyMapCardConfig;
  @state() private _loadingState: LoadingState = "loading";
  @state() private _errorMessage?: string;
  /** Visible plain-text source status (#121). Stored as a string so equal text does not re-render. */
  @state() private _sourceStatusMessage?: string;
  /** Source health state behind the status line, for its icon (#121). */
  @state() private _sourceStatusState?: string;
  @state() private _currentDarkMode: boolean = false;
  @state() private _haTileError?: string;
  @state() private _haTileLoading = false;
  private _haTileSession?: HaTileSession;
  private _haTileRetry?: () => void;
  private _haTileCleanup?: () => void;

  /** Leaflet map instance */
  private _map?: LeafletMap;

  /** Tile layer instance */
  private _tileLayer?: TileLayer;

  /** Current tile provider configuration for change detection */
  private _currentTileConfig?: TileProviderConfig;

  /** Entity marker manager */
  private _markerManager?: EntityMarkerManager;

  /** Incident badge tracker (#128): baseline at first render, "new" only after it. */
  private _badgeTracker = new IncidentBadgeTracker();
  @state() private _badgeState: IncidentBadgeState = { count: 0, newCount: 0 };

  /** Incident list rows (#122). Built only when show_incident_list is on. */
  @state() private _incidentRows: IncidentListRow[] = [];
  /** True when the rendered incident list overflows its max-height (#122). */
  @state() private _incidentOverflow = false;
  /** Entity id of the list row whose details were opened; focus returns to it on close. */
  private _listOpenerId?: string;

  /** Native source index, updated incrementally from HA state_changed events. */
  private _nativeSourceIndex?: NativeGeoLocationSourceIndex;
  private _nativeSourceSubscription = new NativeSourceSubscription();

  /** Zone renderer manager */
  private _zoneManager?: ZoneManager;

  /** Bounds manager for auto-fit functionality */
  private _boundsManager?: BoundsManager;

  /** History trail manager */
  private _historyManager?: HistoryTrailManager;

  /** Incident polygon manager */
  private _incidentManager?: IncidentPolygonManager;

  /** ResizeObserver for container size changes */
  private _resizeObserver?: ResizeObserver;

  /** Defers map refreshes while the card is not rendered on screen (#93) */
  private _visibilityGate = new VisibilityGate(true);

  /** IntersectionObserver that reports whether the card is on screen (#93) */
  private _visibilityObserver?: IntersectionObserver;

  /** Debounce timer for resize events */
  private _resizeDebounce?: number;

  /** Map container observed for size changes (#129) */
  private _resizeContainer?: HTMLElement;

  /** Last container size passed to invalidateSize, as "WxH" (#129) */
  private _lastInvalidatedSize?: string;

  /** Bound theme change handler for cleanup */
  private _boundThemeHandler?: () => void;

  /** Bound zoom event handler for cleanup */
  private _boundZoomHandler?: () => void;

  /** True while _boundZoomHandler is registered on the map (#124) */
  private _zoomListenerAttached = false;

  /** Live region element for screen reader announcements */
  private _liveRegion?: HTMLElement;

  /** Previous marker count for change detection */
  private _previousMarkerCount = 0;

  /** Previous marker visibility state for change detection */
  private _previousMarkersVisible = true;

  private _stateTracker?: StateUpdateTracker;
  private _stateEventSubscription = new StateEventSubscription();
  private _stateEventConnection?: HomeAssistant["connection"];

  static styles = styles;

  /**
   * Sets the card configuration.
   * Called by Home Assistant when the card is configured.
   */
  public setConfig(config: ABCEmergencyMapCardConfig): void {
    if (!config) {
      throw new Error("Invalid configuration");
    }

    // Validate visibility configuration and log any warnings
    const warnings = validateVisibilityConfig(config);
    warnings.forEach((warning) => {
      const prefix = "ABC Emergency Map: Config";
      if (warning.severity === "warning") {
        console.warn(`${prefix} Warning - ${warning.message}`);
        if (warning.suggestion) {
          console.warn(`${prefix} Suggestion - ${warning.suggestion}`);
        }
      } else {
        console.info(`${prefix} Info - ${warning.message}`);
        if (warning.suggestion) {
          console.info(`${prefix} Suggestion - ${warning.suggestion}`);
        }
      }
    });

    this._config = {
      title: "ABC Emergency Map",
      default_zoom: 10,
      hours_to_show: 24,
      dark_mode: DEFAULT_DARK_MODE,
      show_warning_levels: true,
      ...config,
    };
    if (this._map) {
      this._reconcileZoomListener();
      // Apply tile provider deltas now, not on the next hass update (#124).
      // _updateTileLayer is idempotent: it returns early when url and
      // attribution are unchanged, so no second layer is added.
      this._updateTileLayer();
    }
    if (this._map && this.hass) {
      this._configureStateTracker(this.hass);
      this._updateMapData();
    }
  }

  /**
   * Attaches the zoomend listener when marker_min_zoom is defined, and detaches
   * it when undefined. Idempotent via _zoomListenerAttached, so no duplicate
   * listeners are registered (#124).
   */
  private _reconcileZoomListener(): void {
    if (!this._map) {
      return;
    }
    const wanted = this._config?.marker_min_zoom !== undefined;
    if (wanted && !this._zoomListenerAttached) {
      this._boundZoomHandler = () => this._updateMarkerZoomVisibility();
      this._map.on("zoomend", this._boundZoomHandler);
      this._zoomListenerAttached = true;
      this._updateMarkerZoomVisibility();
    } else if (!wanted && this._zoomListenerAttached && this._boundZoomHandler) {
      this._map.off("zoomend", this._boundZoomHandler);
      this._boundZoomHandler = undefined;
      this._zoomListenerAttached = false;
      // Without a threshold, markers must be shown again
      this._markerManager?.setZoomVisibility(true);
      this._previousMarkersVisible = true;
    } else if (wanted && this._zoomListenerAttached) {
      // Threshold changed while the listener stays attached: re-apply it to the
      // current markers now, without waiting for the next zoomend (#124).
      this._updateMarkerZoomVisibility();
    }
  }

  /**
   * Renders the card HTML.
   */
  protected render(): TemplateResult {
    if (!this._config) {
      return html`<ha-card>Invalid configuration</ha-card>`;
    }

    const themeClass = this._currentDarkMode ? "theme-dark" : "theme-light";
    const cardTitle = this._config.title || "Map";

    return html`
      <ha-card class="${themeClass}">
        <!-- Skip link for keyboard navigation -->
        <a
          href="#map-content-end"
          class="skip-link"
          @click=${this._handleSkipLink}
        >
          Skip map content
        </a>

        ${this._config.title
          ? html`
            <div class="card-header">
              <span class="header-title" id="map-title">${this._config.title}</span>
            </div>
          `
          : ""}
        ${this._sourceStatusMessage
          ? html`<div class="source-status" role="status" data-testid="source-status" data-state="${this._sourceStatusState ?? ""}">
              <ha-icon aria-hidden="true" icon="${sourceStatusIcon(this._sourceStatusState)}"></ha-icon>
              <span>${this._sourceStatusMessage}</span>
            </div>`
          : ""}
        <div
          class="map-wrapper"
          role="region"
          aria-label="${cardTitle}"
        >
          ${this._renderMapContent()}
          ${this._haTileLoading ? html`<div class="ha-tile-loading" role="status" aria-live="polite">Loading cached map tiles…</div>` : ""}
          ${this._haTileError ? html`<div class="ha-tile-error" role="alert"><div class="error-text">${this._haTileError}</div><button type="button" @click=${this._haTileRetry}>Retry tiles</button></div>` : ""}
          ${this._renderBadge()}
        </div>
        ${renderIncidentList(this._config, this._incidentRows, (id) => this._selectIncident(id), this._incidentOverflow)}

        <!-- Live region for screen reader announcements -->
        <div
          id="accessibility-live-region"
          class="sr-live-region"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        ></div>

        <!-- End marker for skip link -->
        <div id="map-content-end" tabindex="-1"></div>
      </ha-card>
    `;
  }

  /**
   * Handles skip link click to move focus past the map.
   */
  private _handleSkipLink(e: Event): void {
    e.preventDefault();
    const target = this.shadowRoot?.getElementById('map-content-end');
    if (target) {
      target.focus();
    }
  }

  /**
   * Opens the details of an incident chosen from the list (#122). Focus moves to
   * the matching marker or polygon, then its popup opens. No pan is requested.
   */
  private _selectIncident(id: string): void {
    this._listOpenerId = id;
    if (this._markerManager?.openMarkerPopup(id)) return;
    this._incidentManager?.openPolygonPopup(id);
  }

  /** Returns focus to the list row that opened the popup, if it is still rendered. */
  private _restoreListFocus(): void {
    const id = this._listOpenerId;
    this._listOpenerId = undefined;
    if (!id) return;
    const row = this.shadowRoot?.querySelector<HTMLElement>(`[data-incident-id="${CSS.escape(id)}"]`);
    row?.focus();
  }

  /**
   * Renders the incident count badge (#128). Shown when show_badge is enabled
   * and there is at least one incident. "new" applies only to incidents that
   * appeared after the first render.
   */
  private _renderBadge(): TemplateResult | string {
    const showBadge = this._config?.show_badge ?? DEFAULT_SHOW_BADGE;
    if (!showBadge || this._badgeState.count === 0) return "";

    const showNew = this._config?.show_new_indicator ?? DEFAULT_SHOW_NEW_INDICATOR;
    const position = resolveBadgePosition(this._config?.badge_position);
    const label = badgeLabel(this._badgeState, showNew);
    const accessibleName = label.newText
      ? `${label.count} incidents, ${label.newText}`
      : `${label.count} incidents`;

    return html`
      <div
        class="incident-badge badge-${position}"
        role="status"
        aria-label="${accessibleName}"
      >
        <span class="badge-count" aria-hidden="true">${label.count}</span>
        ${label.newText
          ? html`<span class="badge-new" aria-hidden="true">${label.newText}</span>`
          : ""}
      </div>
    `;
  }

  /**
   * Renders the map content based on loading state.
   */
  private _renderMapContent(): TemplateResult {
    const inCast = isCastEnvironment();

    switch (this._loadingState) {
      case "loading":
        return html`
          <div class="loading-container" role="status" aria-label="Loading map">
            <ha-circular-progress indeterminate></ha-circular-progress>
            <div class="loading-text">
              Loading map${inCast ? " (Cast mode)" : ""}...
            </div>
          </div>
        `;
      case "error":
        return html`
          <div class="error-container" role="alert">
            <ha-icon icon="mdi:alert-circle" aria-hidden="true"></ha-icon>
            <div class="error-text">
              ${this._errorMessage || "Failed to load map"}
            </div>
            ${inCast
              ? html`
                  <div class="error-hint">
                    For Cast devices, consider using the built-in map card.
                  </div>
                `
              : ""}
            <mwc-button @click=${this._retryLoad}>Retry</mwc-button>
          </div>
        `;
      case "ready":
      default:
        return html`
          <div
            class="map-container"
            id="map"
            role="application"
            aria-label="Interactive emergency map. Use arrow keys to pan, plus and minus to zoom."
            tabindex="0"
            @keydown=${this._handleMapKeydown}
          ></div>
        `;
    }
  }

  /**
   * Handles keyboard navigation within the map.
   * Arrow keys pan, +/- zoom, Home resets view.
   */
  private _handleMapKeydown(e: KeyboardEvent): void {
    if (!this._map) return;

    const panAmount = 100; // pixels
    const zoomAmount = 1;

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        this._map.panBy([0, -panAmount]);
        break;
      case 'ArrowDown':
        e.preventDefault();
        this._map.panBy([0, panAmount]);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        this._map.panBy([-panAmount, 0]);
        break;
      case 'ArrowRight':
        e.preventDefault();
        this._map.panBy([panAmount, 0]);
        break;
      case '+':
      case '=':
        e.preventDefault();
        this._map.zoomIn(zoomAmount);
        break;
      case '-':
      case '_':
        e.preventDefault();
        this._map.zoomOut(zoomAmount);
        break;
      case 'Home':
        e.preventDefault();
        // Trigger fit to bounds
        if (this._boundsManager) {
          const positions: [number, number][] = [];
          if (this._markerManager) positions.push(...this._markerManager.getMarkerPositions());
          if (this._zoneManager) positions.push(...this._zoneManager.getZonePositions());
          if (this._incidentManager) positions.push(...this._incidentManager.getIncidentPositions());
          this._boundsManager.fitToPositions(positions, true);
        }
        break;
    }
  }

  /**
   * Called after the first render.
   * Initializes the Leaflet map.
   */
  /**
   * Sets the "More incidents below" cue flag from the rendered list. CSS cannot
   * detect overflow, and the native scrollbar is 0 px on narrow screens (#122).
   */
  private _measureIncidentOverflow(): void {
    const list = this.renderRoot?.querySelector<HTMLElement>("ul.incident-list");
    const overflow = !!list && list.scrollHeight > list.clientHeight;
    if (overflow !== this._incidentOverflow) {
      this._incidentOverflow = overflow;
    }
  }

  /**
   * Re-runs the overflow measure. Called from updated() and from the resize
   * path, because a resize can change overflow without a card update (#122).
   */
  private _measureListOverflow(): void {
    this._measureIncidentOverflow();
  }

  protected async firstUpdated(
    _changedProperties: PropertyValues
  ): Promise<void> {
    super.firstUpdated(_changedProperties);
    await this._initializeMap();
  }

  /**
   * Recomputes the source status before render (#121). It runs on the render
   * path, so the status shows during loading and error, not only after a map.
   */
  protected willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    if (changedProperties.has("hass") || changedProperties.has("_config")) {
      this._refreshSourceStatus();
    }
  }

  /**
   * Computes the source status text from hass and config. It never reads the map.
   */
  private _refreshSourceStatus(): void {
    if (!this.hass || !this._config) {
      this._sourceStatusMessage = undefined;
      return;
    }
    // Build the index from current hass.states, not the event-fed index, so the
    // count and the health read the same state (#121 F4).
    const index = new NativeGeoLocationSourceIndex(this.hass.states);
    // Count only drawn geo_location incidents, as the badge does. A person or
    // device_tracker entity in the same config is not an incident (#121).
    const shown = getAllEntities(this.hass, this._config, index).filter((entity) =>
      entity.entityId.startsWith("geo_location.")
    ).length;
    const health = describeSourceHealth(this.hass, this._config, shown);
    if (this._sourceStatusMessage !== health.message) {
      this._sourceStatusMessage = health.message;
    }
    if (this._sourceStatusState !== health.state) {
      this._sourceStatusState = health.state;
    }
  }

  /**
   * Called when properties change.
   * Updates map data and tile layer when Home Assistant state changes.
   */
  protected updated(changedProperties: PropertyValues): void {
    super.updated(changedProperties);
    this._measureListOverflow();
    if (changedProperties.has("hass") && this.hass) {
      const previousHass = changedProperties.get("hass") as HomeAssistant | undefined;
      if (this._stateEventConnection !== this.hass.connection) {
        this._configureStateTracker(this.hass);
      }
      this._ensureNativeSourceSubscription();
      const stateChanged = this._stateTracker?.consume() ?? !previousHass;
      const themeChanged = this._isDarkMode() !== this._currentDarkMode;

      if (themeChanged) {
        this._checkThemeChange();
        this._updateTileLayer();
      }
      if (stateChanged) {
        // Skip the redraw while hidden; a deferred refresh runs on show (#93).
        if (this._visibilityGate.request()) {
          this._updateMapData();
        }
      }
    }
  }

  /**
   * Starts watching whether the card is on screen. A hidden card does not
   * redraw; when it becomes visible again, one deferred refresh runs (#93).
   */
  private _observeVisibility(): void {
    if (this._visibilityObserver || typeof IntersectionObserver === "undefined") return;
    this._visibilityObserver = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      this._visibilityGate.setVisible(visible);
      // Keep a pending refresh until the map exists, so an early show is not lost (#93).
      if (visible && this._map && this._visibilityGate.takePending()) {
        this._updateMapData();
      }
    });
    this._visibilityObserver.observe(this);
  }

  /** Stops the visibility watch started by _observeVisibility (#93). */
  private _unobserveVisibility(): void {
    this._visibilityObserver?.disconnect();
    this._visibilityObserver = undefined;
    this._visibilityGate.setVisible(true);
    this._visibilityGate.takePending();
  }

  private _configureStateTracker(hass: HomeAssistant): void {
    if (!this._config) return;
    this._stateEventSubscription.stop();
    this._stateEventConnection = hass.connection;
    const tracker = new StateUpdateTracker(
      [...(this._config.entity ? [this._config.entity] : []), ...(this._config.entities ?? [])],
      this._config.geo_location_sources ?? [],
      this._config.show_zones !== false
    );

    // Subscribe before taking the snapshot. Events that arrive during snapshot
    // setup are buffered by this tracker and cannot be lost to a race.
    this._stateTracker = tracker;
    this._stateEventSubscription.start(
      (callback) => hass.connection.subscribeEvents<StateChangedEventLike>(callback, "state_changed"),
      (event) => tracker.handle(event as StateChangedEventLike),
      () => {
        if (this._config?.show_zones !== false) {
          for (const entityId of Object.keys(hass.states)) {
            if (entityId.startsWith("zone.")) tracker.seedZone(entityId);
          }
        }
        for (const sourceId of this._config?.geo_location_sources ?? []) {
          tracker.seedSource(sourceId, hass.states[sourceId]?.attributes);
        }
      }
    );
  }

  private _ensureNativeSourceSubscription(): void {
    if (!this.hass?.connection) return;
    if (!this._nativeSourceIndex) this._nativeSourceIndex = new NativeGeoLocationSourceIndex(this.hass.states);
    this._nativeSourceSubscription.start(this.hass.connection, (event) => {
      const entityId = event.data?.entity_id;
      if (!entityId) return;
      this._nativeSourceIndex?.apply({ entity_id: entityId, new_state: event.data?.new_state ?? null });
      // Route through the same gate as updated(); a hidden card defers the redraw (#93).
      if (entityId.startsWith("geo_location.") && this._visibilityGate.request() && this._map) {
        this._visibilityGate.takePending();
        this._updateMapData();
      }
    });
  }

  /**
   * Checks if the theme has changed and updates the dark mode state.
   * This triggers a re-render if the theme changed.
   */
  private _checkThemeChange(): void {
    const newDarkMode = this._isDarkMode();
    if (newDarkMode !== this._currentDarkMode) {
      this._currentDarkMode = newDarkMode;
      // Force tile layer update on theme change
      this._currentTileConfig = undefined;
    }
  }

  /**
   * Called when the element is removed from the DOM.
   * Cleans up map resources.
   */
  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._removeThemeListener();
    this._stateEventSubscription.stop();
    this._stateEventConnection = undefined;
    this._stateTracker = undefined;
    this._unobserveVisibility();
    this._cleanup();
  }

  /**
   * Called when the element is re-added to the DOM.
   * Re-initializes the map if needed.
   */
  public connectedCallback(): void {
    super.connectedCallback();

    // Add theme change listener
    this._addThemeListener();

    // Pause map refreshes while the card is not on screen (#93)
    this._observeVisibility();

    // If we were previously initialized and got disconnected, re-initialize
    if (this._loadingState === "ready" && !this._map) {
      this._initializeMap();
    }
  }

  /**
   * Adds a listener for Home Assistant theme-change events.
   * This enables real-time theme switching when HA theme changes.
   */
  private _addThemeListener(): void {
    this._boundThemeHandler = () => {
      this._checkThemeChange();
      if (this._map) {
        this._updateTileLayer();
      }
    };

    // Listen for Home Assistant theme changes
    window.addEventListener("settheme", this._boundThemeHandler);
    window.addEventListener("theme-changed", this._boundThemeHandler);
  }

  /**
   * Removes the theme change listener.
   */
  private _removeThemeListener(): void {
    if (this._boundThemeHandler) {
      window.removeEventListener("settheme", this._boundThemeHandler);
      window.removeEventListener("theme-changed", this._boundThemeHandler);
      this._boundThemeHandler = undefined;
    }
  }

  /**
   * Initializes the Leaflet map.
   * Loads Leaflet dynamically if not already loaded.
   *
   * Cast Compatibility:
   * - Detects Cast environment and logs appropriately
   * - Provides specific error messages for Cast failures
   * - Uses fallback CDNs if primary fails
   */
  private async _initializeMap(): Promise<void> {
    const inCast = isCastEnvironment();
    console.log(
      `ABC Emergency Map: Initializing map (v2.1 - Cast compatibility)${inCast ? " [Cast Environment]" : ""}`
    );
    this._loadingState = "loading";
    this._errorMessage = undefined;

    // Set initial dark mode state
    this._currentDarkMode = this._isDarkMode();

    try {
      // Load Leaflet from CDN if needed
      // This has fallback CDN support for Cast environments
      await loadLeaflet();

      // Inject Leaflet CSS into our shadow root
      // (CSS in document.head doesn't penetrate Shadow DOM)
      if (this.shadowRoot) {
        await injectLeafletCSS(this.shadowRoot);
      }

      // Set state to ready so the map container div is rendered
      this._loadingState = "ready";

      // Wait until the map container has actually been rendered. A single
      // updateComplete await is not sufficient (see #155): it can resolve
      // before the template that contains #map is committed.
      const mapContainer = await waitForElementById(
        () => this.shadowRoot,
        "map",
        () => this.updateComplete
      );
      if (!mapContainer) {
        throw new Error("Map container not found in shadow DOM");
      }

      // Initialize the Leaflet map
      const center = this._getInitialCenter();
      const zoom = this._config?.default_zoom ?? DEFAULT_ZOOM;

      this._map = L.map(mapContainer, {
        center: center,
        zoom: zoom,
        zoomControl: true,
        attributionControl: true,
      });

      // Add the tile layer using the configured provider
      this._updateTileLayer();

      // Seed and subscribe to native geolocation source changes.
      this._ensureNativeSourceSubscription();

      // Initialize entity marker manager
      this._markerManager = new EntityMarkerManager(this._map);

      // Initialize zone renderer (zones render below markers)
      this._zoneManager = new ZoneManager(this._map, this._config!);

      // Initialize bounds manager for auto-fit functionality
      this._boundsManager = new BoundsManager(this._map, this._config!);
      this._boundsManager.addFitControl();

      // Initialize history trail manager (renders below markers)
      this._historyManager = new HistoryTrailManager(this._map, this._config!);

      // Initialize incident polygon manager for ABC Emergency
      this._incidentManager = new IncidentPolygonManager(this._map, this._config!);

      // Return focus to the list row when its popup closes (#122)
      this._map.on("popupclose", () => this._restoreListFocus());

      // Set up zoom event listener for marker visibility control
      if (this._config?.marker_min_zoom !== undefined) {
        this._boundZoomHandler = () => this._updateMarkerZoomVisibility();
        this._map.on("zoomend", this._boundZoomHandler);
        this._zoomListenerAttached = true;
        // Apply initial visibility based on current zoom
        this._updateMarkerZoomVisibility();
      }

      // Set up ResizeObserver for container size changes
      this._setupResizeObserver(mapContainer);

      // Trigger initial resize to ensure proper sizing
      this._handleResize();

      // Load initial data if hass is available
      if (this.hass) {
        this._configureStateTracker(this.hass);
        // A hidden card defers this first draw; the catch-up runs when shown (#93).
        if (this._visibilityGate.request()) {
          this._visibilityGate.takePending();
          this._updateMapData();
        }
      }

      if (inCast) {
        console.log("ABC Emergency Map: Successfully initialized in Cast environment");
      }
    } catch (error) {
      console.error("ABC Emergency Map: Failed to initialize map:", error);
      this._loadingState = "error";

      // Provide specific error messages for Cast environments
      if (inCast) {
        const errorType = classifyCastError(error);
        this._errorMessage = getCastErrorMessage(errorType);
        console.error(
          `ABC Emergency Map: Cast error type: ${errorType}`,
          error
        );
      } else {
        this._errorMessage =
          error instanceof Error ? error.message : "Unknown error occurred";
      }
    }
  }

  /**
   * Gets the initial center point for the map.
   * Uses Home Assistant's location if available, otherwise defaults to Australia center.
   */
  private _getInitialCenter(): [number, number] {
    // Try to use Home Assistant's configured location
    if (
      this.hass?.config?.latitude !== undefined &&
      this.hass?.config?.longitude !== undefined
    ) {
      return [this.hass.config.latitude, this.hass.config.longitude];
    }

    // Fall back to center of Australia
    return DEFAULT_CENTER;
  }

  /**
   * Determines if dark mode is active.
   * Handles "auto", "light", "dark" settings and legacy boolean values.
   * In "auto" mode, follows Home Assistant's theme setting.
   */
  private _isDarkMode(): boolean {
    const setting = this._config?.dark_mode ?? DEFAULT_DARK_MODE;

    // Handle legacy boolean values
    if (typeof setting === "boolean") {
      return setting;
    }

    // Handle string settings
    switch (setting) {
      case "dark":
        return true;
      case "light":
        return false;
      case "auto":
      default:
        return this._detectHADarkMode();
    }
  }

  /**
   * Detects dark mode from Home Assistant theme settings.
   * Checks multiple sources for maximum compatibility.
   */
  private _detectHADarkMode(): boolean {
    // Method 1: Check hass.themes.darkMode (HA 2021.6+)
    const themes = this.hass?.themes as unknown as
      | { darkMode?: boolean }
      | undefined;
    if (themes?.darkMode !== undefined) {
      return themes.darkMode;
    }

    // Method 2: Check CSS prefers-color-scheme media query
    // This respects system dark mode when HA is in "auto" mode
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
      return true;
    }

    // Method 3: Check if HA theme name contains "dark"
    const themeName = (this.hass?.themes as unknown as { theme?: string })?.theme;
    if (themeName && themeName.toLowerCase().includes("dark")) {
      return true;
    }

    // Default to light mode
    return false;
  }

  /**
   * Updates the tile layer based on current configuration and theme.
   * Called on initialization and when config/theme changes.
   */
  private _updateTileLayer(): void {
    if (!this._map || !this._config) {
      return;
    }

    const darkMode = this._isDarkMode();
    const tileConfig = resolveTileProvider(this._config, darkMode);
    if (this._config.tile_provider === "homeassistant") {
      if (!this._haTileSession) {
        this._tileLayer?.remove();
        this._tileLayer = undefined;
        this._currentTileConfig = undefined;
      }
      this._startHaTiles(tileConfig);
      return;
    }
    const wasHaProvider = this._haTileSession !== undefined;
    this._disposeHaTiles();
    this._haTileLoading = false;
    this._haTileError = undefined;

    // Skip update if tile config hasn't changed
    if (
      !wasHaProvider &&
      this._currentTileConfig &&
      this._currentTileConfig.url === tileConfig.url &&
      this._currentTileConfig.attribution === tileConfig.attribution
    ) {
      return;
    }

    // Remove existing tile layer
    if (this._tileLayer) {
      this._tileLayer.remove();
    }

    // Create new tile layer with resolved configuration
    this._tileLayer = L.tileLayer(tileConfig.url, {
      attribution: tileConfig.attribution,
      maxZoom: tileConfig.maxZoom,
      // Omit undefined so Leaflet can apply its default subdomain list.
      ...(tileConfig.subdomains !== undefined
        ? { subdomains: tileConfig.subdomains }
        : {}),
    }).addTo(this._map);

    // Store current config for change detection
    this._currentTileConfig = tileConfig;
  }

  private _startHaTiles(tileConfig: TileProviderConfig): void {
    if (this._haTileSession) return;
    if (!this.hass?.connection) {
      this._haTileLoading = false;
      this._haTileError = "Home Assistant map tiles require a Home Assistant connection.";
      return;
    }
    this._haTileLoading = true;
    this._haTileError = undefined;
    const baseUrl = this.hass.hassUrl();
    const session = new HaTileSession(this.hass.connection, baseUrl.replace(/\/$/, ""));
    this._haTileSession = session;
    const isCurrentSession = () =>
      this._haTileSession === session && this._config?.tile_provider === "homeassistant";
    const showUnavailable = () => {
      if (!isCurrentSession()) return;
      this._haTileLoading = false;
      this._haTileError = "Home Assistant map tiles are not available. Select another tile provider.";
    };
    let redrawOnRefresh = false;
    this._haTileRetry = () => {
      if (!isCurrentSession()) return;
      redrawOnRefresh = true;
      void session.refresh().catch(showUnavailable);
    };
    let updateUrl: ((url: string, forceRedraw: boolean) => void) | undefined;
    session.onUrlChange((url) => {
      if (!this._map || !isCurrentSession()) return;
      const forceRedraw = redrawOnRefresh;
      redrawOnRefresh = false;
      if (updateUrl) {
        updateUrl(url, forceRedraw);
        return;
      }

      const map = this._map;
      const layer = L.tileLayer(url, { attribution: tileConfig.attribution, maxZoom: tileConfig.maxZoom });
      type TileStatus = "pending" | "loaded" | "failed";
      const tiles = new Map<string, { tile: HTMLImageElement; status: TileStatus }>();
      // Preserve a failed coordinate across URL redraws until its own image loads.
      const unresolved = new Set<string>();
      let autoRetried = false;
      let redrawing = false;
      let queued = false;
      let currentUrl = url;
      const keyFor = ({ x, y, z }: TileEvent["coords"]) => `${x}:${y}:${z}`;
      const isCurrentLayer = () => isCurrentSession() && this._tileLayer === layer;

      const updateStatus = () => {
        if (!isCurrentLayer()) return;
        const zoom = Math.round(map.getZoom());
        const scale = map.getZoomScale(map.getZoom(), zoom);
        const center = map.project(map.getCenter(), zoom).floor();
        const halfSize = map.getSize().divideBy(scale * 2);
        const tileSize = layer.getTileSize();
        // Leaflet's tile events give unwrapped grid coordinates. Use the same
        // pixel grid as Leaflet, not the retained buffer or wrapped tile URLs.
        const min = center.subtract(halfSize).unscaleBy(tileSize).floor();
        const max = center.add(halfSize).unscaleBy(tileSize).ceil().subtract([1, 1]);
        const world = map.getPixelWorldBounds(zoom);
        const minY = Math.max(min.y, Math.floor(world.min!.y / tileSize.y));
        const maxY = Math.min(max.y, Math.ceil(world.max!.y / tileSize.y) - 1);
        let pending = false;
        let failed = false;
        let count = 0;
        if (zoom <= tileConfig.maxZoom) {
          for (let y = minY; y <= maxY; y++) {
            for (let x = min.x; x <= max.x; x++) {
              count++;
              const key = `${x}:${y}:${zoom}`;
              const status = tiles.get(key)?.status;
              if (status === "failed" || unresolved.has(key)) failed = true;
              if (!status || status === "pending") pending = true;
            }
          }
        }
        if (failed) {
          this._haTileLoading = false;
          this._haTileError = "Some map tiles could not load.";
          if (!autoRetried) {
            autoRetried = true;
            redrawOnRefresh = true;
            void session.refresh().catch(() => undefined);
          }
        } else if (pending || count === 0) {
          this._haTileLoading = true;
          this._haTileError = undefined;
        } else {
          autoRetried = false;
          this._haTileLoading = false;
          this._haTileError = undefined;
        }
      };
      // Leaflet can emit loading before tileloadstart and load before pruning.
      // Reconcile after the synchronous batch, including view changes that
      // reuse buffered tiles and therefore do not emit a fresh loading event.
      const scheduleStatus = () => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          updateStatus();
        });
      };
      const setStatus = ({ tile, coords }: TileEvent, status: TileStatus) => {
        const key = keyFor(coords);
        const entry = tiles.get(key);
        if (!isCurrentLayer() || entry?.tile !== tile) return;
        entry.status = status;
        if (status === "failed") unresolved.add(key);
        if (status === "loaded") unresolved.delete(key);
        scheduleStatus();
      };
      const trackTile = ({ tile, coords }: TileEvent) => {
        if (!isCurrentLayer()) return;
        tiles.set(keyFor(coords), { tile, status: "pending" });
        scheduleStatus();
      };
      const forgetTile = ({ tile, coords }: TileEvent) => {
        const key = keyFor(coords);
        if (!isCurrentLayer() || tiles.get(key)?.tile !== tile) return;
        tiles.delete(key);
        if (!redrawing) unresolved.delete(key);
        scheduleStatus();
      };
      const tileEvents = {
        loading: scheduleStatus,
        load: scheduleStatus,
        tileloadstart: trackTile,
        tileerror: (event: TileEvent) => setStatus(event, "failed"),
        tileload: (event: TileEvent) => setStatus(event, "loaded"),
        tileunload: forgetTile,
        tileabort: forgetTile,
      };
      layer.on(tileEvents);
      updateUrl = (nextUrl, forceRedraw) => {
        if (!isCurrentLayer() || (nextUrl === currentUrl && !forceRedraw)) return;
        redrawing = true;
        layer.setUrl(nextUrl, true);
        currentUrl = nextUrl;
        try {
          layer.redraw();
        } finally {
          redrawing = false;
          // Redraw drops off-viewport tiles; do not retain their failures.
          for (const key of unresolved) {
            if (!tiles.has(key)) unresolved.delete(key);
          }
        }
        scheduleStatus();
      };
      const previous = this._tileLayer;
      this._tileLayer = layer;
      this._currentTileConfig = tileConfig;
      previous?.remove();
      layer.addTo(map);
      map.on("move moveend zoom zoomend resize", scheduleStatus);
      this._haTileCleanup = () => {
        map.off("move moveend zoom zoomend resize", scheduleStatus);
        layer.off(tileEvents);
      };
      scheduleStatus();
    });
    void session.start().catch(showUnavailable);
  }

  private _disposeHaTiles(): void {
    this._haTileSession?.dispose();
    this._haTileSession = undefined;
    this._haTileRetry = undefined;
    this._haTileCleanup?.();
    this._haTileCleanup = undefined;
  }

  /**
   * Sets up a ResizeObserver to handle container size changes.
   * This ensures the map properly fills its container even after resizes.
   */
  private _setupResizeObserver(container: HTMLElement): void {
    // Clean up any existing observer
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
    }

    this._resizeObserver = new ResizeObserver(() => {
      // Debounce resize events
      if (this._resizeDebounce) {
        window.clearTimeout(this._resizeDebounce);
      }
      this._resizeDebounce = window.setTimeout(() => {
        this._handleResize();
      }, 100);
    });

    this._resizeContainer = container;
    this._resizeObserver.observe(container);
  }

  /**
   * Handles container resize events.
   * Invalidates the map size so Leaflet recalculates dimensions.
   * Skips the call when the container is zero-sized or its size is unchanged
   * since the last invalidation (#129).
   */
  private _handleResize(): void {
    if (!this._map || !this._resizeContainer) return;

    const width = this._resizeContainer.clientWidth;
    const height = this._resizeContainer.clientHeight;
    if (width === 0 || height === 0) return;

    const key = `${width}x${height}`;
    if (key === this._lastInvalidatedSize) return;

    // invalidateSize tells Leaflet to recalculate its size
    this._map.invalidateSize({ animate: false });
    this._lastInvalidatedSize = key;
    // A size change can flip list overflow without a card update (#122).
    this._measureListOverflow();
  }

  /**
   * Cleans up map resources.
   * Called on disconnectedCallback to prevent memory leaks.
   */
  private _cleanup(): void {
    // Clear any pending resize debounce
    if (this._resizeDebounce) {
      window.clearTimeout(this._resizeDebounce);
      this._resizeDebounce = undefined;
    }

    // Disconnect ResizeObserver
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = undefined;
    }

    this._disposeHaTiles();

    // Remove tile layer
    if (this._tileLayer) {
      this._tileLayer.remove();
      this._tileLayer = undefined;
    }

    this._nativeSourceSubscription.stop();
    this._nativeSourceIndex = undefined;

    // Destroy marker manager
    if (this._markerManager) {
      this._markerManager.destroy();
      this._markerManager = undefined;
    }

    // Destroy zone manager
    if (this._zoneManager) {
      this._zoneManager.destroy();
      this._zoneManager = undefined;
    }

    // Destroy bounds manager
    if (this._boundsManager) {
      this._boundsManager.destroy();
      this._boundsManager = undefined;
    }

    // Destroy history manager
    if (this._historyManager) {
      this._historyManager.destroy();
      this._historyManager = undefined;
    }

    // Destroy incident manager
    if (this._incidentManager) {
      this._incidentManager.destroy();
      this._incidentManager = undefined;
    }

    // Clear tile config cache
    this._currentTileConfig = undefined;

    // Remove zoom event listener
    if (this._map && this._boundZoomHandler) {
      this._map.off("zoomend", this._boundZoomHandler);
      this._boundZoomHandler = undefined;
      this._zoomListenerAttached = false;
    }

    // Remove and cleanup map
    if (this._map) {
      this._map.remove();
      this._map = undefined;
    }
  }

  /**
   * Retries loading the map after an error.
   */
  private async _retryLoad(): Promise<void> {
    await this._initializeMap();
  }

  /**
   * Updates marker visibility based on current zoom level.
   * Called on zoom changes when marker_min_zoom is configured.
   */
  private _updateMarkerZoomVisibility(): void {
    if (!this._map || !this._markerManager || !this._config) {
      return;
    }

    const minZoom = this._config.marker_min_zoom;
    if (minZoom === undefined) {
      return;
    }

    const currentZoom = this._map.getZoom();
    const shouldShow = currentZoom >= minZoom;

    this._markerManager.setZoomVisibility(shouldShow);

    // Announce visibility change to screen readers
    if (shouldShow !== this._previousMarkersVisible) {
      this._previousMarkersVisible = shouldShow;
      const message = shouldShow
        ? "Entity markers now visible"
        : "Entity markers hidden at current zoom level";
      this._announceChange(message);
    }
  }

  /**
   * Announces a change to screen readers via the live region.
   * Uses requestAnimationFrame to ensure the announcement is processed.
   */
  private _announceChange(message: string): void {
    if (!this._liveRegion) {
      this._liveRegion = this.shadowRoot?.getElementById("accessibility-live-region") as HTMLElement;
    }

    if (!this._liveRegion || !message) return;

    // Clear and reset to trigger announcement
    this._liveRegion.textContent = "";
    requestAnimationFrame(() => {
      if (this._liveRegion) {
        this._liveRegion.textContent = message;
      }
    });
  }

  /**
   * Updates map data when entity states change.
   * Renders zones, entity markers, history trails, and incident polygons.
   */
  private _updateMapData(): void {
    if (!this._map || !this.hass || !this._config) {
      return;
    }

    // Update zones (rendered first, below markers)
    if (this._zoneManager) {
      this._zoneManager.updateConfig(this._config);
      const zones = getAllZones(this.hass, this._stateTracker?.getZoneIds());
      this._zoneManager.updateZones(zones);
    }

    // Update entity markers (includes both static entities and geo_location_sources)
    const allEntities = this._markerManager
      ? getAllEntities(this.hass, this._config, this._nativeSourceIndex)
      : [];
    // Determine if we should hide markers for polygon entities
    const hideMarkersForPolygons = this._config.hide_markers_for_polygons ??
      DEFAULT_HIDE_MARKERS_FOR_POLYGONS;
    // Polygons are drawn only when warning levels are enabled. A polygon marker
    // may be hidden only when its polygon is actually drawn, otherwise the
    // incident would have no representation at all (#115).
    const polygonsRendered = this._config.show_warning_levels !== false;
    const polygonThreshold = this._config.marker_polygon_threshold;

    // Badge (#128): count unique incident (geo_location) IDs only, never
    // device trackers or zones. "new" applies only after the first render.
    // The ID set has no coordinate filter, so a polygon-only or unavailable
    // incident is still counted (#128 finding 1).
    const badgeIds = this._markerManager
      ? getBadgeEntityIds(this.hass, this._config, this._nativeSourceIndex)
      : [];
    this._badgeState = this._badgeTracker.update(badgeIds);

    // Incident list (#122): rebuilt from the same IDs. Rows are keyed, so a refresh
    // updates text in place. Nothing here pans the map or moves focus.
    this._incidentRows = isIncidentListEnabled(this._config)
      ? buildIncidentRows(this.hass, badgeIds)
      : [];

    // Sync polygon footprints before deciding marker visibility, so a marker is
    // hidden only when its polygon is actually drawn (#115). Polygons are synced
    // even when disabled so footprints drawn earlier are cleared.
    if (this._incidentManager) {
      this._incidentManager.updateConfig(this._config);
      // Pass all entities - polygon manager will filter to only those with GeoJSON
      const entityIds = allEntities.map(e => e.entityId);
      this._incidentManager.setPolygonsEnabled(polygonsRendered);
      this._incidentManager.updatePolygonsForEntities(this.hass, entityIds);
    }

    // Filter out entities that have polygon/multipolygon data (if configured)
    // Point-only geometry should always render as markers since they have no polygon bounds
    const entitiesForMarkers = hideMarkersForPolygons && polygonsRendered
      ? allEntities.filter(e => {
          const entity = this.hass.states[e.entityId];
          if (!entity) return true; // Keep if not found (shouldn't happen)

          const geojson = entity.attributes.geojson || entity.attributes.geometry;
          if (!geojson) return true; // No geometry = render as marker

          const geometryType = (geojson as { type?: string }).type ||
            (entity.attributes.geometry_type as string);

          // Hide only when the polygon is really drawn; otherwise keep the marker (#115)
          const drawn = this._incidentManager?.isPolygonDrawn(e.entityId) ?? false;
          if (!drawn || !isMarkerHiddenByPolygon(geojson, geometryType, polygonsRendered, hideMarkersForPolygons)) {
            return true;
          }

          if (polygonThreshold !== undefined) {
            const extent = polygonExtentCache.getExtent(e.entityId, geojson as GeoJSON.GeoJSON);
            // Large polygons (>= threshold) get markers, small ones don't
            if (extent >= polygonThreshold) {
              console.log("ABC Emergency Map: Large polygon, showing marker:", e.entityId, "extent:", Math.round(extent), "m");
              return true; // Show marker for large polygon
            }
            console.log("ABC Emergency Map: Small polygon, hiding marker:", e.entityId, "extent:", Math.round(extent), "m, threshold:", polygonThreshold, "m");
            return false; // Hide marker for small polygon
          }

          console.log("ABC Emergency Map: Skipping marker for polygon entity:", e.entityId, "type:", geometryType);
          return false; // Filter out - will be rendered as polygon
        })
      : allEntities; // Show all entities as markers when hide_markers_for_polygons is false

    // Clean up stale cache entries for entities that no longer exist
    if (polygonThreshold !== undefined) {
      const activeEntityIds = new Set(allEntities.map(e => e.entityId));
      polygonExtentCache.cleanup(activeEntityIds);
    }

    if (this._markerManager) {
      this._markerManager.updateMarkers(entitiesForMarkers);
      // Apply zoom-based visibility to newly created markers
      this._updateMarkerZoomVisibility();

      // Announce marker count changes to screen readers
      const newCount = this._markerManager.markerCount;
      if (newCount !== this._previousMarkerCount) {
        this._previousMarkerCount = newCount;
        if (newCount > 0) {
          const plural = newCount === 1 ? "marker" : "markers";
          this._announceChange(`${newCount} entity ${plural} displayed`);
        }
      }
    }

    // Update history trails (async, will render when data arrives)
    // Only track history for non-polygon entities (markers)
    if (this._historyManager) {
      this._historyManager.updateConfig(this._config);
      const entityIds = entitiesForMarkers.map((e) => e.entityId);
      // Fire and forget - trails will update asynchronously
      this._historyManager.updateTrails(this.hass, entityIds);
    }

    // Update bounds manager config and fit to all positions
    if (this._boundsManager) {
      this._boundsManager.updateConfig(this._config);

      // Collect all positions from markers and zones
      const positions: [number, number][] = [];

      if (this._markerManager) {
        positions.push(...this._markerManager.getMarkerPositions());
      }

      if (this._zoneManager) {
        positions.push(...this._zoneManager.getZonePositions());
      }

      // Get polygon bounds separately - these are actual bounds, not centroids
      const polygonBounds = this._incidentManager?.getPolygonBounds();

      // Note: History trail positions are not included in bounds calculation
      // to avoid sudden map jumps when history loads

      // Fit bounds to show all positions, including polygon bounds
      this._boundsManager.fitToPositionsAndBounds(positions, polygonBounds);
    }
  }


  /**
   * Returns the card size for Home Assistant layout calculations.
   */
  public getCardSize(): number {
    return 5;
  }

  /**
   * Returns the configuration element for the card editor.
   */
  static getConfigElement(): HTMLElement {
    return document.createElement(EDITOR_LOADER_TAG);
  }

  /**
   * Returns stub configuration for new card instances.
   */
  static getStubConfig(): ABCEmergencyMapCardConfig {
    return {
      type: "custom:abc-emergency-map-card",
      title: "ABC Emergency Map",
    };
  }
}

// Register the card with the custom elements registry
declare global {
  interface HTMLElementTagNameMap {
    "abc-emergency-map-card": ABCEmergencyMapCard;
  }
}

// Card registration for HACS and Home Assistant
(window as unknown as Record<string, unknown[]>).customCards =
  (window as unknown as Record<string, unknown[]>).customCards || [];
(window as unknown as Record<string, unknown[]>).customCards.push({
  type: "abc-emergency-map-card",
  name: "ABC Emergency Map Card",
  description:
    "Display ABC Emergency incident polygons on a Leaflet map with Australian Warning System colors",
  preview: true,
});
