/**
 * Incident Polygon Manager
 *
 * Renders ABC Emergency incident polygons from GeoJSON data
 * with Australian Warning System colors.
 */

import { AreaLevels, areaMeetsViewport } from "./area-levels";
import { leaflet } from "./card-leaflet";
import type { HomeAssistant } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import type {
  Map as LeafletMap,
  GeoJSON as LeafletGeoJSON,
  Layer,
  Marker,
  PathOptions,
  LatLng,
  LatLngBounds,
} from "leaflet";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";
import { isRenderablePolygon } from "./geometry-utils";
import {
  clearControlColumn,
  refreshPopupSize,
  isNarrowMap,
  popupAutoPanOptions,
  panOnMarkerFocus,
  type ClearanceMap,
} from "./control-clearance";
import { reducedMotion } from "./reduced-motion";
import { alertLevelLabel, createIncidentPopup, extractIncidentDetails, refreshPopupCue } from "./incident-popup";
import { FOCUS_LABEL_ATTR } from "./focus-reveal";
import { french } from "./ha-locale";
import { createElement as createSafeElement } from "./safe-content";
import { localizeLeafletPopupClose } from "./ha-locale";
import { keepPolygonContext, type PolygonBounds } from "./polygon-context";
import {
  getSeverityColor,
  DEFAULT_ANIMATIONS_ENABLED,
  DEFAULT_ANIMATION_DURATION,
  DEFAULT_GEOMETRY_TRANSITIONS,
  DEFAULT_TRANSITION_DURATION,
} from "./types";


/** Default polygon fill opacity */
const DEFAULT_FILL_OPACITY = 0.35;

/** Default polygon stroke opacity */
const DEFAULT_STROKE_OPACITY = 0.8;

/** Default polygon stroke weight */
const DEFAULT_STROKE_WEIGHT = 2;

/**
 * Leaflet auto-pan padding for incident popups, [x, y] in pixels. The top-left
 * value keeps the popup clear of the zoom and fit control column (#97/#98).
 */
/** Popup width cap in px: fits the map less the control column so text wraps. */
const POPUP_MAX_WIDTH = 260;

/** Feature sub-layer as Leaflet exposes it: the popup is bound to it. */
type SubLayerHost = {
  eachLayer?: (fn: (sub: {
    isPopupOpen?: () => boolean;
    getPopup?: () => { getLatLng?: () => LatLng } | undefined;
    openPopup?: (latlng?: LatLng) => unknown;
  }) => void) => unknown;
};

/**
 * GeoJSON geometry types we support
 */
type SupportedGeometryType = "Polygon" | "MultiPolygon" | "Point";

/**
 * GeoJSON geometry object
 */
interface GeoJSONGeometry {
  type: SupportedGeometryType;
  coordinates: number[] | number[][] | number[][][] | number[][][][];
}

/**
 * GeoJSON Feature object
 */
interface GeoJSONFeature {
  type: "Feature";
  geometry: GeoJSONGeometry;
  properties: Record<string, unknown>;
}

/**
 * Extracts incident data from a Home Assistant entity.
 */
function extractIncidentData(
  entityId: string,
  entity: HassEntity
): EmergencyIncident | null {
  const attrs = entity.attributes;

  // Get coordinates - required for map placement
  const lat = attrs.latitude;
  const lon = attrs.longitude;

  if (
    typeof lat !== "number" ||
    typeof lon !== "number" ||
    isNaN(lat) ||
    isNaN(lon)
  ) {
    return null;
  }

  // A missing or unrecognised alert level is unknown severity. It must never be
  // presented as minor/Information (#179).
  const rawLevel = typeof attrs.alert_level === "string" ? attrs.alert_level.toLowerCase() : "";
  const validLevels = ["extreme", "severe", "moderate", "minor"];
  const normalizedLevel: EmergencyIncident["alert_level"] = validLevels.includes(rawLevel)
    ? (rawLevel as EmergencyIncident["alert_level"])
    : "unknown";

  return {
    id: entityId,
    details: extractIncidentDetails(entity),
    headline: (attrs.friendly_name as string) || entityId,
    latitude: lat,
    longitude: lon,
    alert_level: normalizedLevel,
    alert_text: (attrs.alert_text as string) || "",
    event_type: (attrs.event_type as string) || "unknown",
    has_polygon: !!attrs.geojson || !!attrs.geometry,
    geometry_type: attrs.geometry_type as string | undefined,
    last_updated: entity.last_updated || entity.last_changed,
    external_link: (attrs.external_link as string) ||
      (attrs.link as string) ||
      (attrs.url as string) ||
      undefined,
  };
}

/**
 * Extracts GeoJSON geometry from entity attributes.
 * Handles both 'geojson' and 'geometry' attribute formats.
 */
function extractGeoJSON(entity: HassEntity): GeoJSONGeometry | null {
  const attrs = entity.attributes;

  // Try 'geojson' attribute first (preferred format)
  if (attrs.geojson) {
    const geojson = attrs.geojson as unknown;
    if (isValidGeometry(geojson)) {
      return geojson;
    }
  }

  // Try 'geometry' attribute as fallback
  if (attrs.geometry) {
    const geometry = attrs.geometry as unknown;
    if (isValidGeometry(geometry)) {
      return geometry;
    }
  }

  return null;
}

/**
 * Type guard to check if an object is a valid GeoJSON geometry.
 */
