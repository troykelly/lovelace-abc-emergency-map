/**
 * Incident Polygon Manager
 *
 * Renders ABC Emergency incident polygons from GeoJSON data
 * with Australian Warning System colors.
 */

import type { HomeAssistant } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import type {
  Map as LeafletMap,
  GeoJSON as LeafletGeoJSON,
  Layer,
  PathOptions,
  LatLng,
  LatLngBounds,
} from "leaflet";
import type { ABCEmergencyMapCardConfig, EmergencyIncident } from "./types";
import { isRenderablePolygon } from "./geometry-utils";
import { safeUrl } from "./safe-content";
import {
  getAlertColor,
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
/** Right edge of the top-left zoom/fit control column (x 19..67 at 390px). */
const CONTROL_COLUMN_RIGHT_PX = 67;
/** Clearance kept between the control column and an open popup (px). */
const CONTROL_CLEARANCE_PX = 12;
/** Map width (px) at or below which the popup tip needs the narrow top padding. */
const NARROW_MAP_WIDTH_PX = 480;
/** Top autopan padding at desktop width (px). */
const POPUP_AUTOPAN_TOP_PX = 16;
/** Top autopan padding at narrow width (px): clears the fit control by the 4px overlap. */
const POPUP_AUTOPAN_TOP_NARROW_PX = 24;
const POPUP_AUTOPAN_PADDING_TOP_LEFT: [number, number] = [
  CONTROL_COLUMN_RIGHT_PX + CONTROL_CLEARANCE_PX,
  POPUP_AUTOPAN_TOP_PX,
];
const POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT: [number, number] = [8, 8];
/** Bottom autopan reserve at narrow width (px): room below the popup for the fit-control clear (#209). */
const POPUP_AUTOPAN_BOTTOM_NARROW_PX = 120;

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
 * Formats a timestamp as a relative time string (e.g., "2 mins ago").
 */
function formatRelativeTime(timestamp: string | undefined): string {
  if (!timestamp) return "";

  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return "";

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffMins < 1) return "Just now";
  if (diffMins === 1) return "1 min ago";
  if (diffMins < 60) return `${diffMins} mins ago`;
  if (diffHours === 1) return "1 hour ago";
  if (diffHours < 24) return `${diffHours} hours ago`;
  if (diffDays === 1) return "1 day ago";
  return `${diffDays} days ago`;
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
  const color = getAlertColor(alertLevel, config);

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
  private _config: ABCEmergencyMapCardConfig;
  private _layers: Map<string, LeafletGeoJSON> = new Map();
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

  constructor(map: LeafletMap, config: ABCEmergencyMapCardConfig) {
    this._map = map;
    this._config = config;
  }

  /**
   * Creates a hash of incident data for change detection.
   */
  private _hashIncident(incident: EmergencyIncident): string {
    return `${incident.alert_level}|${incident.headline}|${incident.alert_text}|${incident.last_updated}`;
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
      const progress = Math.min(elapsed / duration, 1);

      // Easing function (ease-out cubic)
      const t = 1 - Math.pow(1 - progress, 3);

      // Interpolate geometry
      const interpolatedGeometry = this._interpolateGeometry(fromGeometry, toGeometry, t);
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
    (layer as unknown as SubLayerHost).eachLayer?.((sub) => {
      sub.openPopup?.(latlng);
    });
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
        const layer = L.geoJSON(feature as GeoJSON.Feature, {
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
    const alertColor = getAlertColor(incident.alert_level, this._config);
    const alertLabel = this._getAlertLabel(incident.alert_level);
    const relativeTime = formatRelativeTime(incident.last_updated);

    // Create unique ID for ARIA labelling
    const popupId = `incident-popup-${incident.id.replace(/[^a-zA-Z0-9]/g, "-")}`;

    const article = document.createElement("article");
    article.className = "incident-popup";
    // Wrap long text (for example an entity id used as the title) inside the
    // popup so it cannot clip at the right edge (#98 repair wrap).
    article.style.overflowWrap = "anywhere";
    article.style.wordBreak = "break-word";
    article.setAttribute("role", "dialog");
    article.setAttribute("aria-labelledby", `${popupId}-title`);

    const header = document.createElement("header");
    header.className = "incident-popup-header";
    header.style.borderLeft = `4px solid ${alertColor}`;
    header.style.paddingLeft = "8px";

    const title = document.createElement("h3");
    title.id = `${popupId}-title`;
    title.className = "incident-popup-title";
    title.textContent = incident.headline;
    header.appendChild(title);
    article.appendChild(header);

    const body = document.createElement("div");
    body.className = "incident-popup-body";

    const badge = document.createElement("div");
    badge.className = "incident-alert-badge";
    badge.style.background = alertColor;
    badge.style.color = this._getContrastColor(alertColor);
    badge.setAttribute("role", "status");
    badge.setAttribute("aria-label", `Alert level: ${alertLabel}`);
    const badgeText = document.createElement("span");
    badgeText.setAttribute("aria-hidden", "true");
    badgeText.textContent = alertLabel;
    badge.appendChild(badgeText);
    body.appendChild(badge);

    if (incident.event_type && incident.event_type !== "unknown") {
      body.appendChild(this._createRow("Type:", incident.event_type));
    }

    if (relativeTime) {
      body.appendChild(this._createRow("Updated:", relativeTime));
    }

    if (incident.alert_text) {
      const advice = document.createElement("div");
      advice.className = "incident-popup-advice";
      advice.textContent = incident.alert_text;
      body.appendChild(advice);
    }

    // Link only when the URL uses an allowed protocol (http, https, or a relative
    // Home Assistant path). Invalid links are omitted; the text above remains.
    const href = safeUrl(incident.external_link);
    if (href) {
      const linkWrap = document.createElement("div");
      linkWrap.className = "incident-popup-link";
      const link = document.createElement("a");
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "More Info →";
      linkWrap.appendChild(link);
      body.appendChild(linkWrap);
    }

    article.appendChild(body);

    // Leaflet applies the open-time offset and autopan before popupopen fires,
    // and either can leave the popup under the control column. After opening,
    // measure the popup against the column and pan the map so the popup's left
    // edge clears it (#98 repair r3). The pan goes through the map, not the offset.
    (layer as Layer & { on?: (ev: string, fn: (e: { popup: { getElement?: () => HTMLElement | undefined } }) => void) => unknown }).on?.(
      "popupopen",
      (e) => this._clearControlColumn(e.popup)
    );

    (layer as Layer & { bindPopup: (content: HTMLElement, options?: object) => void }).bindPopup(
      article,
      {
        // Width cap: the popup must fit the map less the control column (372px
        // map at 390px minus the column and right clearance), so text wraps.
        maxWidth: POPUP_MAX_WIDTH,
        minWidth: 200,
        className: "incident-popup-container",
        // Keep an open popup on screen when the map re-fits or zooms (#97/#98
        // repair). Leaflet re-pans it on every moveend while it is open.
        keepInView: true,
        // Clear the top-left zoom and fit control column (x 19..67 at 390px) and
        // the map edges, so the popup never sits under the controls.
        autoPanPaddingTopLeft: this._popupAutoPanPaddingTopLeft(),
        autoPanPaddingBottomRight: this._popupAutoPanPaddingBottomRight(),
        // No open-time offset: the popup tip stays on the clicked point. The
        // control column is cleared by the auto-pan padding above and by the
        // post-open pan in _clearControlColumn (#98 r3, finding 2).
      }
    );
  }

  /**
   * Top-left autopan padding for the popup. At narrow map width the top value
   * grows so the popup tip clears the fit control; desktop keeps the base value.
   */
  private _popupAutoPanPaddingTopLeft(): [number, number] {
    const width = this._map.getSize?.().x ?? Infinity;
    const top = width <= NARROW_MAP_WIDTH_PX ? POPUP_AUTOPAN_TOP_NARROW_PX : POPUP_AUTOPAN_TOP_PX;
    return [POPUP_AUTOPAN_PADDING_TOP_LEFT[0], top];
  }

  /**
   * Bottom-right autopan padding for the popup. At narrow map width it reserves
   * room below the popup so the fit-control clear can complete (#209); desktop
   * keeps the base value.
   */
  private _popupAutoPanPaddingBottomRight(): [number, number] {
    const width = this._map.getSize?.().x ?? Infinity;
    if (width <= NARROW_MAP_WIDTH_PX) return [POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT[0], POPUP_AUTOPAN_BOTTOM_NARROW_PX];
    return POPUP_AUTOPAN_PADDING_BOTTOM_RIGHT;
  }

  /**
   * After a popup opens, pans the map right by the amount needed so the popup's
   * left edge clears the zoom/fit control column by CONTROL_CLEARANCE_PX (#98
   * repair r3). Does nothing when the popup already clears the column.
   */
  private _clearControlColumn(popup: { getElement?: () => HTMLElement | undefined }): void {
    const popupEl = popup.getElement?.();
    const container = this._map.getContainer?.();
    if (!popupEl || !container) return;
    const mapRect = container.getBoundingClientRect();
    const popupRect = popupEl.getBoundingClientRect();
    // Column right edge in container coordinates, from the open-time layout.
    const columnRight = CONTROL_COLUMN_RIGHT_PX + CONTROL_CLEARANCE_PX;
    const popupLeftInMap = popupRect.left - mapRect.left;
    const shortfall = columnRight - popupLeftInMap;
    if (shortfall > 0) {
      // panBy moves the view; a negative x moves content right, so the popup
      // slides away from the column.
      this._map.panBy([-shortfall, 0], { animate: false });
    }
    this._clearFitControlVertically(popupEl);
  }

  /**
   * Narrow width only (#208): after open, pans the map down so the popup top
   * sits CONTROL_CLEARANCE_PX below the bottom of the top-left fit control.
   * Desktop width is unchanged. Does nothing if the popup or control is missing.
   */
  private _clearFitControlVertically(popupEl: HTMLElement): void {
    const width = this._map.getSize?.().x ?? Infinity;
    if (width > NARROW_MAP_WIDTH_PX) return;
    const container = this._map.getContainer?.();
    const control = container?.querySelector?.(".fit-control") as HTMLElement | null | undefined;
    if (!container || !control) return;
    const controlBottom = control.getBoundingClientRect().bottom;
    const popupTop = popupEl.getBoundingClientRect().top;
    const delta = controlBottom + CONTROL_CLEARANCE_PX - popupTop;
    if (delta > 0) {
      // A negative y moves content up, so the view pans down and the popup
      // moves below the control.
      this._map.panBy([0, -delta], { animate: false });
    }
  }

  /**
   * Creates a labelled detail row; the value is set with textContent only.
   */
  private _createRow(label: string, value: string): HTMLElement {
    const row = document.createElement("div");
    row.className = "incident-popup-row";
    const labelEl = document.createElement("span");
    labelEl.className = "incident-popup-label";
    labelEl.textContent = label;
    row.appendChild(labelEl);
    row.appendChild(document.createTextNode(" "));
    row.appendChild(document.createTextNode(value));
    return row;
  }

  /**
   * Returns black or white text color based on background luminance.
   */
  private _getContrastColor(hexColor: string): string {
    // Remove # if present
    const hex = hexColor.replace("#", "");
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);

    // Calculate relative luminance
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    return luminance > 0.5 ? "#000000" : "#ffffff";
  }

  /**
   * Gets a human-readable label for an alert level.
   */
  private _getAlertLabel(alertLevel: string): string {
    const labels: Record<string, string> = {
      extreme: "Emergency Warning",
      severe: "Watch and Act",
      moderate: "Advice",
      minor: "Information",
      unknown: "Severity unknown",
    };
    // Any unrecognised or missing level is unknown severity, not Information (#179).
    return labels[alertLevel] || "Severity unknown";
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
    const alertColor = getAlertColor(incident.alert_level, this._config);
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

  /**
   * Gets all polygon bounds for map fitting.
   */
  public getPolygonBounds(): LatLngBounds | null {
    if (this._layers.size === 0) {
      return null;
    }

    let combinedBounds: LatLngBounds | null = null;

    for (const layer of this._layers.values()) {
      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        if (combinedBounds) {
          combinedBounds.extend(bounds);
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
  public openPolygonPopup(entityId: string): boolean {
    const layer = this._layers.get(entityId);
    if (!layer) return false;
    (layer as unknown as SubLayerHost).eachLayer?.((sub) => {
      sub.openPopup?.();
    });
    return true;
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
    // Cancel any active geometry transitions
    for (const frameId of this._activeTransitions.values()) {
      cancelAnimationFrame(frameId);
    }
    this._activeTransitions.clear();

    for (const layer of this._layers.values()) {
      layer.remove();
    }
    this._layers.clear();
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
  }
}
