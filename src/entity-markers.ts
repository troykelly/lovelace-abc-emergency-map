/**
 * Entity Marker System
 *
 * Handles rendering and management of entity markers on the Leaflet map.
 * Supports device_tracker, person, and geo_location entities.
 */

import type { HomeAssistant } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import type { Map as LeafletMap, Marker, DivIcon, LatLngExpression } from "leaflet";
import type {
  EntityMarkerData,
  MarkerEntityDomain,
  ABCEmergencyMapCardConfig,
} from "./types";
import { DOMAIN_COLORS, DOMAIN_ICONS } from "./types";

/** Domains that support location tracking */
const LOCATION_DOMAINS: MarkerEntityDomain[] = [
  "device_tracker",
  "person",
  "geo_location",
];

/**
 * Checks if an entity domain supports location markers.
 */
export function isLocationDomain(domain: string): domain is MarkerEntityDomain {
  return LOCATION_DOMAINS.includes(domain as MarkerEntityDomain);
}

/**
 * Extracts the domain from an entity ID.
 */
export function getDomain(entityId: string): string {
  return entityId.split(".")[0];
}

/**
 * Checks if an entity has valid GPS coordinates.
 */
export function hasValidCoordinates(entity: HassEntity): boolean {
  const lat = entity.attributes.latitude;
  const lon = entity.attributes.longitude;
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    !isNaN(lat) &&
    !isNaN(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Extracts marker data from a Home Assistant entity.
 */
export function extractEntityMarkerData(
  entityId: string,
  entity: HassEntity
): EntityMarkerData | null {
  const domain = getDomain(entityId);

  if (!isLocationDomain(domain)) {
    return null;
  }

  // Geo-location entities may retain their last coordinates when their source
  // loses GPS. Do not present that stale point as a current map location.
  if (domain === "geo_location" && (entity.state === "unavailable" || entity.state === "unknown")) {
    return null;
  }

  if (!hasValidCoordinates(entity)) {
    return null;
  }

  const attrs = entity.attributes;

  return {
    entityId,
    domain,
    name: attrs.friendly_name || entityId,
    latitude: attrs.latitude as number,
    longitude: attrs.longitude as number,
    picture: attrs.entity_picture as string | undefined,
    state: entity.state,
    gpsAccuracy: attrs.gps_accuracy as number | undefined,
    battery: attrs.battery as number | undefined,
    lastUpdated: entity.last_updated,
  };
}

/**
 * Extracts entity IDs from geo_location source entities.
 *
 * Source entities (sensors or binary_sensors) expose `entity_ids` or
 * `containing_entity_ids` attributes that list geo_location entity IDs
 * matching their filter criteria.
 *
 * @param hass - Home Assistant instance
 * @param sources - Array of source entity IDs (sensors/binary_sensors)
 * @returns Array of geo_location entity IDs discovered from sources
 */
export function getEntityIdsFromSources(
  hass: HomeAssistant,
  sources: string[]
): string[] {
  const entityIds: string[] = [];

  for (const sourceId of sources) {
    const source = hass.states[sourceId];
    if (!source) {
      console.warn(`ABC Emergency Map: Source entity not found: ${sourceId}`);
      continue;
    }

    const attrs = source.attributes;

    // Check for entity_ids attribute (used by sensors)
    if (Array.isArray(attrs.entity_ids)) {
      entityIds.push(...(attrs.entity_ids as string[]));
    }

    // Check for containing_entity_ids attribute (used by binary_sensors)
    if (Array.isArray(attrs.containing_entity_ids)) {
      entityIds.push(...(attrs.containing_entity_ids as string[]));
    }

    if (!attrs.entity_ids && !attrs.containing_entity_ids) {
      console.warn(`ABC Emergency Map: Source ${sourceId} has no entity_ids or containing_entity_ids attribute`);
    }
  }

  // Deduplicate and return
  return [...new Set(entityIds)];
}

/**
 * Gets geo_location entity IDs whose native Home Assistant source matches the
 * configured source names. Matching all entities with the same source value is
 * intentional: an integration can expose the source across multiple entries.
 */
export interface NativeStateChangedEvent {
  entity_id: string;
  new_state: HassEntity | null;
}

/**
 * Indexes geo_location sources once, then applies Home Assistant state_changed
 * events by entity ID. This avoids scanning all HA states on each card update.
 */
export class NativeGeoLocationSourceIndex {
  private _sourceByEntity = new Map<string, string>();
  private _entitiesBySource = new Map<string, Set<string>>();

  constructor(states: HomeAssistant["states"]) {
    for (const [entityId, entity] of Object.entries(states)) {
      this._set(entityId, entity);
    }
  }

  public apply(event: NativeStateChangedEvent): void {
    if (!event.entity_id.startsWith("geo_location.")) return;
    this._remove(event.entity_id);
    if (event.new_state) this._set(event.entity_id, event.new_state);
  }

  public getSourceNames(): string[] {
    return [...this._entitiesBySource.keys()].sort((a, b) => a.localeCompare(b));
  }

  public getEntityIds(sourceNames: string[]): string[] {
    const ids = new Set<string>();
    for (const source of sourceNames) {
      for (const entityId of this._entitiesBySource.get(source) ?? []) ids.add(entityId);
    }
    return [...ids];
  }

  private _set(entityId: string, entity: HassEntity): void {
    if (!entityId.startsWith("geo_location.")) return;
    const source = entity.attributes.source;
    if (typeof source !== "string" || !source.trim()) return;
    this._sourceByEntity.set(entityId, source);
    const ids = this._entitiesBySource.get(source) ?? new Set<string>();
    ids.add(entityId);
    this._entitiesBySource.set(source, ids);
  }

  private _remove(entityId: string): void {
    const oldSource = this._sourceByEntity.get(entityId);
    if (!oldSource) return;
    this._sourceByEntity.delete(entityId);
    const ids = this._entitiesBySource.get(oldSource);
    ids?.delete(entityId);
    if (ids?.size === 0) this._entitiesBySource.delete(oldSource);
  }
}

export function getEntityIdsFromNativeSources(
  index: NativeGeoLocationSourceIndex,
  sourceNames: string[]
): string[] {
  return index.getEntityIds(sourceNames);
}

/**
 * Gets explicitly configured entities from card config.
 */
export function getConfiguredEntities(
  hass: HomeAssistant,
  config: ABCEmergencyMapCardConfig
): EntityMarkerData[] {
  const entities: EntityMarkerData[] = [];
  const processedIds = new Set<string>();

  // Process explicitly configured entities
  const configuredEntityIds: string[] = [];
  if (config.entity) {
    configuredEntityIds.push(config.entity);
  }
  if (config.entities) {
    configuredEntityIds.push(...config.entities);
  }

  for (const entityId of configuredEntityIds) {
    if (processedIds.has(entityId)) continue;
    processedIds.add(entityId);

    const entity = hass.states[entityId];
    if (!entity) continue;

    const data = extractEntityMarkerData(entityId, entity);
    if (data) {
      entities.push(data);
    }
  }

  return entities;
}

/**
 * Gets all entities to display, combining:
 * 1. Explicitly configured entities (entity, entities)
 * 2. Entities discovered from legacy list sources or native source names
 *
 * This allows cards to be configured with both static entity IDs and
 * dynamic sources that discover entities based on filter criteria.
 *
 * @param hass - Home Assistant instance
 * @param config - Card configuration
 * @returns Combined array of EntityMarkerData for all entities
 */
export function getAllEntities(
  hass: HomeAssistant,
  config: ABCEmergencyMapCardConfig,
  nativeSourceIndex?: NativeGeoLocationSourceIndex
): EntityMarkerData[] {
  const processedIds = new Set<string>();
  const entities: EntityMarkerData[] = [];

  // 1. Add explicitly configured entities first
  const staticEntities = getConfiguredEntities(hass, config);
  for (const entity of staticEntities) {
    if (!processedIds.has(entity.entityId)) {
      processedIds.add(entity.entityId);
      entities.push(entity);
    }
  }

  // 2. Add entities discovered from legacy sensor/binary_sensor list sources.
  if (config.geo_location_sources && config.geo_location_sources.length > 0) {
    const sourceEntityIds = getEntityIdsFromSources(hass, config.geo_location_sources);

    for (const entityId of sourceEntityIds) {
      if (processedIds.has(entityId)) continue;
      processedIds.add(entityId);

      const entity = hass.states[entityId];
      if (!entity) {
        console.warn(`ABC Emergency Map: Entity from source not found in hass.states: ${entityId}`);
        continue;
      }

      const data = extractEntityMarkerData(entityId, entity);
      if (data) {
        entities.push(data);
      } else {
        console.warn(`ABC Emergency Map: Entity ${entityId} has no valid coordinates`);
      }
    }
  }

  // 3. Add native Home Assistant geolocation entities by exact source value.
  const nativeSourceNames = config.native_geo_location_sources ?? [];
  if (nativeSourceNames.length > 0 && nativeSourceIndex) {
    for (const entityId of getEntityIdsFromNativeSources(nativeSourceIndex, nativeSourceNames)) {
      if (processedIds.has(entityId)) continue;
      processedIds.add(entityId);
      const entity = hass.states[entityId];
      const data = entity && extractEntityMarkerData(entityId, entity);
      if (data) entities.push(data);
    }
  }

  return entities;
}

/**
 * Creates a CSS style string for a marker icon.
 */
function createMarkerIconStyle(
  data: EntityMarkerData,
  size: number
): string {
  const color = DOMAIN_COLORS[data.domain];
  const hasImage = !!data.picture;

  if (hasImage) {
    return `
      width: ${size}px;
      height: ${size}px;
      border-radius: 50%;
      border: 3px solid ${color};
      background-image: url('${data.picture}');
      background-size: cover;
      background-position: center;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    `;
  }

  return `
    width: ${size}px;
    height: ${size}px;
    border-radius: 50%;
    background-color: ${color};
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    color: white;
    font-size: ${size * 0.5}px;
  `;
}

/**
 * Creates the inner HTML for a marker icon.
 */
function createMarkerIconHtml(data: EntityMarkerData, size: number): string {
  const style = createMarkerIconStyle(data, size);

  if (data.picture) {
    return `<div style="${style}"></div>`;
  }

  // Use MDI icon mapping for fallback
  const iconName = DOMAIN_ICONS[data.domain];
  // Convert mdi:icon-name to ha-icon format
  return `
    <div style="${style}">
      <ha-icon icon="${iconName}" style="--mdc-icon-size: ${size * 0.6}px;"></ha-icon>
    </div>
  `;
}

/**
 * Creates a popup content HTML for an entity marker.
 * Uses semantic HTML for accessibility (dl/dt/dd structure).
 */
export function createPopupContent(data: EntityMarkerData): string {
  // Escape HTML to prevent XSS
  const escape = (str: string) =>
    str.replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c)
    );

  const safeEntityId = escape(data.entityId);
  const uniqueId = `popup-${safeEntityId.replace(/\./g, "-")}`;

  const items: string[] = [
    `<dt class="sr-only">State</dt><dd>${escape(data.state)}</dd>`,
  ];

  if (data.battery !== undefined) {
    items.push(`<dt>Battery</dt><dd>${data.battery}%</dd>`);
  }

  if (data.gpsAccuracy !== undefined) {
    items.push(`<dt>GPS Accuracy</dt><dd>${data.gpsAccuracy}m</dd>`);
  }

  return `
    <article class="entity-popup" role="dialog" aria-labelledby="${uniqueId}">
      <h3 id="${uniqueId}" class="entity-popup-title">${escape(data.name)}</h3>
      <small class="entity-popup-id">${safeEntityId}</small>
      <dl class="entity-popup-details">${items.join("")}</dl>
    </article>
  `;
}