function isValidGeometry(obj: unknown): obj is GeoJSONGeometry {
  if (!obj || typeof obj !== "object") return false;

  const geo = obj as Record<string, unknown>;

  if (typeof geo.type !== "string") return false;
  if (!Array.isArray(geo.coordinates)) return false;

  const validTypes = ["Polygon", "MultiPolygon", "Point"];
  // Empty coordinates cannot be drawn and would abort the Leaflet update (#115).
  if (geo.coordinates.length === 0) return false;
  return validTypes.includes(geo.type);
}

/**
 * Gets the style for a polygon based on its alert level.
 * @param alertLevel - The alert level (extreme, severe, moderate, minor)
 * @param config - Optional card configuration for custom colors
 */
function getPolygonStyle(alertLevel: string, config?: ABCEmergencyMapCardConfig): PathOptions {
  const color = getSeverityColor(alertLevel, config);

  return {
    color: color,
    weight: DEFAULT_STROKE_WEIGHT,
    opacity: DEFAULT_STROKE_OPACITY,
    fillColor: color,
    fillOpacity: DEFAULT_FILL_OPACITY,
  };
}

/**
 * Creates a GeoJSON Feature from incident data and geometry.
 */
function createFeature(
  incident: EmergencyIncident,
  geometry: GeoJSONGeometry
): GeoJSONFeature {
  return {
    type: "Feature",
    geometry: geometry,
    properties: {
      id: incident.id,
      headline: incident.headline,
      alert_level: incident.alert_level,
      event_type: incident.event_type,
      alert_text: incident.alert_text,
    },
  };
}

/**
 * Checks if an entity has GeoJSON/polygon data that can be rendered as a polygon.
 * Point-only geometry returns false since those are rendered as markers instead.
 */
export function hasPolygonData(entity: HassEntity): boolean {
  const attrs = entity.attributes;
  const geojson = attrs.geojson || attrs.geometry;
  if (!geojson) return false;

  // Check geometry type - only true polygon types should be rendered by polygon manager
  // Point geometry is handled by the marker system instead
  const geometryType = (geojson as { type?: string }).type ||
    (attrs.geometry_type as string);

  return geometryType === "Polygon" ||
    geometryType === "MultiPolygon" ||
    geometryType === "GeometryCollection";
}

/**
 * Severity order for layering: lower index = rendered first (bottom)
 * Most severe (extreme) is last = rendered on top
 */
const SEVERITY_ORDER: Record<string, number> = {
  // Unknown severity is not a known level, so it sits below minor (-1), not in
  // minor's slot (0). It must never be layered as minor by default (#179).
  unknown: -1,
  minor: 0,
  moderate: 1,
  severe: 2,
  extreme: 3,
};

/**
 * Gets the sort order for a severity level. An unrecognised string falls back
 * to the unknown slot, never to minor's slot (#179).
 */
function getSeverityOrder(alertLevel: string): number {
  return SEVERITY_ORDER[alertLevel] ?? SEVERITY_ORDER.unknown;
}

/**
 * Manages incident polygon rendering on a Leaflet map.
 */
export class IncidentPolygonManager {
  private _map: LeafletMap;
  private _areaLevels: AreaLevels;
  private _config: ABCEmergencyMapCardConfig;
  private _hass?: HomeAssistant;
  private _layers: Map<string, LeafletGeoJSON> = new Map();
  /** True while a refresh re-opens an already open popup (#116). */
  private _reopening = false;
  private _incidents: Map<string, EmergencyIncident> = new Map();
  /** Track last known hash of each incident for change detection */
  private _incidentHashes: Map<string, string> = new Map();
  /** Track known entity IDs to detect new incidents */
  private _knownEntityIds: Set<string> = new Set();
  /** Whether polygon footprints are rendered at all (show_warning_levels) */
  private _polygonsEnabled = true;
  /** Track previous geometry for smooth transitions */
  private _previousGeometries: Map<string, GeoJSONGeometry> = new Map();
  /** Track active geometry transitions (animation frame IDs) */
  private _activeTransitions: Map<string, number> = new Map();

  /** Real Leaflet keyboard openers, one per drawn warning polygon (#307). */
  private _openers: Map<string, { marker: Marker; hash: string }> = new Map();
  /** Feature sub-layer to incident id, so a popup source maps back to its opener. */
  private _sourceIds: WeakMap<object, string> = new WeakMap();
  /** Wraps a keyboard activation: gets the live opener and the call that opens its popup. */
  public onKeyboardOpen?: (opener: () => HTMLElement | undefined, open: () => void) => void;

  /**
   * Grouped mode (#134): when set, areas have no popup of their own. A pointer
   * gives the tapped point; a keyboard activation gives none.
   */
  public onPick?: (id: string, latlng?: LatLng) => void;
  /** Reports keyboard focus on a warning's opener (#134). */
  public onOpenerFocus?: (id: string | undefined) => void;

  public onAreaPlacement?: () => void;
  public get representedAreas(): ReadonlySet<string> { return this._areaLevels.represented; }

  public onAreaActivate?: (id: string, opener: () => HTMLElement | undefined, toggle: boolean) => void;

  constructor(map: LeafletMap, config: ABCEmergencyMapCardConfig) {
    this._map = map;
    this._areaLevels = new AreaLevels(map, (id, opener, toggle) => this.onAreaActivate?.(id, opener, toggle));
    this._areaLevels.onPlacement = () => this.onAreaPlacement?.();
    this._config = config;
  }

