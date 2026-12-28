/**
 * ABC Emergency Map Card
 *
 * A custom Lovelace card for Home Assistant that displays
 * ABC Emergency incident polygons on a Leaflet map.
 */

import { leaflet } from "./card-leaflet";
import { LitElement, html, nothing, PropertyValues, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant } from "custom-card-helpers";
import type { EntitySuggestionHass } from "./entity-suggestion";
import { areaLevelStyles } from "./area-level-styles";
import { styles } from "./styles";
import { getEntitySuggestion } from "./entity-suggestion";
import { describeSourceHealth, localizedSourceHealth, sourceStatusIcon } from "./source-health";
import type { ABCEmergencyMapCardConfig, EntityMarkerData, TileProviderConfig, TileProviderPreset } from "./types";
import {
  DEFAULT_DARK_MODE,
  DEFAULT_HIDE_MARKERS_FOR_POLYGONS,
  validateVisibilityConfig,
} from "./types";
import { polygonExtentCache } from "./geometry-utils";
import { loadLeaflet, injectLeafletCSS } from "./leaflet-loader";
import { waitForElementById } from "./wait-for-element";
import { resolveTileProvider, TILE_PROVIDERS } from "./tile-providers";
import { haRasterTemplate, HaTileSession } from "./ha-tile-session";
import { mountHaRaster, type HaBasemapState } from "./ha-raster-layer";
import { EntityMarkerManager, getAllEntities, getBadgeEntityIds, NativeGeoLocationSourceIndex } from "./entity-markers";
import { NativeSourceSubscription } from "./native-source-subscription";
import { ZoneManager, getAllZones } from "./zone-renderer";
import { BoundsManager, eventTypeLabel } from "./bounds-manager";
import { participatesInLocalFit } from "./fit-policy";
import { HistoryTrailManager } from "./history-trails";
import { IncidentPolygonManager } from "./incident-polygons";
import { IncidentBadgeTracker, badgeLabel, resolveBadgePosition, type IncidentBadgeState } from "./incident-badge";
import { DEFAULT_SHOW_BADGE, DEFAULT_SHOW_NEW_INDICATOR } from "./types";
import { clearControlColumn, POPUP_OPEN_CLASS, fitControlCrowdsPopup, isNarrowMap } from "./control-clearance";
import { followReducedMotion, reducedMotion } from "./reduced-motion";
import { IncidentChangeStatus, type ChangeTarget } from "./incident-change-status";
import { refreshPopupCue } from "./incident-popup";
import { restorePopup, revealFocusedMarker } from "./focus-reveal";
import { MarkerGrouping } from "./marker-grouping";
import { areaSizeAtZoom0, countSuffix, hiddenText, incidentCount, shownText, toggleAction, withoutVisibleArea, type MapIncident } from "./hidden-incidents";
import { composing } from "./map-handoff";
import { pointInGeometry } from "./marker-groups";
import { buildIncidentRows, isIncidentListEnabled, renderIncidentList, type IncidentListRow } from "./incident-list";
import { isLegendEnabled, renderLevelLegend } from "./level-legend";
import { cardNumber, french, localizeLeafletZoom } from "./ha-locale";
import { CARD_STRINGS, cardFormat, cardText } from "./card-strings";
import { StateUpdateTracker, type StateChangedEventLike } from "./state-update-tracker";
import { StateEventSubscription } from "./state-event-subscription";
import { VisibilityGate } from "./visibility-gate";
import {
  isCastEnvironment,
  classifyCastError,
  getCastErrorMessage,
} from "./cast-compat";
import type { LatLng, Map as LeafletMap, TileLayer } from "leaflet";

// The editor loads on demand through the loader (#137).
import "./editor-loader";
import "./emergency-overview";
import { EDITOR_LOADER_TAG } from "./editor-loader";

// Note: The global L declaration is in leaflet-types.d.ts

/** Default center point for Australia */
const DEFAULT_CENTER: [number, number] = [-25.2744, 133.7751];

/** Default initial zoom; kept separate from an explicitly configured zoom. */
const DEFAULT_ZOOM = 10;

/** Wait (ms) until the hidden count is stable, so the first fit gives one announcement (#357). */
const HIDDEN_ANNOUNCE_DELAY_MS = 1000;
/** A new zoom step within this time (ms) belongs to the same gesture (#357). */
const ZOOM_GESTURE_GAP_MS = 300;
/** Time (ms) after which "Show" says that it is working, and the longest block of work before a pause. */
const BUSY_DELAY_MS = 300;
const WORK_SLICE_MS = 40;

/** Card loading states */
type LoadingState = "loading" | "ready" | "error";