/**
 * Manages entity markers on a Leaflet map.
 */
export class EntityMarkerManager {
  private _map: LeafletMap;
  private _markers: Map<string, Marker> = new Map();
  private _markerSize = 40;

  constructor(map: LeafletMap) {
    this._map = map;
  }

  /**
   * Updates all markers based on current entity data.
   */
  public updateMarkers(entities: EntityMarkerData[]): void {
    const currentIds = new Set(entities.map((e) => e.entityId));

    // Remove markers for entities that are no longer present
    for (const [entityId, marker] of this._markers) {
      if (!currentIds.has(entityId)) {
        marker.remove();
        this._markers.delete(entityId);
      }
    }

    // Update or create markers for each entity
    for (const data of entities) {
      this._updateOrCreateMarker(data);
    }
  }

  /**
   * Updates an existing marker or creates a new one.
   */
  private _updateOrCreateMarker(data: EntityMarkerData): void {
    const position: LatLngExpression = [data.latitude, data.longitude];
    const existingMarker = this._markers.get(data.entityId);

    if (existingMarker) {
      // Update existing marker position
      existingMarker.setLatLng(position);

      // Update icon (in case picture changed)
      const icon = this._createIcon(data);
      existingMarker.setIcon(icon);

      // Update popup content
      existingMarker.setPopupContent(createPopupContent(data));
    } else {
      // Create new marker
      const icon = this._createIcon(data);
      const marker = L.marker(position, { icon })
        .bindPopup(createPopupContent(data))
        .addTo(this._map);

      // Add tooltip with entity name on hover
      marker.bindTooltip(data.name, {
        permanent: false,
        direction: "top",
        offset: [0, -this._markerSize / 2],
      });

      this._markers.set(data.entityId, marker);
    }
  }