  /** The keyboard opener element of the incident whose popup source is given. */
  public openerFor(source: unknown): HTMLElement | undefined {
    if (!source || typeof source !== "object") return undefined;
    const id = this._sourceIds.get(source);
    return id ? this._openers.get(id)?.marker.getElement() : undefined;
  }

  /** The keyboard opener element of one incident. */
  public openerElement(id: string): HTMLElement | undefined {
    return this._openers.get(id)?.marker.getElement();
  }

  /** The drawn geometry of one incident, or undefined when no area is drawn. */
  public geometryFor(id: string): GeoJSONGeometry | undefined {
    return this._layers.has(id) ? this._previousGeometries.get(id) : undefined;
  }

  /** Incident ids with a drawn area. */
  public get drawnIds(): string[] {
    return [...this._layers.keys()];
  }

  /** Openers whose incident now has a marker leave the Tab order. Returns the incident whose opener had the focus. */
  public replaceOpeners(ids: ReadonlySet<string>): string | undefined {
    let focused: string | undefined;
    for (const [id, { marker }] of this._openers) {
      const element = marker.getElement();
      if (!element) continue;
      const replaced = ids.has(id);
      element.tabIndex = replaced ? -1 : 0;
      element.toggleAttribute("data-replaced", replaced);
      if (replaced) {
        element.setAttribute("aria-hidden", "true");
        if ((element.getRootNode() as ShadowRoot | Document).activeElement === element) focused = id;
      } else {
        element.removeAttribute("aria-hidden");
      }
    }
    return focused;
  }

  /** True when a drawn area, other than the given ones, is in the view. */
  public hasAreaIn(view: LatLngBounds, except: ReadonlySet<string>): boolean {
    for (const [id, layer] of this._layers) {
      if (except.has(id)) continue;
      const bounds = layer.getBounds();
      if (!bounds.isValid() || !view.intersects(bounds)) continue;
      const geometry = this.geometryFor(id);
      if (!geometry) continue;
      const parts = (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates) as number[][][][];
      const polygons = parts.map(part => part.map(ring => ring.map(([x, y]) => ({ x, y: -y }))));
      if (areaMeetsViewport(polygons, { left: view.getWest(), right: view.getEast(), top: -view.getNorth(), bottom: -view.getSouth() })) return true;
    }
    return false;
  }

  private _syncOpeners(): void {
    for (const [id, entry] of [...this._openers]) {
      if (!this._layers.has(id)) {
        entry.marker.remove();
        this._openers.delete(id);
      }
    }
    for (const [id, layer] of this._layers) {
      const incident = this._incidents.get(id);
      const bounds = layer.getBounds?.();
      if (!incident || !bounds?.isValid?.() || typeof bounds.getCenter !== "function" || typeof leaflet()?.marker !== "function") continue;
      const center = bounds.getCenter();
      const hash = `${this._hashIncident(incident)}|${center.lat},${center.lng}|${french(this._hass?.locale)}`;
      const existing = this._openers.get(id);
      if (existing?.hash === hash) continue;
      const previous = existing?.marker.getElement();
      const hadFocus = !!previous && (previous.getRootNode() as ShadowRoot | Document).activeElement === previous;
      existing?.marker.remove();
      const marker = this._createOpener(id, incident, center);
      this._openers.set(id, { marker, hash });
      if (hadFocus) marker.getElement()?.focus({ preventScroll: true });
    }
  }