@customElement("abc-emergency-map-card")
export class ABCEmergencyMapCard extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;
  /** Set by Home Assistant: "grid" in Sections, "panel" in panel view (#129). */
  @property({ reflect: true }) public layout?: string;
  @state() private _config?: ABCEmergencyMapCardConfig;
  @state() private _loadingState: LoadingState = "loading";
  @state() private _errorMessage?: string;
  private _lastErrorType?: ReturnType<typeof classifyCastError>;
  private _lastErrorWasCast = false;
  private _lastErrorMessage?: string;
  /** Visible plain-text source status (#121). Stored as a string so equal text does not re-render. */
  @state() private _sourceStatusMessage?: string;
  /** Source health state behind the status line, for its icon (#121). */
  @state() private _sourceStatusState?: string;
  @state() private _currentDarkMode: boolean = false;

  /** Leaflet map instance */
  private _map?: LeafletMap;
  private _incidentChanges?: IncidentChangeStatus;
  /** Number of the newest _initializeMap call; an older call must stop (#337). */
  private _initRun = 0;
  /** HA can move a card between columns without destroying the card (#203). */
  private _disconnectTimer?: number;

  /** Tile layer instance */
  private _tileLayer?: TileLayer;

  /** Current tile provider configuration for change detection */
  private _currentTileConfig?: TileProviderConfig;
  @state() private _basemapMessage?: string;
  /** True only for a deliberate `none` basemap; never together with a warning (#133). */
  @state() private _basemapNeutral = false;
  @state() private _haBasemap?: HaBasemapState;
  private _haBasemapCleanup?: () => void;
  private _haBasemapRetry?: () => void;
  @state() private _popupOpen = false;
  private _failedTileUrl?: string;
  private _tileErrors = 0;

  /** Entity marker manager */
  private _markerManager?: EntityMarkerManager;

  /** Incident badge tracker (#128): baseline at first render, "new" only after it. */
  private _badgeTracker = new IncidentBadgeTracker();
  @state() private _badgeState: IncidentBadgeState = { count: 0, newCount: 0 };

  /** Grouped marker view (#134); set only when group_markers is on. */
  private _grouping?: MarkerGrouping;

  /** Incident list rows (#122). Built only when show_incident_list is on. */
  @state() private _incidentRows: IncidentListRow[] = [];
  /** True when the rendered incident list overflows its max-height (#122). */
  @state() private _incidentOverflow = false;
  /** Entity id of the list row whose details were opened; focus returns to it on close. */
  private _listOpenerId?: string;
  /** Live getter for the real keyboard opener of the open popup (#307). */
  private _keyboardOpener?: () => HTMLElement | undefined;
  /** The exact popup those openers belong to; no other popup's close may consume them. */
  private _openerPopup?: unknown;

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

  /** Popup that last opened, tracked for Fit all suppression (#139) */
  private _fitPopup?: { getElement?: () => HTMLElement | undefined; isOpen?: () => boolean };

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
  @state() private _externalMapChrome = false;

  /** Card width when an open legend started to hold the map height (#340) */
  private _heldWidth = 0;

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

  /** Incidents in the strip under the map: hidden at this zoom, or shown only because of "Show" (#357). */
  @state() private _hiddenCount = 0;
  /** "Show" was used: marker_min_zoom is ignored until "Hide", or until the card is left (#357). */
  @state() private _ignoreMinZoom = false;
  @state() private _showBusy = false;
  /** True when no warning area that is large enough to see is in the view (#357). */
  @state() private _viewIsEmpty = false;
  private _showRun = 0;
  private _hiddenNow = 0;
  /** False until the first fit had time to end, so the strip does not flash while the map loads (#357). */
  private _hiddenSettled = false;
  private _zoomGesture = false;
  private _zoomGestureTimer?: number;
  private _hiddenTimer?: number;
  /** Compare the effective wording, not the locale object or the count alone (#357). */
  private _lastZoomMessage = "";
  private _previousClearCount = 0;
  private _lastNotice: "hidden" | "shown" | "clear" | "markers" = "markers";
  /** Every incident with a position, from the last data update (#357). */
  private _mapIncidents: MapIncident[] = [];
  /** Areas that were too small to see while markers were shown; they keep a marker (#357). */
  private _smallAreas = new Set<string>();
  private _entityData: ReadonlyMap<string, EntityMarkerData> = new Map();
  /** The part of them that has a marker only for this reason (#357). */
  private _extraMarkers: ReadonlySet<string> = new Set();
  private _hiddenButtonHadFocus = false;
  /** The "No basemap" label would lie under a control, so only screen readers get it (#357). */
  @state() private _labelMeetsControl = false;

  private _stateTracker?: StateUpdateTracker;
  private _stateEventSubscription = new StateEventSubscription();
  private _stateEventConnection?: HomeAssistant["connection"];

  static styles = [styles, areaLevelStyles];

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

    if (config.fit_excluded_event_types !== undefined &&
      (!Array.isArray(config.fit_excluded_event_types) ||
        !config.fit_excluded_event_types.every(type => typeof type === "string"))) {
      throw new Error("fit_excluded_event_types must be a list of exact event_type strings");
    }

    if (this._config?.marker_min_zoom !== config.marker_min_zoom) this._resetShowHidden();
    this._config = {
      title: "ABC Emergency Map",
      hours_to_show: 24,
      dark_mode: DEFAULT_DARK_MODE,
      show_warning_levels: true,
      ...config,
    };
    if (this._map) {
      this._reconcileZoomListener();
      this._checkThemeChange();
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
      this._incidentManager?.replaceOpeners(new Set());
      this._refreshHidden();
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
      return html`<ha-card>${cardText(CARD_STRINGS.errors.invalidConfiguration, this.hass?.locale)}</ha-card>`;
    }

    const themeClass = this._currentDarkMode ? "theme-dark" : "theme-light";
    const cardTitle = this._config.title || cardText(CARD_STRINGS.map.title, this.hass?.locale);

    return html`
      <ha-card class="${themeClass}">
        <!-- Skip link for keyboard navigation -->
        <a
          href="#map-content-end"
          class="skip-link"
          @click=${this._handleSkipLink}
        >
          ${cardText(CARD_STRINGS.map.skip, this.hass?.locale)}
        </a>

        ${this._config.title
          ? html`
            <div class="card-header">
              <span class="header-title" id="map-title">${this._config.title}</span>
            </div>
          `
          : ""}
        ${this._sourceStatusMessage
          ? html`<div class="source-status" part="source-status source-status-${this._sourceStatusState ?? "none"}" role="status" data-testid="source-status" data-state="${this._sourceStatusState ?? ""}">
              <ha-icon aria-hidden="true" icon="${sourceStatusIcon(this._sourceStatusState)}"></ha-icon>
              <span>${this._sourceStatusMessage}${this._sourceStatusState === "unavailable" || this._sourceStatusState === "partial"
                ? `${/[.!?…]$/u.test(this._sourceStatusMessage) ? "" : "."} ${cardText(CARD_STRINGS.map.incidentCoverageIncomplete, this.hass?.locale)}` : ""}</span>
            </div>`
          : ""}
        ${this._config.fit_excluded_event_types?.length
          ? html`<div class="fit-control-explanation">${cardFormat(CARD_STRINGS.fit.localExplanation, this.hass?.locale, { eventTypes: this._config.fit_excluded_event_types.map((type) => eventTypeLabel(type, this.hass?.locale)).join(", ") })}</div>`
          : ""}
        ${this._renderHaBasemapWarning()}
        <!-- The live region stays; only a new or changed notice is announced. In Sections the title and the text share a line (#351). -->
        <div role="status" aria-live="polite" aria-atomic="true" data-testid="basemap-live">${this._basemapMessage && this._loadingState === "ready"
          ? html`<div class="basemap-status" data-testid="basemap-status">
              <strong><ha-icon aria-hidden="true" icon="mdi:alert-circle-outline"></ha-icon> ${cardText(CARD_STRINGS.basemap.unavailable, this.hass?.locale)}${this.layout === "grid" ? french(this.hass?.locale) ? "\u00a0:" : ":" : ""}</strong>
              <span>${this._basemapMessage}</span>
            </div>`
          : ""}</div>
        ${this._config.group_markers
          ? html`<div class="group-rail group-rail-top" role="group" aria-label=${cardText(CARD_STRINGS.map.warningLocations, this.hass?.locale)}></div>`
          : ""}
        <div class="map-external-toolbar" ?hidden=${!this._externalMapChrome}>
          <div class="map-external-controls"></div>
          ${this._externalMapChrome ? this._renderBadge() : ""}
        </div>
        <div
          class="map-wrapper"
          role="region"
          aria-label=${cardTitle}
        >
          ${this._renderMapContent()}
          ${this._haBasemap === "loading" && this._loadingState === "ready"
            ? html`<div class="ha-tile-loading" role="status">${cardText(CARD_STRINGS.map.loadingBase, this.hass?.locale)}</div>`
            : ""}
          ${this._basemapNeutral && !this._basemapMessage && this._loadingState === "ready"
            ? html`<div class="basemap-neutral ${this._popupOpen || this._labelMeetsControl ? "is-visually-hidden" : ""}" data-testid="basemap-neutral">${cardText(CARD_STRINGS.basemap.neutral, this.hass?.locale)}</div>`
            : ""}
          ${this._externalMapChrome ? "" : this._renderBadge()}
          ${this._hiddenCount && !this._ignoreMinZoom && this._viewIsEmpty && !this._popupOpen && this._loadingState === "ready"
            ? html`<div class="hidden-incidents-line" aria-hidden="true">${hiddenText(this._hiddenCount, this.hass?.locale)}</div>` : ""}
        </div>
        <div class="map-focus-caption"></div>
        <div class="map-external-attribution" ?hidden=${!this._externalMapChrome}></div>
        ${this._renderHiddenNotice()}
        <div class="area-level-recovery"></div>
        ${this._loadingState === "error" ? "" : renderLevelLegend(this._config, this.hass?.locale, (e) => this._holdMapHeight(e), (e) => this._afterLegendToggle(e))}
        ${this._config.group_markers
          ? html`<div class="group-rail group-rail-bottom" role="group" aria-label=${cardText(CARD_STRINGS.map.peopleDevices, this.hass?.locale)}></div>
              <svg class="group-connectors" aria-hidden="true" fill="none"></svg>
              <div class="group-panel" role="group"></div>`
          : ""}
        ${this._loadingState === "ready"
          ? renderIncidentList(this._config, this._incidentRows, (id) => this._selectIncident(id), this._incidentOverflow, this.hass?.locale, this.hass?.config?.time_zone, () => this._measureListOverflow(), (e, id) => this._handleRowKeydown(e, id))
          : ""}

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
   * In Sections and panel views the map takes the spare height. Keep its height while
   * the legend is open (#340), so no incident leaves the view; the card scrolls instead.
   */
  private _holdMapHeight(e: Event): void {
    const map = this.shadowRoot?.querySelector<HTMLElement>(".map-wrapper");
    const opening = !(e.currentTarget as HTMLElement).closest("details")!.open;
    if (map && opening && this.layout) map.style.setProperty("--map-held-flex", `0 0 ${map.offsetHeight}px`);
    this._heldWidth = this.offsetWidth;
  }

  private _afterLegendToggle(e: Event): void {
    const legend = e.currentTarget as HTMLDetailsElement;
    if (legend.open && this.layout) legend.scrollIntoView?.({ block: "nearest" });
    this._grouping?.refreshConnectors();
  }

  private _renderHaBasemapWarning(): TemplateResult | undefined {
    if ((this._haBasemap !== "partial" && this._haBasemap !== "unavailable") || this._loadingState !== "ready") return;
    const partial = this._haBasemap === "partial";
    return html`<div class="ha-tile-error">
      <span role="status">${partial
        ? html`<strong>${cardText(CARD_STRINGS.basemap.partialTitle, this.hass?.locale)}</strong> ${cardText(CARD_STRINGS.basemap.partial, this.hass?.locale)}`
        : cardText(CARD_STRINGS.basemap.nativeUnavailable, this.hass?.locale)}</span>
      ${this._haBasemapRetry ? html`<button type="button" @click=${this._haBasemapRetry}>${cardText(CARD_STRINGS.basemap.retry, this.hass?.locale)}</button>` : ""}
    </div>`;
  }

  /** Under the map, not over it: it covers no incident, and the map does not move when it appears (#357). */
  private _renderHiddenNotice(): TemplateResult | string {
    if (!this._hiddenCount || this._loadingState !== "ready") return "";
    const locale = this.hass?.locale;
    const shown = this._ignoreMinZoom;
    const { label, name } = toggleAction(this._hiddenCount, shown, this._showBusy, locale);
    return html`<div class="hidden-incidents" data-testid="hidden-incidents">
      <ha-icon aria-hidden="true" icon=${shown ? "mdi:eye-outline" : "mdi:eye-off-outline"}></ha-icon>
      <span id="hidden-incidents-text"><strong>${incidentCount(this._hiddenCount, locale)}</strong>${` ${countSuffix(this._hiddenCount, shown, locale)}`}</span>
      <button type="button" class="hidden-incidents-toggle" aria-label=${name} aria-busy=${this._showBusy ? "true" : nothing}
        @click=${() => (shown ? this._hideAgain() : void this._showHidden())}>${label}</button>
      ${shown
        ? html`<button type="button" class="hidden-incidents-go" @click=${this._focusShownMarker}>${french(locale) ? "Aller aux repères" : "Go to the markers"}</button>`
        : ""}
    </div>`;
  }

  /** The zoom limit for markers; 0 means that there is none. */
  private _markerLimit(): number | undefined {
    const limit = this._config?.marker_min_zoom;
    return limit !== undefined && limit > 0 ? limit : undefined;
  }

  private _belowLimit(): boolean {
    const limit = this._markerLimit();
    return limit !== undefined && this._map!.getZoom() < limit;
  }

  /** True when the zoom, or "Show", lets markers appear. */
  private _markersShown(): boolean {
    return this._ignoreMinZoom || !this._belowLimit();
  }

  /** Incidents that the limit leaves without anything to see at this zoom. "Show" does not change this. */
  private _limitedIncidents(): MapIncident[] {
    if (!this._belowLimit()) return [];
    const badges = this._incidentManager?.representedAreas;
    return withoutVisibleArea(this._mapIncidents, this._map!.getZoom())
      .filter(incident => !incident.areaSize || !badges?.has(incident.id));
  }

  /** Shows every marker at any zoom. The stored configuration does not change (#357). */
  private async _showHidden(): Promise<void> {
    if (!this._map || this._showBusy || this._ignoreMinZoom || !this._limitedIncidents().length) return;
    const run = ++this._showRun;
    const busyTimer = window.setTimeout(() => { this._showBusy = true; }, BUSY_DELAY_MS);
    const done = await this._prepareSmallAreaMarkers(run);
    window.clearTimeout(busyTimer);
    if (!done || run !== this._showRun || !this._map) return;
    this._showBusy = false;
    const limited = this._limitedIncidents();
    const positions = limited.map((incident) => incident.position);
    const view = this._map.getBounds();
    this._ignoreMinZoom = true;
    this._updateMapData();
    this._sayNow();
    // Without one of them in the view, the action would seem to do nothing.
    if (!positions.some((position) => view.contains(position))) this._boundsManager?.showPositions(positions);
  }

  /** Makes the missing markers in short blocks, so the page can show that it is working. False when it was stopped. */
  private async _prepareSmallAreaMarkers(run: number): Promise<boolean> {
    let start = performance.now();
    for (const { id, areaSize } of this._limitedIncidents()) {
      if (areaSize <= 0 || this._smallAreas.has(id)) continue;
      this._smallAreas.add(id);
      const data = this._grouping ? undefined : this._entityData.get(id);
      if (data) this._markerManager?.addHidden(data);
      if (performance.now() - start < WORK_SLICE_MS) continue;
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (run !== this._showRun || !this._map) return false;
      start = performance.now();
    }
    return true;
  }

  /** Applies marker_min_zoom again (#357). */
  private _hideAgain(): void {
    if (!this._map) return;
    const popup = this._currentPopup();
    if (popup?._source?.getLatLng) {
      // Its marker goes away. The focus stays on the button.
      this._listOpenerId = this._keyboardOpener = this._openerPopup = undefined;
      this._map.closePopup();
    }
    this._resetShowHidden();
    this._updateMapData();
    this._sayNow();
  }

  private _resetShowHidden(): void {
    this._showRun++;
    this._showBusy = false;
    this._ignoreMinZoom = false;
    this._smallAreas.clear();
  }

  /** Moves the focus from the strip to the first shown marker, a warning in the view if there is one (#357). */
  private _focusShownMarker(): void {
    const ids = this._limitedIncidents();
    const view = this._map?.getBounds();
    const first = ids.find((incident) => view?.contains(incident.position)) ?? ids[0];
    const target = this._grouping
      ? this.shadowRoot?.querySelector<HTMLElement>(".group-target, .group-rail button")
      : first && this._markerManager?.elementFor(first.id);
    (target ?? this.shadowRoot?.getElementById("map"))?.focus();
  }

  /** Follows a zoom gesture: the strip changes only after its last step (#357). */
  private _trackZoomGesture(active: boolean): void {
    window.clearTimeout(this._zoomGestureTimer);
    this._zoomGesture = true;
    if (active) return;
    this._zoomGestureTimer = window.setTimeout(() => {
      this._zoomGesture = false;
      this._refreshHidden();
    }, ZOOM_GESTURE_GAP_MS);
  }

  /** Counts the hidden incidents again, after a zoom or a data update (#357). */
  private _refreshHidden(): void {
    if (!this._map || this._loadingState !== "ready" || this._zoomGesture) return;
    const count = this._limitedIncidents().length;
    const changed = count !== this._hiddenNow;
    this._hiddenNow = count;
    if (this._hiddenSettled) this._publishHidden();
    // A pending timer reads the latest locale at delivery. Unrelated refreshes
    // must not postpone it or cause an intermediate translation.
    if (this._hiddenTimer !== undefined && !changed) return;
    const message = this._zoomMessage();
    if (!message || message === this._lastZoomMessage) {
      window.clearTimeout(this._hiddenTimer);
      this._hiddenTimer = undefined;
      return;
    }
    window.clearTimeout(this._hiddenTimer);
    this._hiddenTimer = window.setTimeout(() => {
      this._hiddenTimer = undefined;
      if (this._zoomGesture || this._loadingState !== "ready") return;
      this._hiddenSettled = true;
      this._publishHidden();
      this._announceHidden();
    }, HIDDEN_ANNOUNCE_DELAY_MS);
  }

  private _publishHidden(): void {
    this._hiddenCount = this._hiddenNow;
    this._refreshViewIsEmpty();
  }

  private _refreshViewIsEmpty(): void {
    if (!this._map || !this._hiddenCount) return;
    const view = this._map.getBounds();
    const small = new Set(this._limitedIncidents().map((incident) => incident.id));
    this._viewIsEmpty = this._mapIncidents.length === this._hiddenCount ||
      !this._incidentManager?.hasAreaIn(view, small);
  }

  private _markerText(count: number): string {
    return cardFormat(count === 1 ? CARD_STRINGS.map.markerCountOne : CARD_STRINGS.map.markerCountMany,
      this.hass?.locale, { count: cardNumber(count, this.hass?.locale) });
  }

  private _noticeKind(): typeof this._lastNotice {
    if (this._hiddenNow) return this._ignoreMinZoom ? "shown" : "hidden";
    if (this._lastNotice === "hidden" || (this._lastNotice === "clear" && this._previousMarkerCount === this._previousClearCount)) return "clear";
    return "markers";
  }

  private _zoomMessage(): string {
    switch (this._noticeKind()) {
      case "shown": return shownText(this._hiddenNow, this.hass?.locale);
      case "hidden": return hiddenText(this._hiddenNow, this.hass?.locale);
      case "clear": return hiddenText(0, this.hass?.locale);
      case "markers": return this._previousMarkerCount && this._markersShown() ? this._markerText(this._previousMarkerCount) : "";
    }
  }

  private _announceHidden(): void {
    const message = this._zoomMessage();
    if (!message || message === this._lastZoomMessage) return;
    this._lastZoomMessage = message;
    this._lastNotice = this._noticeKind();
    this._previousClearCount = this._previousMarkerCount;
    this._announceChange(message);
  }

  /** The same localized path handles a user action without the initial fit delay. */
  private _sayNow(): void {
    window.clearTimeout(this._hiddenTimer);
    this._hiddenTimer = undefined;
    if (!this._zoomGesture && this._loadingState === "ready") this._announceHidden();
  }

  /** While markers are shown, an area that is too small to see also gets one. True when the set grew. */
  private _growSmallAreas(): boolean {
    if (!this._map || this._markerLimit() === undefined || !this._markersShown()) return false;
    const before = this._smallAreas.size;
    for (const { id, areaSize } of withoutVisibleArea(this._mapIncidents, this._map.getZoom())) {
      if (areaSize > 0) this._smallAreas.add(id);
    }
    return this._smallAreas.size > before;
  }

  /** Keeps the notices apart where the card has little room (#357). */
  private _fitNotices(): void {
    const card = this.shadowRoot?.querySelector<HTMLElement>("ha-card");
    if (!card) return;
    // In a card with a fixed height, the basemap notice keeps only its title when the strip would not fit.
    card.removeAttribute("data-compact");
    if (this.layout === "grid" && this._hiddenCount && card.querySelector(".basemap-status")) {
      card.toggleAttribute("data-compact", card.scrollHeight > card.clientHeight);
    }
    // The label gives way to a control. Measured at its full size.
    const label = card.querySelector<HTMLElement>(".basemap-neutral");
    if (!label || this._popupOpen) return;
    label.classList.remove("is-visually-hidden");
    const box = label.getBoundingClientRect();
    const meets = [...card.querySelectorAll(".fit-control, .leaflet-control-zoom")].some((control) => {
      const other = control.getBoundingClientRect();
      return other.width > 0 && other.left < box.right && other.right > box.left && other.bottom > box.top && other.top < box.bottom;
    });
    label.classList.toggle("is-visually-hidden", meets);
    this._labelMeetsControl = meets;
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
   * the matching marker or polygon, then its popup opens. Move the incident
   * into view first, so the popup anchor is on screen.
   */
  private _selectIncident(id: string): void {
    if (this._grouping) {
      // Grouped mode shows details under the map and never moves the camera (#134).
      this._grouping.openItem(id, () => this.shadowRoot?.querySelector<HTMLElement>(`[data-incident-id="${CSS.escape(id)}"]`) ?? undefined);
      return;
    }
    const entity = this.hass?.states[id];
    const latitude = entity?.attributes.latitude;
    const longitude = entity?.attributes.longitude;
    if (this._map && typeof latitude === "number" && typeof longitude === "number" &&
      Number.isFinite(latitude) && Number.isFinite(longitude) &&
      !this._map.getBounds().contains([latitude, longitude])) {
      // A synchronous move makes the popup anchor visible before Leaflet measures
      // the popup; its post-open placement then clears the map edges.
      this._map.panTo([latitude, longitude], { animate: false });
    }
    this._openFrom(id, undefined, () => {
      return !!(this._markerManager?.openMarkerPopup(id) || this._incidentManager?.openPolygonPopup(id));
    });
  }

  /**
   * Opens a popup and ties its list row or keyboard opener to it. Leaflet closes
   * the previous popup while opening the next one, so the openers stay empty
   * during the open and are bound afterwards to the popup that is then current
   * (also when it was already open). An open that reports `false` opened
   * nothing, so the popup already on the map keeps its own openers (#309).
   */
  private _syncGrouping(): void {
    const wanted = this._config?.group_markers === true;
    if (wanted === !!this._grouping || !this._map || !this.shadowRoot) return;
    this._map.closePopup?.();
    const polygons = this._incidentManager;
    if (wanted) {
      const root = this.shadowRoot;
      this._grouping = new MarkerGrouping({
        map: this._map,
        root,
        onActiveItem: id => this._incidentManager?.selectAreaLevel(id),
        geometry: (id) => this._incidentManager?.geometryFor(id),
        polygonOpener: (id) => this._incidentManager?.openerElement(id),
        announce: (message) => this._announceChange(message),
      });
      this._markerManager?.clear();
      this._previousMarkerCount = 0;
    } else {
      this._grouping?.destroy();
      this._grouping = undefined;
    }
    if (polygons) {
      // Areas bind their click behaviour when drawn: draw them again.
      polygons.clear();
      polygons.onPick = wanted ? (id, latlng) => this._pickArea(id, latlng) : undefined;
      polygons.onOpenerFocus = wanted ? (id) => this._grouping?.highlightArea(id) : undefined;
    }
  }

  /** Grouped mode: a tap lists every drawn area that covers the point (#134). */
  private _pickArea(id: string, latlng?: LatLng): void {
    const manager = this._incidentManager;
    if (!manager) return;
    const ids = latlng
      ? manager.drawnIds.filter((other) => other === id || pointInGeometry(latlng.lat, latlng.lng, manager.geometryFor(other)))
      : [id];
    this._grouping?.openAreas(ids, () => manager.openerElement(id));
  }

  private _openFrom(listId: string | undefined, keyboard: (() => HTMLElement | undefined) | undefined, open: () => boolean | void): void {
    const previous = [this._listOpenerId, this._keyboardOpener, this._openerPopup] as const;
    this._listOpenerId = undefined;
    this._keyboardOpener = undefined;
    this._openerPopup = undefined;
    if (open() === false) {
      [this._listOpenerId, this._keyboardOpener, this._openerPopup] = previous;
      return;
    }
    this._listOpenerId = listId;
    this._keyboardOpener = keyboard;
    this._openerPopup = this._currentPopup();
  }

  /**
   * Escape on the list row that opened the live popup closes it (#309). Focus
   * stays on the row. Any other Escape is left to the page.
   */
  private _handleRowKeydown(e: KeyboardEvent, id: string): void {
    if (e.key !== "Escape" || e.defaultPrevented || composing(e)) return;
    const popup = this._currentPopup();
    if (!popup || this._openerPopup !== popup || this._listOpenerId !== id) return;
    e.preventDefault();
    e.stopPropagation();
    this._map?.closePopup();
  }

  /** The popup on the map. Leaflet keeps map._popup after close, so require the layer to be there. */
  private _currentPopup() {
    const popup = (this._map as unknown as { _popup?: { _source?: { getElement?: () => HTMLElement | undefined; getLatLng?: () => LatLng } } } | undefined)?._popup;
    return popup && this._map?.hasLayer(popup as unknown as import("leaflet").Layer) ? popup : undefined;
  }

  /** Keeps basemap announcements in the accessibility tree while giving popups visual priority. */
  private _bindPopupLifecycle(): void {
    if (!this._map) return;
    // A zoom or re-fit moves the popup with its anchor: restore it once (#98, #129).
    // Narrow maps keep the camera the user zoomed to, as before (#209).
    this._map.on("zoomstart", () => this._trackZoomGesture(true));
    this._map.on("moveend", () => this._refreshViewIsEmpty());
    this._map.on("zoomend", () => {
      this._trackZoomGesture(false);
      this._grouping?.setMarkersVisible(this._markersShown());
      if (this._map && !isNarrowMap(this._map as never)) this._placeOpenPopup();
    });
    this._map.on("popupopen", (e?: { popup?: { getElement?: () => HTMLElement | undefined; isOpen?: () => boolean } }) => {
      this._popupOpen = true;
      // Marker focus must not pan the map under an open popup (#129).
      this._map?.getContainer?.()?.classList.add(POPUP_OPEN_CLASS);
      // Space on the close control must close like Enter and click (#307).
      const closeButton = e?.popup?.getElement?.()?.querySelector<HTMLElement>("a.leaflet-popup-close-button");
      if (closeButton && !closeButton.dataset.spaceBound) {
        closeButton.dataset.spaceBound = "1";
        closeButton.addEventListener("keydown", (event: KeyboardEvent) => {
          if (event.key !== " " || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          closeButton.click();
        });
      }
      // A narrow map has no room for Fit all beside an eligible place popup (#139).
      // Popups without a handoff, such as warnings, never suppress it.
      this._fitPopup = e?.popup;
      this._syncFitSuppression();
      // A keyboard open keeps the warning header and Close on screen, also when
      // the page was scrolled down a tall map; a pointer open never scrolls.
      // Read the opener inside the frame: popupopen fires within open(), before
      // _openFrom records it.
      requestAnimationFrame(() => revealFocusedMarker(this._map?.getContainer?.(), { scroll: !!this._keyboardOpener }));
    });
    // The marker moves with the camera: judge its visibility again (#129).
    this._map.on("moveend zoomend", () => this._scheduleFocusReveal());
    this._map.on("popupclose", (e?: { popup?: unknown }) => {
      restorePopup(this._map?.getContainer?.());
      this._popupOpen = false;
      this._fitPopup = undefined;
      this._map?.getContainer?.()?.classList.remove("fit-control-suppressed", POPUP_OPEN_CLASS);
      this._scheduleFocusReveal({ scroll: true });
      // Another popup closing must not consume the openers of the bound one.
      if (e?.popup && this._openerPopup && e.popup !== this._openerPopup) return;
      this._openerPopup = undefined;
      const fromList = this._listOpenerId !== undefined;
      this._restoreListFocus();
      if (!fromList) this._restoreKeyboardOpener();
    });
  }

  /** Names a hidden focused marker once popup placement and layout are done (#129). */
  private _scheduleFocusReveal(options?: { scroll: boolean }): void {
    requestAnimationFrame(() => revealFocusedMarker(this._map?.getContainer?.(), options));
  }

  /**
   * Recomputes Fit all suppression from the live popup and the current map
   * width, so a resize with the popup open cannot leave it stale (#139).
   * Class-only: focus and popup DOM are untouched.
   */
  private _syncFitSuppression(): void {
    const container = this._map?.getContainer?.();
    if (!container) return;
    const popup = this._fitPopup;
    const live = !!popup && popup.isOpen?.() !== false;
    const eligible = live && (!!popup?.getElement?.()?.querySelector?.(".map-handoff") ||
      fitControlCrowdsPopup(this._map as never));
    container.classList.toggle("fit-control-suppressed",
      eligible && isNarrowMap(this._map as never));
  }

  /** Returns focus to the real marker or warning opener of a keyboard-opened popup (#307). */
  private _restoreKeyboardOpener(): void {
    const get = this._keyboardOpener;
    this._keyboardOpener = undefined;
    if (!get) return;
    const el = get();
    if (el?.isConnected) el.focus({ preventScroll: true });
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
    const label = badgeLabel(this._badgeState, showNew, this.hass?.locale);
    const isFrench = french(this.hass?.locale);
    const count = cardNumber(this._badgeState.count, this.hass?.locale);
    const newText = label.newText && isFrench ? `+${cardNumber(this._badgeState.newCount, this.hass?.locale)} nouveau${this._badgeState.newCount === 1 ? "" : "x"}` : label.newText;
    const accessibleName = isFrench
      ? `${count} incident${this._badgeState.count === 1 ? "" : "s"}${newText ? `, ${newText}` : ""}`
      : label.newText ? `${count} incident${this._badgeState.count === 1 ? "" : "s"}, ${label.newText}` : `${count} incident${this._badgeState.count === 1 ? "" : "s"}`;

    return html`
      <div
        class="incident-badge badge-${position}"
        role="status"
        aria-label="${accessibleName}"
      >
        <span class="badge-count" aria-hidden="true">${count}</span>
        ${newText
          ? html`<span class="badge-new" aria-hidden="true">${newText}</span>`
          : ""}
      </div>
    `;
  }

  /**
   * Renders the map content based on loading state.
   */
  private _renderMapContent(): TemplateResult {
    const inCast = isCastEnvironment();
    const describedBy = this._hiddenCount ? "hidden-incidents-text" : nothing;

    switch (this._loadingState) {
      case "loading":
        return html`
          <div class="loading-container" role="status" aria-label=${cardText(CARD_STRINGS.map.loading, this.hass?.locale)}>
            <ha-circular-progress indeterminate></ha-circular-progress>
            <div class="loading-text">
              ${french(this.hass?.locale) ? `Chargement de la carte${inCast ? " (mode Cast)" : ""}…` : `Loading map${inCast ? " (Cast mode)" : ""}...`}
            </div>
          </div>
        `;
      case "error":
        return html`
          <div class="error-container" role="alert">
            <ha-icon icon="mdi:alert-circle" aria-hidden="true"></ha-icon>
            <div class="error-text">
              ${this._errorMessage || cardText(CARD_STRINGS.errors.loadFailed, this.hass?.locale)}
            </div>
            ${inCast
              ? html`
                  <div class="error-hint">
                    ${cardText(CARD_STRINGS.cast.hint, this.hass?.locale)}
                  </div>
                `
              : ""}
            <mwc-button @click=${this._retryLoad}>${french(this.hass?.locale) ? "Réessayer" : "Retry"}</mwc-button>
          </div>
        `;
      case "ready":
      default:
        return html`
          <div
            class="map-container"
            id="map"
            role="application"
            aria-describedby=${describedBy}
            aria-label=${cardText(CARD_STRINGS.map.interactiveName, this.hass?.locale)}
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

    // Escape closes an open incident popup (#299). Listen on the map container
    // only, so no global listener leaks across cards, and leave an Escape that
    // an inner control already handled alone.
    // An input method may use this Escape. Leaflet's document listener reads only
    // keyCode 27 and would close the popup, so the key stops here. Its default
    // action stays, and every other key passes.
    if (e.key === "Escape" && composing(e)) {
      if (this._currentPopup()) e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && !e.defaultPrevented) {
      const popup = this._currentPopup();
      if (!popup) return;
      const bound = this._openerPopup === popup;
      const keyboardOpener = bound ? this._keyboardOpener?.() : undefined;
      const source = keyboardOpener ?? this._incidentManager?.openerFor(popup._source) ?? popup._source?.getElement?.();
      e.preventDefault();
      e.stopPropagation();
      const fromList = bound && this._listOpenerId !== undefined;
      this._map.closePopup();
      // A list opener is restored by popupclose; otherwise return to the opener marker.
      if (!fromList && source?.isConnected) {
        // The popup's placement pan can push a low marker out of the map; bring it back
        // before focus so the focused opener stays visible. Only this path moves the camera.
        const ll = popup._source?.getLatLng?.();
        const mapBox = this._map.getContainer?.()?.getBoundingClientRect?.();
        const pin = source.getBoundingClientRect?.();
        const clipped = mapBox && pin && pin.width > 0 && (pin.left < mapBox.left + 10 ||
          pin.right > mapBox.right - 10 || pin.top < mapBox.top + 10 || pin.bottom > mapBox.bottom - 10);
        if (ll && (clipped || !this._map.getBounds().contains(ll))) {
          this._map.panInside(ll, { padding: [32, 32], animate: false });
        }
        source.focus({ preventScroll: true });
      }
      return;
    }

    const panAmount = 100; // pixels
    const zoomAmount = 1;

    // Leaflet's own key handler on the document skips a move that is still
    // animating. With reduced motion the move below has already ended, so the
    // key stops here or the map moves twice (#348).
    if (reducedMotion() && /^(Arrow(Up|Down|Left|Right)|[+=_-])$/.test(e.key)) e.stopPropagation();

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
          this._boundsManager.fitCurrent(false);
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
    let overflow = false;
    if (list) {
      // The list is never shorter than its tallest row, so keyboard focus can
      // always reveal one whole row with its metadata (#297).
      let tallest = 0;
      list.querySelectorAll("li").forEach((li) => {
        tallest = Math.max(tallest, (li as HTMLElement).offsetHeight);
      });
      const floor = tallest > 0 ? `${Math.max(148.7, tallest + 8)}px` : "";
      if (floor && list.style.maxHeight !== floor) list.style.maxHeight = floor;
      // The cue shows only while meaningful content remains below.
      const remaining = list.scrollHeight - list.clientHeight - list.scrollTop;
      overflow = list.scrollHeight > list.clientHeight && remaining > 8;
    }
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
    this._hiddenButtonHadFocus = !!this.shadowRoot?.activeElement?.closest(".hidden-incidents");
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
    const message = localizedSourceHealth(health, this.hass.locale);
    if (this._sourceStatusMessage !== message) {
      this._sourceStatusMessage = message;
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
    this._fitNotices();
    if (changedProperties.has("_hiddenCount") && !this._hiddenCount !== !changedProperties.get("_hiddenCount")) {
      // The button is gone: the next Tab from the map goes to its markers.
      if (this._hiddenButtonHadFocus && !this._hiddenCount) this.shadowRoot?.getElementById("map")?.focus({ preventScroll: true });
      // The controls below the map have moved: draw their lines again.
      this._grouping?.refreshConnectors();
    }
    if (changedProperties.has("hass") && this.hass) {
      const previousHass = changedProperties.get("hass") as HomeAssistant | undefined;
      if (this._stateEventConnection !== this.hass.connection) {
        this._configureStateTracker(this.hass);
      }
      this._ensureNativeSourceSubscription();
      const stateChanged = this._stateTracker?.consume() ?? !previousHass;
      const localeChanged = previousHass && (
        previousHass.formatEntityName !== this.hass.formatEntityName ||
        previousHass.locale?.language !== this.hass.locale?.language ||
        previousHass.locale?.number_format !== this.hass.locale?.number_format ||
        previousHass.locale?.date_format !== this.hass.locale?.date_format ||
        previousHass.locale?.time_format !== this.hass.locale?.time_format ||
        previousHass.locale?.time_zone !== this.hass.locale?.time_zone ||
        previousHass.config?.time_zone !== this.hass.config?.time_zone
      );
      const themeChanged = this._isDarkMode() !== this._currentDarkMode;

      if (themeChanged) {
        this._checkThemeChange();
      }
      if (themeChanged || (this._config?.tile_provider === "homeassistant" && previousHass?.connection !== this.hass.connection)) {
        if (previousHass?.connection !== this.hass.connection) this._stopHaBasemap();
        this._updateTileLayer();
      }
      if (localeChanged) {
        this._updateTileLayer(); // The basemap message follows the language; the layer stays.
        this._zoneManager?.updateLocale?.(this.hass.locale);
        localizeLeafletZoom(this.shadowRoot, this.hass.locale);
        this._boundsManager?.updateLocale(this.hass.locale);
        // The data refresh below resolves counts and locale together, after the zoom settles.
      }
      if (localeChanged && this._loadingState === "error") {
        if (this._lastErrorWasCast && this._lastErrorType !== undefined) {
          this._errorMessage = getCastErrorMessage(this._lastErrorType, this.hass.locale);
        } else if (!this._lastErrorWasCast && this._errorMessage === this._lastErrorMessage && this._lastErrorMessage !== undefined) {
          this._errorMessage = this._lastErrorMessage = cardText(CARD_STRINGS.errors.unknown, this.hass.locale);
        }
      }
      if (stateChanged || localeChanged) {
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
    this._unobserveVisibility();
    if (this._disconnectTimer !== undefined) window.clearTimeout(this._disconnectTimer);
    // HA rebuilds dashboard columns on state changes. A card moved between
    // columns disconnects and reconnects in the same turn: keep its Leaflet
    // layers and open popup instead of tearing down an unchanged incident.
    this._disconnectTimer = window.setTimeout(() => {
      this._disconnectTimer = undefined;
      if (!this.isConnected) {
        this._stateEventSubscription.stop();
        this._stateEventConnection = undefined;
        this._stateTracker = undefined;
        this._cleanup();
      }
    }, 0);
  }

  /**
   * Called when the element is re-added to the DOM.
   * Re-initializes the map if needed.
   */
  public connectedCallback(): void {
    super.connectedCallback();
    if (this._disconnectTimer !== undefined) {
      window.clearTimeout(this._disconnectTimer);
      this._disconnectTimer = undefined;
      // A buffered state event can arrive while HA moves the card. Its current
      // hass snapshot is the source of truth after the card reconnects (#203).
      if (this._map && this.hass && this._config) {
        if (this._stateEventConnection !== this.hass.connection) this._configureStateTracker(this.hass);
        this._ensureNativeSourceSubscription();
        // Do not consume pending events here: HA can publish the new hass
        // snapshot after reconnect, and updated() must still see that event.
        this._updateMapData();
      }
    }

    // Add theme change listener
    this._addThemeListener();

    // Pause map refreshes while the card is not on screen (#93)
    this._observeVisibility();

    // Build the map if there is none. This replaces a call that still runs, or
    // one that stopped because the card was away (#337). The first call comes
    // from firstUpdated, and an error stays until the user selects Retry.
    if (this.hasUpdated && !this._map && this._loadingState !== "error") {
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
   *
   * HA can move or remove the card during each await. A call that is no longer
   * the newest, or whose card is off the page, stops without a change to the
   * state: connectedCallback starts a new call when the card returns (#337).
   */
  private async _initializeMap(): Promise<void> {
    const run = ++this._initRun;
    const stopped = () => !this.isConnected || run !== this._initRun;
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
      if (stopped()) return;

      // Inject Leaflet CSS into our shadow root
      // (CSS in document.head doesn't penetrate Shadow DOM)
      if (this.shadowRoot) {
        await injectLeafletCSS(this.shadowRoot);
        if (stopped()) return;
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
      // A map built on a detached card would never be destroyed, and two calls
      // cannot share one container (#337).
      if (stopped()) return;
      if (!mapContainer) {
        throw new Error("Map container not found in shadow DOM");
      }

      // Initialize the Leaflet map
      const center = this._getInitialCenter();
      const zoom = this._config?.default_zoom ?? DEFAULT_ZOOM;

      this._map = leaflet().map(mapContainer, {
        center: center,
        zoom: zoom,
        zoomControl: true,
        attributionControl: true,
      });
      followReducedMotion(this._map);

      // Add the tile layer using the configured provider
      this._updateTileLayer();

      // Seed and subscribe to native geolocation source changes.
      this._ensureNativeSourceSubscription();

      // Initialize entity marker manager
      this._markerManager = new EntityMarkerManager(this._map);
      this._markerManager.onKeyboardOpen = (opener, open) => this._openFrom(undefined, opener, open);

      // Initialize zone renderer (zones render below markers)
      this._zoneManager = new ZoneManager(this._map, this._config!, this.hass?.locale);

      // Initialize bounds manager for auto-fit functionality
      this._boundsManager = new BoundsManager(this._map, this._config!, this.hass?.locale);
      this._boundsManager.addFitControl();
      this._boundsManager.onFitEnd = () => this._placeOpenPopup();
      this._boundsManager.onChromePlacement = (external) => { this._externalMapChrome = external; };

      // Initialize history trail manager (renders below markers)
      this._historyManager = new HistoryTrailManager(this._map, this._config!);

      // Initialize incident polygon manager for ABC Emergency
      this._incidentManager = new IncidentPolygonManager(this._map, this._config!);
      this._incidentManager.onAreaPlacement = () => { if (this._markerLimit()) this._refreshHidden(); };
      this._incidentManager.onAreaActivate = (id, opener, toggle) => {
        if (this._grouping) {
          if (toggle) this._grouping.close();
          else this._grouping.openItem(id, opener);
        } else if (toggle) {
          this._map?.closePopup();
          opener()?.focus({preventScroll: true});
        } else {
          this._openFrom(undefined, opener, () => this._incidentManager?.openPolygonPopup(id) ?? false);
        }
      };
      this._incidentManager.onKeyboardOpen = (opener, open) => this._openFrom(undefined, opener, open);
      this._incidentChanges = new IncidentChangeStatus(this._map, mapContainer, (id) => this._changeTargets(id));

      this._bindPopupLifecycle();
      localizeLeafletZoom(this.shadowRoot, this.hass?.locale);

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
      if (stopped()) return;
      console.error("ABC Emergency Map: Failed to initialize map:", error);
      this._loadingState = "error";

      // Provide specific error messages for Cast environments
      if (inCast) {
        const errorType = classifyCastError(error);
        this._lastErrorWasCast = true;
        this._lastErrorType = errorType;
        this._errorMessage = this._lastErrorMessage = getCastErrorMessage(errorType, this.hass?.locale);
        console.error(
          `ABC Emergency Map: Cast error type: ${errorType}`,
          error
        );
      } else {
        this._lastErrorWasCast = false;
        this._errorMessage = this._lastErrorMessage = cardText(CARD_STRINGS.errors.unknown, this.hass?.locale);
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

    if (this._config.tile_provider === "homeassistant") {
      this._startHaBasemap(this._map);
      return;
    }
    this._stopHaBasemap();

    const darkMode = this._isDarkMode();
    const tileConfig = resolveTileProvider(this._config, darkMode);
    if (tileConfig.url !== this._currentTileConfig?.url) {
      this._failedTileUrl = undefined;
      this._tileErrors = 0;
    }

    if (!tileConfig.url || this._failedTileUrl === tileConfig.url) {
      this._tileLayer?.remove();
      this._tileLayer = undefined;
      this._currentTileConfig = tileConfig;
      if (tileConfig.issue === "unconfigured" && !this._failedTileUrl) {
        this._basemapMessage = undefined;
        this._basemapNeutral = true;
        return;
      }
      this._basemapNeutral = false;
      this._basemapMessage = this._basemapProblem(tileConfig.issue);
      return;
    }

    // Skip update if tile config hasn't changed
    if (
      this._currentTileConfig &&
      this._currentTileConfig.url === tileConfig.url &&
      this._currentTileConfig.attribution === tileConfig.attribution &&
      this._currentTileConfig.referrerPolicy === tileConfig.referrerPolicy
    ) {
      return;
    }

    // Remove existing tile layer
    if (this._tileLayer) {
      this._tileLayer.remove();
    }

    // Create new tile layer with resolved configuration
    const layer = leaflet().tileLayer(tileConfig.url, {
      attribution: tileConfig.attribution,
      maxZoom: tileConfig.maxZoom,
      ...(tileConfig.referrerPolicy !== undefined
        ? { referrerPolicy: tileConfig.referrerPolicy }
        : {}),
      // Omit undefined so Leaflet can apply its default subdomain list.
      ...(tileConfig.subdomains !== undefined
        ? { subdomains: tileConfig.subdomains }
        : {}),
    });
    layer.on("tileload", () => { this._tileErrors = 0; });
    layer.on("tileerror", () => {
      // One missing regional tile or transient connection error must not
      // remove a usable provider. Repeated failures stop further requests.
      if (this._tileLayer !== layer || ++this._tileErrors < 2) return;
      this._failedTileUrl = tileConfig.url;
      layer.remove();
      this._tileLayer = undefined;
      this._basemapNeutral = false;
      this._basemapMessage = this._basemapProblem();
    });
    this._tileLayer = layer.addTo(this._map);
    this._basemapMessage = undefined;
    this._basemapNeutral = false;

    // Store current config for change detection
    this._currentTileConfig = tileConfig;
  }

  /**
   * Text for a basemap that is not shown. It never contains a URL or a key. It says
   * nothing about incidents: settings, zoom or a failed source can hide them (#351).
   */
  private _basemapProblem(issue?: TileProviderConfig["issue"]): string {
    const preset = TILE_PROVIDERS[this._config?.tile_provider as keyof typeof TILE_PROVIDERS] as TileProviderPreset | undefined;
    const provider = preset?.name ?? "";
    let cause: string;
    if (issue === "missing-key") cause = cardFormat(CARD_STRINGS.basemap.missingKey, this.hass?.locale, { provider });
    else if (issue === "missing-url") cause = cardText(CARD_STRINGS.basemap.invalidUrl, this.hass?.locale);
    else if (issue === "unknown") cause = cardText(CARD_STRINGS.basemap.unknownProvider, this.hass?.locale);
    else if (preset?.apiKeyOption) cause = cardFormat(CARD_STRINGS.basemap.keyedTilesFailed, this.hass?.locale, { provider });
    else cause = cardText(CARD_STRINGS.basemap.noResponse, this.hass?.locale);
    return `${cardText(CARD_STRINGS.basemap.scope, this.hass?.locale)} ${cause}`;
  }

  private _startHaBasemap(map: LeafletMap): void {
    if (this._haBasemapCleanup) return;
    this._currentTileConfig = undefined;
    this._failedTileUrl = undefined;
    this._tileLayer?.remove();
    this._tileLayer = undefined;
    this._basemapNeutral = false;
    this._basemapMessage = undefined;
    const url = haRasterTemplate(this.hass, window.location);
    if (!url) {
      this._haBasemap = "unavailable";
      return;
    }

    let active = true;
    let raster: ReturnType<typeof mountHaRaster> | undefined;
    let autoRetried = false;
    let forceRedraw = false;
    const session = new HaTileSession(this.hass.connection, (changed) => {
      if (!active) return;
      const redraw = changed || forceRedraw;
      forceRedraw = false;
      if (raster) {
        if (redraw) raster.redraw();
        return;
      }
      raster = mountHaRaster(map, url, session, (state) => {
        if (!active) return;
        this._haBasemap = state;
        if (state === "ready") autoRetried = false;
      }, () => {
        if (!active || autoRetried) return;
        autoRetried = true;
        forceRedraw = true;
        void session.refresh().catch(() => undefined);
      });
      this._tileLayer = raster.layer;
    });
    const refresh = () => {
      if (!active) return;
      forceRedraw = true;
      void session.refresh().catch(() => {
        if (active && !raster) this._haBasemap = "unavailable";
      });
    };
    this._haBasemapCleanup = () => {
      active = false;
      session.dispose();
      raster?.dispose();
      if (raster && this._tileLayer === raster.layer) this._tileLayer = undefined;
    };
    this._haBasemapRetry = refresh;
    this._haBasemap = "loading";
    refresh();
  }

  private _stopHaBasemap(): void {
    this._haBasemapCleanup?.();
    this._haBasemapCleanup = undefined;
    this._haBasemapRetry = undefined;
    this._haBasemap = undefined;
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

    // A new card width ends the height that an open legend holds (#340). A scrollbar
    // in the card narrows the map, but not the card.
    const wrapper = this._resizeContainer.parentElement;
    if (this._heldWidth !== this.offsetWidth) wrapper?.style.removeProperty("--map-held-flex");

    // invalidateSize tells Leaflet to recalculate its size
    const widthChanged = this._lastInvalidatedSize !== undefined &&
      !this._lastInvalidatedSize.startsWith(`${width}x`);
    this._map.invalidateSize({ animate: false });
    this._lastInvalidatedSize = key;
    // Fit all suppression first: the clearance maths read the suppressed state (#135).
    this._syncFitSuppression();
    if (widthChanged) this._boundsManager?.refitAfterWidthChange();
    if (!widthChanged || !this._boundsManager?.hasManualCamera) this._placeOpenPopup();
    this._scheduleFocusReveal();
    this._fitNotices();
    // A size change can flip list overflow without a card update (#122).
    this._measureListOverflow();
  }

  /**
   * Restores an open popup after a resize or an automatic re-fit. The chosen
   * camera moves only as far as needed to keep the popup safe (#129).
   */
  private _placeOpenPopup(): void {
    this._map?.eachLayer?.((layer) => {
      const popup = layer.getPopup?.();
      if (popup?.isOpen()) {
        clearControlColumn(this._map!, popup, { minimal: true });
        refreshPopupCue(popup.getElement?.());
      }
    });
  }

  /**
   * Cleans up map resources.
   * Called on disconnectedCallback to prevent memory leaks.
   */
  private _cleanup(): void {
    restorePopup(this._map?.getContainer?.());
    this._stopHaBasemap();
    window.clearTimeout(this._hiddenTimer);
    this._hiddenTimer = undefined;
    this._resetShowHidden();
    this._mapIncidents = [];
    window.clearTimeout(this._zoomGestureTimer);
    this._zoomGesture = false;
    this._lastZoomMessage = "";
    this._lastNotice = "markers";
    this._hiddenNow = 0;
    this._hiddenSettled = false;

    this._hiddenCount = 0;
    this._incidentChanges?.destroy();
    this._incidentChanges = undefined;
    this._grouping?.destroy();
    this._grouping = undefined;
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
      const map = this._map as LeafletMap & { _animatingZoom?: boolean };
      // Leaflet 1.9.4 does not cancel its queued zoom transition fallback on
      // remove(). Make it return before it accesses the deleted map pane.
      if (map._animatingZoom) map._animatingZoom = false;
      map.remove();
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

    this._markerManager.setZoomVisibility(this._markersShown());
    if (this._growSmallAreas()) {
      this._updateMapData();
      return;
    }
    // One Tab stop for each incident: the extra marker replaces the opener of its area.
    const replaced = this._incidentManager?.replaceOpeners?.(this._markersShown() ? this._extraMarkers : new Set());
    if (replaced) this._markerManager.elementFor(replaced)?.focus({ preventScroll: true });
    this._refreshHidden();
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
  private _changeTargets(id: string): ChangeTarget[] {
    const targets: ChangeTarget[] = [];
    const opener = this._incidentManager?.openerElement(id);
    const geometry = this._incidentManager?.geometryFor(id);
    if (opener && geometry) targets.push({ anchor: opener, opener, geometry });
    const pin = this._grouping?.changeTarget(id) ?? this._markerManager?.changeTarget(id);
    if (pin) targets.push(pin);
    return targets;
  }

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

    this._syncGrouping();
    this._grouping?.captureFocus();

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
    // The ID set has no coordinate filter, so polygon-only incidents count;
    // unavailable incidents are withheld until the source recovers (#94).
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

    this._mapIncidents = allEntities.filter((e) => e.domain === "geo_location").map((e) => {
      const geometry = this._incidentManager?.geometryFor(e.entityId);
      return { id: e.entityId, position: [e.latitude, e.longitude], areaSize: geometry ? areaSizeAtZoom0(geometry) : 0 };
    });
    this._entityData = new Map(allEntities.map((e) => [e.entityId, e]));
    this._growSmallAreas();
    const extra = new Set<string>();
    const extraMarker = (id: string): boolean => {
      if (this._smallAreas.has(id)) extra.add(id);
      return extra.has(id);
    };

    // Filter out entities that have polygon/multipolygon data (if configured)
    // Point-only geometry should always render as markers since they have no polygon bounds
    const entitiesForMarkers = hideMarkersForPolygons && polygonsRendered
      ? allEntities.filter(e => {
          // Hide only when the polygon is really drawn; otherwise keep the marker (#115)
          const geojson = this._incidentManager?.geometryFor(e.entityId);
          if (!geojson) return true;

          if (polygonThreshold !== undefined) {
            const extent = polygonExtentCache.getExtent(e.entityId, geojson as GeoJSON.GeoJSON);
            // Large polygons (>= threshold) get markers, small ones don't
            if (extent >= polygonThreshold) {
              console.log("ABC Emergency Map: Large polygon, showing marker:", e.entityId, "extent:", Math.round(extent), "m");
              return true; // Show marker for large polygon
            }
            console.log("ABC Emergency Map: Small polygon, hiding marker:", e.entityId, "extent:", Math.round(extent), "m, threshold:", polygonThreshold, "m");
            return extraMarker(e.entityId); // Hide marker for small polygon
          }

          console.log("ABC Emergency Map: Skipping marker for polygon entity:", e.entityId, "type:", geojson.type);
          return extraMarker(e.entityId); // Keep a substitute for a small polygon (#357).
        })
      : allEntities; // Show all entities as markers when hide_markers_for_polygons is false

    // Clean up stale cache entries for entities that no longer exist
    if (polygonThreshold !== undefined) {
      const activeEntityIds = new Set(allEntities.map(e => e.entityId));
      polygonExtentCache.cleanup(activeEntityIds);
    }

    this._extraMarkers = extra;
    if (this._markerManager) {
      // Grouped mode draws its own targets for every entity, areas included (#134).
      this._grouping?.setMarkersVisible(this._markersShown());
      this._grouping?.update(allEntities, { config: this._config, locale: this.hass.locale, timeZone: this.hass.config?.time_zone,
        markers: new Set(entitiesForMarkers.map((e) => e.entityId)) });
      this._markerManager.updateMarkers(this._grouping ? [] : entitiesForMarkers, this._config, this.hass.locale, this.hass.config?.time_zone);
      // Defer the generic count: the initial fit can still hide these markers.
      const count = this._markerManager.markerCount;
      this._previousMarkerCount = count;
      if (this._markerLimit() === undefined) {
        const message = count ? this._markerText(count) : "";
        if (message !== this._lastZoomMessage) {
          this._lastZoomMessage = message;
          this._lastNotice = "markers";
          if (message) this._announceChange(message);
        }
      }
      this._updateMarkerZoomVisibility();
      // The incident set, not the number of visible markers, drives New and Updated.
      this._incidentChanges?.update(badgeIds.flatMap((id) => {
        const entity = this.hass.states[id];
        return entity ? [entity] : [];
      }), this._config, this.hass.locale);
    }

    if (this._historyManager) {
      this._historyManager.updateConfig(this._config);
      const entityIds = entitiesForMarkers.map((e) => e.entityId).filter((id) => !extra.has(id));
      // Fire and forget - trails will update asynchronously
      this._historyManager.updateTrails(this.hass, entityIds);
    }

    // Update bounds manager config and fit to all positions
    if (this._boundsManager) {
      // The renderer has no name of its own. Preserve any interactive paths
      // as separate accessible descendants, not as an unnamed graphic.
      const overlay = this._map?.getContainer?.()?.querySelector?.(".leaflet-overlay-pane > svg");
      if (overlay) {
        overlay.setAttribute("role", "presentation");
      }
      this._boundsManager.updateConfig(this._ignoreMinZoom ? { ...this._config, marker_min_zoom: undefined } : this._config);

      // Collect all positions from markers and zones
      const positions: [number, number][] = [];

      // Grouped mode has no markers: fit the same points that markers would have.
      const grouped = (include: (entityId: string) => boolean): [number, number][] =>
        entitiesForMarkers.filter((e) => include(e.entityId)).map((e) => [e.latitude, e.longitude]);

      if (this._markerManager) {
        // The area of these incidents is already in the fit (#357).
        const own = (entityId: string) => !extra.has(entityId);
        positions.push(...(this._grouping ? grouped(own) : this._markerManager.getMarkerPositions(own)));
      }

      // What a camera move must not hide, also when the local fit leaves it out.
      const shown = { pins: [...positions], areas: this._incidentManager?.getAreaBounds() ?? [] };

      if (this._zoneManager) {
        positions.push(...this._zoneManager.getZonePositions());
      }

      // Get polygon bounds separately - these are actual bounds, not centroids
      const polygonBounds = this._incidentManager?.getPolygonBounds();

      // Note: History trail positions are not included in bounds calculation
      // to avoid sudden map jumps when history loads

      const include = (entityId: string) => !entityId.startsWith("geo_location.") || participatesInLocalFit(
        this.hass!.states[entityId]?.attributes ?? {}, this._config!
      );
      const includePin = (entityId: string) => include(entityId) && !extra.has(entityId);
      const localPositions = this._grouping ? grouped(includePin) : this._markerManager?.getMarkerPositions(includePin) ?? [];
      localPositions.push(...(this._zoneManager?.getZonePositions() ?? []));
      const localBounds = this._incidentManager?.getPolygonBounds(include);
      this._boundsManager.updateFitInputs(localPositions, localBounds, positions, polygonBounds, shown);
    }

    // A redraw can replace the icon of the focused marker (#129).
    this._scheduleFocusReveal();
  }


  /**
   * Masonry estimate in HA units of about 50px: a 300px map, plus the title, the
   * closed legend and the incident list when configured (#129).
   */
  public getCardSize(): number {
    if (!this._config) return 6;
    return 6 + (this._config.title ? 1 : 0) + (this._markerLimit() ? 1 : 0) + (isLegendEnabled(this._config) ? 1 : 0) + (isIncidentListEnabled(this._config) ? 4 : 0);
  }

  /**
   * Sections view defaults (#129). Rows are 56px with 8px gaps: 5 rows hold the
   * title, source status and a 200px map at narrow
   * width; 8 rows also hold the incident list. The closed legend needs one more row (#340).
   */
  public getGridOptions(): { columns: number; rows: "auto"; min_columns: number; min_rows: number } {
    const list = this._config && isIncidentListEnabled(this._config);
    const legend = this._config && isLegendEnabled(this._config) ? 1 : 0;
    return { columns: 12, rows: "auto", min_columns: 9, min_rows: (list ? 8 : 5) + legend + (this._markerLimit() ? 1 : 0) };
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
  getEntitySuggestion: (hass: HomeAssistant, entityId: string) =>
    getEntitySuggestion(hass as unknown as EntitySuggestionHass, entityId),
});