  /**
   * Creates a Leaflet DivIcon for an entity marker.
   */
  private _createIcon(data: EntityMarkerData): DivIcon {
    return L.divIcon({
      className: "entity-marker",
      html: createMarkerIconHtml(data, this._markerSize),
      iconSize: [this._markerSize, this._markerSize],
      iconAnchor: [this._markerSize / 2, this._markerSize / 2],
      popupAnchor: [0, -this._markerSize / 2],
    });
  }

  /**
   * Gets all current marker positions for bounds calculation.
   */
  public getMarkerPositions(): [number, number][] {
    const positions: [number, number][] = [];
    for (const marker of this._markers.values()) {
      const latLng = marker.getLatLng();
      positions.push([latLng.lat, latLng.lng]);
    }
    return positions;
  }

  /**
   * Gets the number of active markers.
   */
  public get markerCount(): number {
    return this._markers.size;
  }

  /**
   * Sets visibility of all markers based on zoom level.
   * Uses CSS class for smooth opacity transition.
   * @param visible - Whether markers should be visible
   */
  public setZoomVisibility(visible: boolean): void {
    for (const marker of this._markers.values()) {
      const element = marker.getElement();
      if (element) {
        if (visible) {
          element.classList.remove("zoom-hidden");
        } else {
          element.classList.add("zoom-hidden");
        }
      }
    }
  }

  /**
   * Removes all markers from the map.
   */
  public clear(): void {
    for (const marker of this._markers.values()) {
      marker.remove();
    }
    this._markers.clear();
  }

  /**
   * Cleans up resources.
   */
  public destroy(): void {
    this.clear();
  }
}