  private _createOpener(id: string, incident: EmergencyIncident, center: LatLng): Marker {
    const isFrench = french(this._hass?.locale);
    const level = alertLevelLabel(incident.alert_level, isFrench);
    const color = getSeverityColor(incident.alert_level, this._config);
    const chip = createSafeElement("span", "incident-keyboard-opener-chip", incident.event_type || level);
    chip.style.background = color;
    const rgb = color.replace("#", "");
    const lum = (0.299 * parseInt(rgb.slice(0, 2), 16) + 0.587 * parseInt(rgb.slice(2, 4), 16) + 0.114 * parseInt(rgb.slice(4, 6), 16)) / 255;
    chip.style.color = lum > 0.5 ? "#000000" : "#ffffff";
    const holder = document.createElement("div");
    holder.appendChild(chip);
    const marker = leaflet().marker(center, {
      icon: leaflet().divIcon({ className: "incident-keyboard-opener", html: holder, iconSize: [44, 44], iconAnchor: [22, 22] }),
      zIndexOffset: -500,
      interactive: false,
      alt: "",
      autoPanOnFocus: false,
    }).addTo(this._map);
    panOnMarkerFocus(this._map as never, marker as never);
    const el = marker.getElement();
    if (el) {
      el.setAttribute("aria-label", isFrench
        ? `${incident.headline}, ${level}, afficher les détails de l’alerte`
        : `${incident.headline}, ${level}, show warning details`);
      // Grouped mode opens a panel under the map, not a dialog popup (#134).
      if (!this.onPick) {
        el.setAttribute("aria-haspopup", "dialog");
        el.setAttribute("aria-expanded", "false");
      }
      el.setAttribute(FOCUS_LABEL_ATTR, `${isFrench ? "Sélection au clavier\u00a0: " : "Keyboard selection: "}${incident.headline}`);
      el.addEventListener("focus", () => this.onOpenerFocus?.(id));
      el.addEventListener("blur", () => this.onOpenerFocus?.(undefined));
      const activate = () => {
        if (this.onPick) return this.onPick(id);
        const open = () => { this.openPolygonPopup(id); };
        if (this.onKeyboardOpen) this.onKeyboardOpen(() => this._openers.get(id)?.marker.getElement(), open);
        else open();
      };
      // Clickable only while focused (see styles): open as Enter does.
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        activate();
      });
      el.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.isComposing || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.stopPropagation();
        activate();
      });
    }
    return marker;
  }

  private _setOpenerExpanded(id: string, expanded: boolean): void {
    this._openers.get(id)?.marker.getElement()?.setAttribute("aria-expanded", String(expanded));
  }

  /**
   * Creates a hash of incident data for change detection.
   */
  private _hashIncident(incident: EmergencyIncident): string {
    return `${incident.alert_level}|${incident.headline}|${incident.alert_text}|${incident.last_updated}|${this._hass?.locale?.language ?? ""}|${this._hass?.locale?.number_format ?? ""}|${this._hass?.locale?.date_format ?? ""}|${this._hass?.locale?.time_format ?? ""}|${this._hass?.locale?.time_zone ?? ""}|${this._hass?.config?.time_zone ?? ""}`;
  }

  /**
   * Checks if animations are enabled.
   */
  private _animationsEnabled(): boolean {
    return this._config.animations_enabled ?? DEFAULT_ANIMATIONS_ENABLED;
  }

  /**
   * Gets the animation duration in seconds.
   */
  private _getAnimationDuration(): string {
    const ms = this._config.animation_duration ?? DEFAULT_ANIMATION_DURATION;
    return `${ms / 1000}s`;
  }

  /**
   * Checks if geometry transitions are enabled.
   */
  private _geometryTransitionsEnabled(): boolean {
    return this._config.geometry_transitions ?? DEFAULT_GEOMETRY_TRANSITIONS;
  }

  /**
   * Gets the transition duration in milliseconds.
   */
  private _getTransitionDurationMs(): number {
    return this._config.transition_duration ?? DEFAULT_TRANSITION_DURATION;
  }

  /**
   * Creates a hash of geometry coordinates for change detection.
   */
  private _hashGeometry(geometry: GeoJSONGeometry): string {
    return JSON.stringify(geometry.coordinates);
  }

  /**
   * Checks if geometry has changed.
   */
  private _hasGeometryChanged(entityId: string, newGeometry: GeoJSONGeometry): boolean {
    const oldGeometry = this._previousGeometries.get(entityId);
    if (!oldGeometry) return false;
    return this._hashGeometry(oldGeometry) !== this._hashGeometry(newGeometry);
  }

  /**
   * Interpolates between two coordinate arrays.
   * Handles different array lengths by resampling.
   */
  private _interpolateCoordinates(
    from: number[][],
    to: number[][],
    t: number
  ): number[][] {
    // Normalize to same length by resampling the shorter array
    const maxLen = Math.max(from.length, to.length);
    const normalizedFrom = this._resampleCoordinates(from, maxLen);
    const normalizedTo = this._resampleCoordinates(to, maxLen);

    // Linear interpolation between corresponding points
    return normalizedFrom.map((fromPoint, i) => {
      const toPoint = normalizedTo[i];
      return [
        fromPoint[0] + (toPoint[0] - fromPoint[0]) * t,
        fromPoint[1] + (toPoint[1] - fromPoint[1]) * t,
      ];
    });
  }

  /**
   * Resamples a coordinate array to a target length.
   * Uses linear interpolation along the path.
   */
  private _resampleCoordinates(coords: number[][], targetLength: number): number[][] {
    if (coords.length === 0) return [];
    if (coords.length === targetLength) return coords;
    if (coords.length === 1) {
      // Repeat single point
      return Array(targetLength).fill(coords[0]);
    }

    const result: number[][] = [];
    const totalLength = coords.length - 1;

    for (let i = 0; i < targetLength; i++) {
      const t = (i / (targetLength - 1)) * totalLength;
      const index = Math.floor(t);
      const frac = t - index;

      if (index >= totalLength) {
        result.push(coords[totalLength]);
      } else {
        const p1 = coords[index];
        const p2 = coords[index + 1];
        result.push([
          p1[0] + (p2[0] - p1[0]) * frac,
          p1[1] + (p2[1] - p1[1]) * frac,
        ]);
      }
    }

    return result;
  }

  /**
   * Interpolates between two geometry objects.
   * Supports Polygon and MultiPolygon types.
   */
  private _interpolateGeometry(
    from: GeoJSONGeometry,
    to: GeoJSONGeometry,
    t: number
  ): GeoJSONGeometry {
    // Only interpolate if types match
    if (from.type !== to.type) {
      return t < 0.5 ? from : to;
    }

    if (from.type === "Polygon" && to.type === "Polygon") {
      const fromRings = from.coordinates as number[][][];
      const toRings = to.coordinates as number[][][];
      const maxRings = Math.max(fromRings.length, toRings.length);

      const interpolatedRings: number[][][] = [];
      for (let i = 0; i < maxRings; i++) {
        const fromRing = fromRings[i] || fromRings[0] || [];
        const toRing = toRings[i] || toRings[0] || [];
        interpolatedRings.push(this._interpolateCoordinates(fromRing, toRing, t));
      }

      return {
        type: "Polygon",
        coordinates: interpolatedRings,
      };
    }

    if (from.type === "MultiPolygon" && to.type === "MultiPolygon") {
      const fromPolygons = from.coordinates as number[][][][];
      const toPolygons = to.coordinates as number[][][][];
      const maxPolygons = Math.max(fromPolygons.length, toPolygons.length);

      const interpolatedPolygons: number[][][][] = [];
      for (let i = 0; i < maxPolygons; i++) {
        const fromPoly = fromPolygons[i] || fromPolygons[0] || [[]];
        const toPoly = toPolygons[i] || toPolygons[0] || [[]];
        const maxRings = Math.max(fromPoly.length, toPoly.length);

        const interpolatedRings: number[][][] = [];
        for (let j = 0; j < maxRings; j++) {
          const fromRing = fromPoly[j] || fromPoly[0] || [];
          const toRing = toPoly[j] || toPoly[0] || [];
          interpolatedRings.push(this._interpolateCoordinates(fromRing, toRing, t));
        }
        interpolatedPolygons.push(interpolatedRings);
      }

      return {
        type: "MultiPolygon",
        coordinates: interpolatedPolygons,
      };
    }

    // For Point or unsupported types, just switch at midpoint
    return t < 0.5 ? from : to;
  }

  /**
   * Animates a geometry transition using requestAnimationFrame.
   */
  private _animateGeometryTransition(
    entityId: string,
    incident: EmergencyIncident,
    fromGeometry: GeoJSONGeometry,
    toGeometry: GeoJSONGeometry,
    style: PathOptions
  ): void {
    // Cancel any existing transition for this entity
    const existingTransition = this._activeTransitions.get(entityId);
    if (existingTransition) {
      cancelAnimationFrame(existingTransition);
    }

    const duration = this._getTransitionDurationMs();
    const startTime = performance.now();
    const layer = this._layers.get(entityId);

    if (!layer) return;

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      // The setting can change during a transition: finish it at once (#348).
      const still = reducedMotion();
      const progress = still ? 1 : Math.min(elapsed / duration, 1);

      // Easing function (ease-out cubic)
      const t = 1 - Math.pow(1 - progress, 3);

      // Interpolate geometry
      const interpolatedGeometry = still ? toGeometry : this._interpolateGeometry(fromGeometry, toGeometry, t);
      const feature = createFeature(incident, interpolatedGeometry);

      // Update layer with interpolated geometry. A failure here must not leave
      // a stale footprint or escape the animation frame (#115).
      try {
        layer.clearLayers();
        layer.addData(feature as GeoJSON.Feature);
        layer.setStyle(style);
      } catch (error) {
        console.error("ABC Emergency Map: Error animating GeoJSON layer:", error);
        this._removeIncidentPolygon(entityId);
        this._syncAreaLevels();
        return;
      }

      if (progress < 1) {
        // Continue animation
        const frameId = requestAnimationFrame(animate);
        this._activeTransitions.set(entityId, frameId);
      } else {
        // Animation complete - clean up
        this._activeTransitions.delete(entityId);
        // Store final geometry
        this._previousGeometries.set(entityId, toGeometry);
        this._syncAreaLevels();
      }
    };

    // Start animation
    const frameId = requestAnimationFrame(animate);
    this._activeTransitions.set(entityId, frameId);
  }

  /**
   * Enables or disables polygon rendering. When disabled, every existing
   * footprint is removed so no stale polygon outlines or bounds remain (#115).
   */
  public setPolygonsEnabled(enabled: boolean): void {
    this._polygonsEnabled = enabled;
    if (!enabled) {
      for (const entityId of [...this._layers.keys()]) {
        this._removeIncidentPolygon(entityId);
      }
    }
  }

  /**
   * Updates the configuration.
   */
  public updateConfig(config: ABCEmergencyMapCardConfig): void {
    this._config = config;
  }

  /**
   * Updates polygons for the specified entity IDs.
   * Only renders polygons for entities that have GeoJSON/geometry data.
   * Polygons are layered by severity: least severe (minor) at bottom, most severe (extreme) on top.
   */
  public updatePolygonsForEntities(hass: HomeAssistant, entityIds: string[]): void {
    this._updatePolygons(hass, entityIds);
    this._syncOpeners();
    this._syncAreaLevels();
  }

  private _syncAreaLevels(): void {
    this._areaLevels.update([...this._layers].flatMap(([id, layer]) => {
      const geometry = this._previousGeometries.get(id);
      const incident = this._incidents.get(id);
      return geometry && incident ? [{id, title: incident.headline, level: incident.alert_level, geometry, layer}] : [];
    }), french(this._hass?.locale));
  }

  private _updatePolygons(hass: HomeAssistant, entityIds: string[]): void {
    this._hass = hass;
    const currentIds = new Set(entityIds);
    if (!this._polygonsEnabled) {
      // Polygons disabled: nothing is drawn; the card keeps the point markers.
      return;
    }

    // Remove layers for entities that are no longer tracked
    for (const entityId of [...this._layers.keys()]) {
      if (!currentIds.has(entityId)) {
        this._removeIncidentPolygon(entityId);
        this._incidents.delete(entityId);
      }
    }

    // First pass: collect all incidents with polygon data
    const incidentsToRender: Array<{
      entityId: string;
      entity: HassEntity;
      incident: EmergencyIncident;
      geometry: GeoJSONGeometry;
      isNew: boolean;
      isUpdated: boolean;
    }> = [];

    for (const entityId of entityIds) {
      const entity = hass.states[entityId];
      // A missing entity, or one whose boundary is now a point (or malformed,
      // or empty), has no polygon representation. Drop any footprint that was
      // previously drawn for this ID so it cannot linger on the map or in the
      // fit bounds (#115). The point marker is handled by the card.
      if (!entity || !hasPolygonData(entity) || !isRenderablePolygon(entity.attributes.geojson || entity.attributes.geometry)) {
        this._removeIncidentPolygon(entityId);
        continue;
      }

      const incident = extractIncidentData(entityId, entity);
      if (!incident) {
        this._removeIncidentPolygon(entityId);
        continue;
      }

      const geometry = extractGeoJSON(entity);
      if (!geometry) {
        this._removeIncidentPolygon(entityId);
        continue;
      }

      // Detect new vs updated for animation
      const isNew = !this._knownEntityIds.has(entityId);
      const currentHash = this._hashIncident(incident);
      const previousHash = this._incidentHashes.get(entityId);
      const isUpdated = !isNew && previousHash !== currentHash;

      // Update tracking state
      this._incidents.set(entityId, incident);
      this._incidentHashes.set(entityId, currentHash);
      this._knownEntityIds.add(entityId);

      incidentsToRender.push({
        entityId,
        entity,
        incident,
        geometry,
        isNew,
        isUpdated,
      });
    }

    // Sort by severity: minor (0) first (bottom), extreme (3) last (top)
    incidentsToRender.sort((a, b) => {
      return getSeverityOrder(a.incident.alert_level) - getSeverityOrder(b.incident.alert_level);
    });

    // Second pass: render in severity order.
    // Removing a layer closes any popup bound to it (Leaflet closes popups on
    // layer remove), so an unrelated refresh must not tear down an incident the
    // user is reading (see #98). When nothing has changed, leave every layer in
    // place: its z-order is already correct and its popup stays open. Otherwise
    // rebuild everything in severity order, as before.
    const needsRebuild = (item: (typeof incidentsToRender)[number]): boolean =>
      !this._layers.has(item.entityId) ||
      item.isNew ||
      item.isUpdated ||
      this._hasGeometryChanged(item.entityId, item.geometry);

    if (!incidentsToRender.some(needsRebuild)) {
      return;
    }

    // Only incidents that changed are removed and re-drawn. Removing a layer
    // closes its popup, so an unchanged incident the user is reading keeps its
    // layer and popup open even when another incident updates (#98). An open
    // popup on a rebuilt layer is remembered here and re-opened below (#98 r3).
    const reopenAt = new Map<string, LatLng>();
    for (const item of incidentsToRender) {
      if (!needsRebuild(item)) continue;
      const existingLayer = this._layers.get(item.entityId);
      if (existingLayer) {
        const openAt = this._openPopupLatLng(existingLayer);
        if (openAt) reopenAt.set(item.entityId, openAt);
        existingLayer.remove();
        this._layers.delete(item.entityId);
      }
    }

    // Re-draw changed incidents in sorted order (first added = bottom, last
    // added = top). Unchanged layers keep their existing z-order.
    for (const item of incidentsToRender) {
      if (!needsRebuild(item)) continue;
      this._updatePolygonLayer(item.entityId, item.incident, item.geometry, item.isNew, item.isUpdated);
    }

    // Re-open the popup that was open before the rebuild, on the new layer. Its
    // content was bound from the updated incident, so the new text is shown.
    for (const [entityId, latlng] of reopenAt) {
      const layer = this._layers.get(entityId);
      if (layer) this._reopenPopup(layer, latlng);
    }

    // Restore severity stacking without touching layer lifecycle: raise each
    // layer in sorted order so the most severe incident ends on top.
    for (const item of incidentsToRender) {
      const layer = this._layers.get(item.entityId) as
        | (LeafletGeoJSON & { bringToFront?: () => unknown })
        | undefined;
      layer?.bringToFront?.();
    }
  }

  /**
   * Returns the anchor point of the popup currently open on a GeoJSON group, or
   * null when none is open. Leaflet binds the popup to the feature sub-layer.
   */
  private _openPopupLatLng(layer: LeafletGeoJSON): LatLng | null {
    let openAt: LatLng | null = null;
    (layer as unknown as SubLayerHost).eachLayer?.((sub) => {
      if (openAt || !sub.isPopupOpen?.()) return;
      openAt = sub.getPopup?.()?.getLatLng?.() ?? null;
    });
    return openAt;
  }

  /** Re-opens the popup on a GeoJSON group's feature layers at an anchor point. */
  private _reopenPopup(layer: LeafletGeoJSON, latlng: LatLng): void {
    this._reopening = true;
    try {
      (layer as unknown as SubLayerHost).eachLayer?.((sub) => {
        sub.openPopup?.(latlng);
      });
    } finally {
      this._reopening = false;
    }
  }

  /**
   * Removes an incident's polygon footprint and its change-tracking state, if
   * any. Safe to call for an ID that has no polygon. Leaves the incident's
   * point-marker representation (owned by the card) untouched.
   */
  private _removeIncidentPolygon(entityId: string): void {
    const existingLayer = this._layers.get(entityId);
    if (existingLayer) {
      existingLayer.remove();
      this._layers.delete(entityId);
    }
    const transition = this._activeTransitions.get(entityId);
    if (transition !== undefined) {
      cancelAnimationFrame(transition);
      this._activeTransitions.delete(entityId);
    }
    this._previousGeometries.delete(entityId);
    this._incidentHashes.delete(entityId);
  }

  /**
   * Updates or creates a polygon layer for an incident.
   */
  private _updatePolygonLayer(
    entityId: string,
    incident: EmergencyIncident,
    geometry: GeoJSONGeometry,
    isNew: boolean = false,
    isUpdated: boolean = false
  ): void {
    const existingLayer = this._layers.get(entityId);
    const feature = createFeature(incident, geometry);
    const style = getPolygonStyle(incident.alert_level, this._config);

    // Check if geometry has changed for smooth transitions
    const geometryChanged = this._hasGeometryChanged(entityId, geometry);
    const previousGeometry = this._previousGeometries.get(entityId);

    if (existingLayer) {
      // Check if we should animate the geometry transition
      if (
        geometryChanged &&
        previousGeometry &&
        this._geometryTransitionsEnabled() &&
        !reducedMotion() &&
        geometry.type !== "Point"
      ) {
        // Animate transition from old geometry to new
        this._animateGeometryTransition(
          entityId,
          incident,
          previousGeometry,
          geometry,
          style
        );

        // Apply update animation alongside geometry transition
        if (isUpdated) {
          this._applyAnimation(existingLayer, incident, "updated");
        }
      } else {
        // Update immediately without transition. A geometry Leaflet cannot draw
        // must not abort the update for other incidents, and must not leave the
        // old footprint behind (#115): drop this incident's polygon instead.
        try {
          existingLayer.clearLayers();
          existingLayer.addData(feature as GeoJSON.Feature);
          existingLayer.setStyle(style);
        } catch (error) {
          console.error("ABC Emergency Map: Error updating GeoJSON layer:", error);
          this._removeIncidentPolygon(entityId);
          return;
        }

        // Store current geometry for future transitions
        this._previousGeometries.set(entityId, geometry);

        // Apply update animation if data changed
        if (isUpdated) {
          this._applyAnimation(existingLayer, incident, "updated");
        }
      }
    } else {
      // Create new GeoJSON layer

      try {
        const layer = leaflet().geoJSON(feature as GeoJSON.Feature, {
          style: () => style,
          onEachFeature: (_feat, lyr) => {
            this._bindPopup(lyr, incident);
          },
        }).addTo(this._map);


        this._layers.set(entityId, layer);

        // Store initial geometry for future transitions
        this._previousGeometries.set(entityId, geometry);

        // Apply new incident animation
        if (isNew) {
          this._applyAnimation(layer, incident, "new");
        }
      } catch (error) {
        // Leave no footprint for an incident that cannot be drawn (#115).
        console.error("ABC Emergency Map: Error creating GeoJSON layer:", error);
        this._removeIncidentPolygon(entityId);
      }
    }

    // Apply persistent extreme animation for emergency warnings
    if (incident.alert_level === "extreme") {
      const layer = this._layers.get(entityId);
      if (layer) {
        this._applyAnimation(layer, incident, "extreme");
      }
    }
  }

  /**
   * Binds a popup to a polygon layer. Content is built as DOM nodes: untrusted
   * text uses textContent, and the link is set only when its URL is allowed (#127).
   */
  private _bindPopup(layer: Layer, incident: EmergencyIncident): void {
    if (this.onPick) {
      this._sourceIds.set(layer, incident.id);
      (layer as Layer & { on?: (ev: string, fn: (e: { latlng: LatLng }) => void) => unknown }).on?.("click", (e) => this.onPick?.(incident.id, e.latlng));
      return;
    }
    const article = createIncidentPopup(incident.id, incident.headline,
      incident.details ?? { alert_level: incident.alert_level, event_type: incident.event_type,
        alert_text: incident.alert_text, external_link: incident.external_link }, this._config,
      this._hass?.locale, this._hass?.config?.time_zone);

    // Leaflet applies the open-time offset and autopan before popupopen fires,
    // and either can leave the popup under the control column. After opening,
    // measure the popup against the column and pan the map so the popup's left
    // edge clears it (#98 repair r3). The pan goes through the map, not the offset.
    this._sourceIds.set(layer, incident.id);
    (layer as Layer & { on?: (ev: string, fn: () => void) => unknown }).on?.("popupopen", () => { this._setOpenerExpanded(incident.id, true); this.selectAreaLevel(incident.id); });
    (layer as Layer & { on?: (ev: string, fn: () => void) => unknown }).on?.("popupclose", () => { this._setOpenerExpanded(incident.id, false); this.selectAreaLevel(); });
    (layer as Layer & { on?: (ev: string, fn: (e: { popup: { getElement?: () => HTMLElement | undefined } }) => void) => unknown }).on?.(
      "popupopen",
      (e) => {
        localizeLeafletPopupClose(e.popup.getElement?.(), this._hass?.locale);
        refreshPopupCue(e.popup.getElement?.());
        // Narrow maps: a user open keeps the perimeter in view under the popup
        // (#116). A data-refresh reopen must not move the view there.
        const map = this._map as unknown as ClearanceMap;
        if (this._reopening && isNarrowMap(map)) return;
        refreshPopupSize(map, e.popup);
        const bounds = (layer as Layer & { getBounds?: () => PolygonBounds }).getBounds?.();
        if (!this._reopening && keepPolygonContext(map, e.popup, bounds)) return;
        this._clearControlColumn(e.popup, this._reopening);
      }
    );

    (layer as Layer & { bindPopup: (content: HTMLElement, options?: object) => void }).bindPopup(
      article,
      {
        // Width cap: the popup must fit the map less the control column (372px
        // map at 390px minus the column and right clearance), so text wraps.
        maxWidth: POPUP_MAX_WIDTH,
        minWidth: 200,
        className: "incident-popup-container",
        // Clear the top-left zoom and fit control column (x 19..67 at 390px) and
        // the map edges, so the popup never sits under the controls. Leaflet's
        // autoPan and keepInView stay off (#129): the post-open pan in
        // _clearControlColumn owns placement. No open-time offset: the popup tip
        // stays on the clicked point (#98 r3, finding 2).
        ...popupAutoPanOptions(this._map as unknown as ClearanceMap),
      }
    );
  }

  /**
   * Shared control-column clearance (#202): the same autopan options and
   * post-open clear that marker popups use. See control-clearance.ts.
   */
  private _clearControlColumn(popup: { getElement?: () => HTMLElement | undefined }, minimal: boolean): void {
    clearControlColumn(this._map as unknown as ClearanceMap, popup, { minimal });
  }

  /**
   * Applies animation to a GeoJSON layer.
   */
  private _applyAnimation(
    layer: LeafletGeoJSON,
    incident: EmergencyIncident,
    animationType: "new" | "updated" | "extreme"
  ): void {
    if (!this._animationsEnabled()) {
      return;
    }

    // Get the underlying SVG path elements from the layer
    layer.eachLayer((sublayer) => {
      const element = (sublayer as Layer & { getElement?: () => HTMLElement | undefined }).getElement?.();
      if (element) {
        this._applyAnimationToElement(element, incident, animationType);
      }
    });
  }

  /**
   * Applies animation classes and styles to an SVG element.
   */
  private _applyAnimationToElement(
    element: HTMLElement,
    incident: EmergencyIncident,
    animationType: "new" | "updated" | "extreme"
  ): void {
    // Set CSS custom properties for animation
    const alertColor = getSeverityColor(incident.alert_level, this._config);
    element.style.setProperty("--incident-glow-color", `${alertColor}80`);
    element.style.setProperty("--incident-animation-duration", this._getAnimationDuration());

    // Remove any existing animation classes
    element.classList.remove(
      "incident-layer-new",
      "incident-layer-updated",
      "incident-layer-extreme"
    );

    // Add appropriate animation class
    switch (animationType) {
      case "new":
        element.classList.add("incident-layer-new");
        break;
      case "updated":
        element.classList.add("incident-layer-updated");
        break;
      case "extreme":
        element.classList.add("incident-layer-extreme");
        break;
    }
  }

  /** Bounds of each drawn incident area. */
  public getAreaBounds(): LatLngBounds[] {
    return [...this._layers.values()].map((layer) => layer.getBounds()).filter((bounds) => bounds.isValid());
  }

  /**
   * Gets all polygon bounds for map fitting.
   */
  public getPolygonBounds(include: (entityId: string) => boolean = () => true): LatLngBounds | null {
    if (this._layers.size === 0) {
      return null;
    }

    let combinedBounds: LatLngBounds | null = null;

    for (const [entityId, layer] of this._layers) {
      if (!include(entityId)) continue;
      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        if (combinedBounds) {
          combinedBounds = leaflet().latLngBounds(combinedBounds.getSouthWest(), combinedBounds.getNorthEast()).extend(bounds);
        } else {
          combinedBounds = bounds;
        }
      }
    }

    return combinedBounds;
  }

  /**
   * Gets all incident center positions for bounds calculation.
   */
  public getIncidentPositions(): [number, number][] {
    const positions: [number, number][] = [];
    for (const incident of this._incidents.values()) {
      positions.push([incident.latitude, incident.longitude]);
    }
    return positions;
  }

  /**
   * Gets the number of active incident polygons.
   */
  public get polygonCount(): number {
    return this._layers.size;
  }

  /**
   * Opens the popup of an incident's drawn polygon (#122). Returns false when no
   * polygon is drawn for the entity.
   */
  public selectAreaLevel(id?: string): void {
    this._areaLevels.select(id);
  }

  public openPolygonPopup(entityId: string): boolean {
    const layer = this._layers.get(entityId);
    if (!layer) return false;
    let opened = false;
    (layer as unknown as SubLayerHost).eachLayer?.((sub) => {
      sub.openPopup?.();
      opened ||= sub.isPopupOpen?.() ?? false;
    });
    return opened;
  }

  /**
   * Whether an incident's polygon is currently drawn on the map. A marker may be
   * hidden only while this is true (#115).
   */
  public isPolygonDrawn(entityId: string): boolean {
    return this._layers.has(entityId);
  }

  /**
   * Gets the total number of incidents (with or without polygons).
   */
  public get incidentCount(): number {
    return this._incidents.size;
  }

  /**
   * Removes all incident layers from the map.
   */
  public clear(): void {
    this._areaLevels.clear();
    // Cancel any active geometry transitions
    for (const frameId of this._activeTransitions.values()) {
      cancelAnimationFrame(frameId);
    }
    this._activeTransitions.clear();

    for (const layer of this._layers.values()) {
      layer.remove();
    }
    this._layers.clear();
    for (const entry of this._openers.values()) entry.marker.remove();
    this._openers.clear();
    this._incidents.clear();
    this._incidentHashes.clear();
    this._knownEntityIds.clear();
    this._previousGeometries.clear();
  }

  /**
   * Cleans up resources.
   */
  public destroy(): void {
    this.clear();
    this._areaLevels.destroy();
  }
}
