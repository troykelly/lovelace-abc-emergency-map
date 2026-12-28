/**
 * Entity Marker System
 *
 * Handles rendering and management of entity markers on the Leaflet map.
 * Supports device_tracker, person, and geo_location entities.
 */

import { readableOn } from "./contrast";
import { leaflet } from "./card-leaflet";
import { createLevelSymbol } from "./level-symbol";
import type { HomeAssistant } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import type { Map as LeafletMap, Marker, DivIcon, LatLngExpression } from "leaflet";
import type {
  EntityMarkerData,
  MarkerEntityDomain,
  ABCEmergencyMapCardConfig,
} from "./types";
import { DOMAIN_COLORS, DOMAIN_ICONS, getSeverityColor } from "./types";
import { createElement as createSafeElement, finiteNumber, safeUrl } from "./safe-content";
import { clearControlColumn, panOnMarkerFocus, popupAutoPanOptions } from "./control-clearance";
import { alertLevelLabel, createIncidentPopup, extractIncidentDetails, refreshPopupCue } from "./incident-popup";
import { cardNumber, french, localizeLeafletPopupClose, type CardLocale } from "./ha-locale";
import { bindHandoffFit, createMapHandoff } from "./map-handoff";
import { FOCUS_LABEL_ATTR, FOCUS_TOOLTIP_ATTR } from "./focus-reveal";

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
  entity: HassEntity,
  hass?: HomeAssistant
): EntityMarkerData | null {
  const domain = getDomain(entityId);

  if (!isLocationDomain(domain)) {
    return null;
  }

  // Geo-location entities may retain their last coordinates when their source
  // loses GPS. Do not present that stale point as a current map location.
  // Only "unavailable" means that: a geo_location state is the distance from
  // home, and "unknown" just means no distance (the ABC Emergency integration
  // reports it for every incident when no home distance applies, #196).
  if (domain === "geo_location" && entity.state === "unavailable") {
    return null;
  }

  if (!hasValidCoordinates(entity)) {
    return null;
  }

  const attrs = entity.attributes;
  // Incident headlines belong to their issuing authority, not the HA registry.
  const fallbackName = typeof attrs.friendly_name === "string" && attrs.friendly_name ? attrs.friendly_name : entityId;
  let name = fallbackName;
  if (domain !== "geo_location" && typeof hass?.formatEntityName === "function") {
    try {
      name = hass.formatEntityName(entity) || fallbackName;
    } catch {
      // Older hosts can expose an incompatible helper signature.
    }
  }

  return {
    entityId,
    domain,
    name,
    latitude: attrs.latitude as number,
    longitude: attrs.longitude as number,
    picture: attrs.entity_picture as string | undefined,
    state: entity.state,
    gpsAccuracy: attrs.gps_accuracy as number | undefined,
    battery: attrs.battery as number | undefined,
    lastUpdated: entity.last_updated,
    ...(domain === "geo_location" ? { incidentDetails: extractIncidentDetails(entity) } : {}),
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

    const data = extractEntityMarkerData(entityId, entity, hass);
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

      const data = extractEntityMarkerData(entityId, entity, hass);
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
      const data = entity && extractEntityMarkerData(entityId, entity, hass);
      if (data) entities.push(data);
    }
  }

  return entities;
}

const PRIOR_TABINDEX_ATTR = "data-prior-tabindex";

/** Marker popup width cap in px. Matches POPUP_MAX_WIDTH in incident-polygons.ts (#202). */
const MARKER_POPUP_MAX_WIDTH = 260;
/** Marker popup minimum width in px. Matches the polygon popup minWidth (#202). */
const MARKER_POPUP_MIN_WIDTH = 200;

/**
 * Removes a hidden marker from keyboard focus. Saves the prior tabindex so
 * restoreMarkerFocus can put it back.
 */
function removeMarkerFocus(element: HTMLElement): void {
  if (!element.hasAttribute(PRIOR_TABINDEX_ATTR)) {
    element.setAttribute(PRIOR_TABINDEX_ATTR, element.getAttribute("tabindex") ?? "");
  }
  element.setAttribute("tabindex", "-1");
  element.setAttribute("aria-hidden", "true");
  // The card renders inside a shadow root, so document.activeElement is the
  // host. Read focus from the element's own root instead.
  const root = element.getRootNode() as Document | ShadowRoot;
  if (root.activeElement === element) {
    element.blur();
  }
}

/**
 * Brings a marker element in line with its zoom state. Hidden markers leave the
 * tab order; visible markers get their prior tabindex back. The hidden state is
 * read from the element, because Leaflet can rewrite tabindex on a reused icon.
 */
function syncMarkerFocus(element: HTMLElement): void {
  if (element.classList.contains("zoom-hidden")) {
    removeMarkerFocus(element);
  } else {
    restoreMarkerFocus(element);
  }
}

/**
 * Restores a visible marker's keyboard focus target saved by removeMarkerFocus.
 * Does nothing while the element is still zoom-hidden.
 */
function restoreMarkerFocus(element: HTMLElement): void {
  if (element.classList.contains("zoom-hidden")) return;
  const prior = element.getAttribute(PRIOR_TABINDEX_ATTR);
  if (prior !== null) {
    if (prior === "") {
      element.removeAttribute("tabindex");
    } else {
      element.setAttribute("tabindex", prior);
    }
    element.removeAttribute(PRIOR_TABINDEX_ATTR);
  }
  element.removeAttribute("aria-hidden");
}

/**
 * Gets the unique geo_location entity IDs that the badge counts (#128).
 *
 * Unlike getAllEntities, this applies no coordinate filter: a polygon-only
 * incident has no point but is still an incident. Unavailable states retain
 * stale coordinates in HA and are excluded until recovery. Only existing
 * geo_location IDs qualify; zones and device trackers stay out.
 */
export function getBadgeEntityIds(
  hass: HomeAssistant,
  config: ABCEmergencyMapCardConfig,
  nativeSourceIndex?: NativeGeoLocationSourceIndex
): string[] {
  const candidates: string[] = [];
  if (config.entity) candidates.push(config.entity);
  if (config.entities) candidates.push(...config.entities);
  if (config.geo_location_sources && config.geo_location_sources.length > 0) {
    candidates.push(...getEntityIdsFromSources(hass, config.geo_location_sources));
  }
  const nativeSourceNames = config.native_geo_location_sources ?? [];
  if (nativeSourceNames.length > 0 && nativeSourceIndex) {
    candidates.push(...getEntityIdsFromNativeSources(nativeSourceIndex, nativeSourceNames));
  }

  const ids = new Set<string>();
  for (const entityId of candidates) {
    if (!entityId.startsWith("geo_location.")) continue;
    const entity = hass.states[entityId];
    // An unavailable entity is retained by HA with old coordinates. Do not
    // present it as a current incident until its source resolves (#94).
    if (!entity || entity.state === "unavailable") continue;
    ids.add(entityId);
  }
  return [...ids];
}

/** Distance between stacking bands: more than any pixel row Leaflet adds within a band. */
const STACK_BAND_PX = 100000;
/** Alert levels from the bottom of the stack to the top. */
const STACK_LEVELS = ["unknown", "minor", "moderate", "severe", "extreme"];

/**
 * Stacking offset of a marker: a higher warning level always covers a lower one
 * (#336). Leaflet adds the pixel row, so within a level the southern marker stays
 * on top. People and devices share the band of Information (minor).
 */
function stackOffset(data: EntityMarkerData): number {
  const level = data.incidentDetails ? data.incidentDetails.alert_level : "minor";
  return Math.max(0, STACK_LEVELS.indexOf(level)) * STACK_BAND_PX;
}

const DARK_PIN_SYMBOL = "#212121";

/** Size of the level mark on a picture pin: 22px with a 16px symbol on a 40px pin. */
const LEVEL_MARK_SYMBOL = 0.4;

/**
 * Builds the DOM for a marker icon. The picture URL is validated and applied as
 * a DOM style property; it is never interpolated into CSS text (#127). An
 * invalid picture falls back to the domain-coloured icon.
 */
export function createMarkerIconElement(
  data: EntityMarkerData,
  size: number,
  config?: Parameters<typeof getSeverityColor>[1]
): HTMLElement {
  // An incident point uses its severity colour, neutral when unknown, so it matches
  // its popup and a polygon of the same level (#116 Gate 2). Trackers keep the
  // domain colour.
  const color = data.incidentDetails
    ? getSeverityColor(data.incidentDetails.alert_level, config)
    : DOMAIN_COLORS[data.domain];
  const darkSymbol = color.toLowerCase() === "#cc5500" ? "#000000" : DARK_PIN_SYMBOL;
  const symbolColor = data.incidentDetails ? readableOn(color, darkSymbol) : "white";
  const picture = safeUrl(data.picture);

  const root = document.createElement("div");
  root.style.width = `${size}px`;
  root.style.height = `${size}px`;
  root.style.borderRadius = "50%";
  if (data.incidentDetails) {
    // The stylesheet draws the edge, because it depends on the basemap.
    root.classList.add("incident-pin");
    if (symbolColor === darkSymbol) root.classList.add("incident-pin-dark-edge");
    root.style.setProperty("--pin-fill", color);
    root.style.setProperty("--pin-symbol", symbolColor);
  } else {
    root.style.boxShadow = "0 2px 6px rgba(0,0,0,0.3)";
  }

  if (picture) {
    if (data.incidentDetails) {
      root.classList.add("incident-pin-picture");
    } else {
      root.style.border = `3px solid ${color}`;
    }
    root.style.backgroundSize = "cover";
    root.style.backgroundPosition = "center";
    // The URL passed safeUrl, which rejects quotes-adjacent control characters and
    // whitespace; it is set as a DOM style property, never spliced into markup.
    root.style.backgroundImage = `url("${picture}")`;
    if (data.incidentDetails) {
      const mark = document.createElement("span");
      mark.className = "level-mark";
      mark.appendChild(createLevelSymbol(data.incidentDetails.alert_level, size * LEVEL_MARK_SYMBOL));
      root.appendChild(mark);
    }
    return root;
  }

  root.style.backgroundColor = color;
  root.style.display = "flex";
  root.style.alignItems = "center";
  root.style.justifyContent = "center";
  root.style.color = symbolColor;
  root.style.fontSize = `${size * 0.5}px`;

  if (data.incidentDetails) {
    root.appendChild(createLevelSymbol(data.incidentDetails.alert_level, size, "pin"));
    return root;
  }

  // Fallback icon name comes from app-owned DOMAIN_ICONS, set as a DOM attribute.
  const icon = document.createElement("ha-icon");
  icon.setAttribute("icon", DOMAIN_ICONS[data.domain]);
  icon.style.setProperty("--mdc-icon-size", `${size * 0.6}px`);
  root.appendChild(icon);
  return root;
}

/**
 * Creates the DOM popup content for an entity marker (#127). Untrusted text
 * (name, state, entity ID) is set with textContent. Numeric telemetry is shown
 * only when it is a finite number.
 */
export function createPopupContent(
  data: EntityMarkerData,
  config?: Parameters<typeof createIncidentPopup>[3],
  locale?: CardLocale,
  serverTimeZone?: string
): HTMLElement {
  if (data.domain === "geo_location" && data.incidentDetails) {
    return createIncidentPopup(data.entityId, data.name, data.incidentDetails, config, locale, serverTimeZone);
  }
  const uniqueId = `popup-${data.entityId.replace(/\./g, "-")}`;

  const article = document.createElement("article");
  article.className = "entity-popup";
  article.setAttribute("role", "dialog");
  article.setAttribute("aria-labelledby", uniqueId);

  const title = createSafeElement("h3", "entity-popup-title", data.name);
  title.id = uniqueId;
  article.appendChild(title);

  // Long entity IDs must wrap inside the popup width (#210).
  const entityIdEl = createSafeElement("small", "entity-popup-id", data.entityId);
  entityIdEl.style.overflowWrap = "anywhere";
  entityIdEl.style.wordBreak = "break-word";
  article.appendChild(entityIdEl);

  const list = document.createElement("dl");
  list.className = "entity-popup-details";

  const addRow = (label: string, value: string, labelClass?: string) => {
    const dt = createSafeElement("dt", labelClass, label);
    const dd = createSafeElement("dd", undefined, value);
    list.appendChild(dt);
    list.appendChild(dd);
  };

  const isFrench = french(locale);
  const state = isFrench ? ({ home: "À la maison", not_home: "Absent", unknown: "Inconnu", unavailable: "Indisponible" } as Record<string, string>)[data.state] ?? data.state
    : ({ home: "Home", not_home: "Away", unknown: "Unknown", unavailable: "Unavailable" } as Record<string, string>)[data.state] ?? data.state;
  addRow(isFrench ? "État" : "State", state, "sr-only");

  const battery = finiteNumber(data.battery);
  if (battery !== undefined) {
    addRow(isFrench ? "Batterie" : "Battery", isFrench ? `${cardNumber(battery, locale)}\u00a0%` : `${cardNumber(battery, locale)}%`);
  }

  const accuracy = finiteNumber(data.gpsAccuracy);
  if (accuracy !== undefined) {
    addRow(isFrench ? "Précision GPS" : "GPS Accuracy", isFrench ? `${cardNumber(accuracy, locale)}\u00a0m` : `${cardNumber(accuracy, locale)}m`);
  }

  article.appendChild(list);
  // View-only map handoff for explicitly selected places (#139). Incidents and
  // other geo_location entities never get it: no warning-area destination.
  if (data.domain === "person" || data.domain === "device_tracker") {
    article.appendChild(createMapHandoff(data.latitude, data.longitude, locale));
  }
  return article;
}

/**
 * Serialises every input that createPopupContent renders, for change detection
 * (#139). `lastUpdated` is the HA state timestamp: no popup renders it (the
 * incident "Source updated" line comes from incidentDetails.updated, which is
 * in the key), so a refresh that changes only it keeps the open popup DOM.
 */
export function popupKey(data: EntityMarkerData, config?: unknown, locale?: unknown, serverTimeZone?: string): string {
  const { lastUpdated: _unrendered, ...rendered } = data;
  void _unrendered;
  return JSON.stringify([rendered, config ?? null, locale ?? null, serverTimeZone ?? null]);
}

/**
 * Replaces popup content. If keyboard focus was inside the old content, it
 * moves to the new content's map-handoff trigger, or the popup root (#139).
 */
export function replacePopupContent(
  layer: { setPopupContent: (content: HTMLElement) => unknown; getPopup?: () => { getContent?: () => unknown } | undefined },
  content: HTMLElement
): void {
  const old = layer.getPopup?.()?.getContent?.();
  const active = (old as HTMLElement | undefined)?.getRootNode?.() as Document | ShadowRoot | undefined;
  const hadFocus = old instanceof HTMLElement && !!active && "activeElement" in active && !!active.activeElement && old.contains(active.activeElement);
  layer.setPopupContent(content);
  if (hadFocus) {
    const target = content.querySelector<HTMLElement>(".map-handoff-trigger") ?? content;
    if (target === content && !content.hasAttribute("tabindex")) content.tabIndex = -1;
    target.focus();
  }
}

/**
 * Manages entity markers on a Leaflet map.
 */
export class EntityMarkerManager {
  private _map: LeafletMap;
  private _markers: Map<string, Marker> = new Map();
  /** Last popup inputs per entity; unchanged inputs keep the open popup DOM (#139). */
  private _popupKeys: Map<string, string> = new Map();
  private _markerSize = 40;
  /** Popup options for the present map size; an open popup is measured again. */
  private _popupPlacement?: ReturnType<typeof popupAutoPanOptions>;
  /** Card config for incident severity colours (#116 Gate 2). */
  private _colorConfig?: Parameters<typeof createIncidentPopup>[3];
  private _locale?: CardLocale;
  private _serverTimeZone?: string;
  /** Wraps a keyboard activation: gets the live opener and the call that opens its popup. */
  public onKeyboardOpen?: (opener: () => HTMLElement | undefined, open: () => void) => void;

  constructor(map: LeafletMap) {
    this._map = map;
  }

  /** Makes one marker that stays hidden until the next zoom check (#357). */
  public addHidden(data: EntityMarkerData): void {
    this._updateOrCreateMarker(data);
    const element = this.elementFor(data.entityId);
    if (!element) return;
    element.classList.add("zoom-hidden");
    removeMarkerFocus(element);
  }

  public elementFor(entityId: string): HTMLElement | undefined {
    return this._markers.get(entityId)?.getElement();
  }

  /**
   * Updates all markers based on current entity data.
   */
  public updateMarkers(
    entities: EntityMarkerData[],
    config?: Parameters<typeof createIncidentPopup>[3],
    locale?: CardLocale,
    serverTimeZone?: string
  ): void {
    this._colorConfig = config;
    this._locale = locale;
    this._serverTimeZone = serverTimeZone;
    // Measured once: every new marker would force a new layout (#357).
    this._popupPlacement = undefined;
    const currentIds = new Set(entities.map((e) => e.entityId));

    // Remove markers for entities that are no longer present
    for (const [entityId, marker] of this._markers) {
      if (!currentIds.has(entityId)) {
        marker.remove();
        this._markers.delete(entityId);
        this._popupKeys.delete(entityId);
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
      existingMarker.setZIndexOffset?.(stackOffset(data));
      // Leaflet re-applies tabindex "0" to the reused icon element; re-apply
      // the zoom state so a hidden marker stays out of the tab order.
      const iconElement = existingMarker.getElement();
      if (iconElement) syncMarkerFocus(iconElement);
      this._decorateOpener(data.entityId, existingMarker, data);
      panOnMarkerFocus(this._map as never, existingMarker as never);

      // Refresh tooltip content as HA registry names can change without changing
      // the entity ID (for example, after a user rename).
      existingMarker.setTooltipContent?.(data.name);

      // Update popup content only when its inputs change, so an unrelated
      // state update does not reset an open map-handoff panel (#139).
      const key = popupKey(data, this._colorConfig, this._locale, this._serverTimeZone);
      if (this._popupKeys.get(data.entityId) !== key) {
        this._popupKeys.set(data.entityId, key);
        replacePopupContent(existingMarker, createPopupContent(data, this._colorConfig, this._locale, this._serverTimeZone));
      }
    } else {
      // Create new marker
      const icon = this._createIcon(data);
      const marker = leaflet().marker(position, { icon, autoPanOnFocus: false, zIndexOffset: stackOffset(data) })
        .bindPopup(createPopupContent(data, this._colorConfig, this._locale, this._serverTimeZone), {
          // Same width cap and minimum as the polygon popup (incident-polygons.ts
          // POPUP_MAX_WIDTH / minWidth), so the marker popup stays inside a 390px map (#202).
          maxWidth: MARKER_POPUP_MAX_WIDTH,
          minWidth: MARKER_POPUP_MIN_WIDTH,
          // Same class as the polygon popup, so the card's scoped popup rules
          // (width, close control) apply to the marker popup too (#202).
          className: "incident-popup-container",
          ...(this._popupPlacement ??= popupAutoPanOptions(this._map)),
        })
        .addTo(this._map);

      // Same post-open control clear as polygon popups (#202).
      marker.on("popupopen", (e: { popup: { getElement?: () => HTMLElement | undefined } }) => {
        localizeLeafletPopupClose(e.popup.getElement?.(), this._locale);
        clearControlColumn(this._map, e.popup);
        refreshPopupCue(e.popup.getElement?.());
        bindHandoffFit(this._map, e.popup.getElement?.());
      });

      // Add tooltip with entity name on hover
      marker.bindTooltip(data.name, {
        permanent: false,
        direction: "top",
        offset: [0, -this._markerSize / 2],
      });

      this._markers.set(data.entityId, marker);
      this._decorateOpener(data.entityId, marker, data);
      panOnMarkerFocus(this._map as never, marker as never);
      marker.on("popupopen", () => marker.getElement()?.setAttribute("aria-expanded", "true"));
      marker.on("popupclose", () => marker.getElement()?.setAttribute("aria-expanded", "false"));
      this._popupKeys.set(data.entityId, popupKey(data, this._colorConfig, this._locale, this._serverTimeZone));
    }
  }

  /**
   * Names a marker as a popup opener and makes Space open it like Enter (#307).
   * Leaflet already opens on Enter and gives the icon tabindex and role button.
   */
  private _decorateOpener(entityId: string, marker: Marker, data: EntityMarkerData): void {
    const el = marker.getElement();
    if (!el) return;
    const isFrench = french(this._locale);
    const level = data.incidentDetails ? alertLevelLabel(data.incidentDetails.alert_level, isFrench) : "";
    const kind = data.incidentDetails ? level : data.domain === "person" ? (isFrench ? "personne" : "person") : data.domain === "device_tracker" ? (isFrench ? "appareil" : "device") : "";
    const action = isFrench ? "afficher les détails" : "show details";
    el.setAttribute("aria-label", [data.name, kind, action].filter(Boolean).join(", "));
    el.setAttribute("aria-haspopup", "dialog");
    el.setAttribute(FOCUS_LABEL_ATTR, `${isFrench ? "Sélection au clavier\u00a0: " : "Keyboard selection: "}${data.name}`);
    el.setAttribute(FOCUS_TOOLTIP_ATTR, data.name);
    if (!el.hasAttribute("aria-expanded")) el.setAttribute("aria-expanded", "false");
    if (el.dataset.keyboardOpener === "1") return;
    el.dataset.keyboardOpener = "1";
    el.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.isComposing || event.target !== el) return;
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      const open = () => { marker.openPopup(); };
      if (this.onKeyboardOpen) this.onKeyboardOpen(() => this._markers.get(entityId)?.getElement(), open);
      else open();
    });
  }

  /**
   * Creates a Leaflet DivIcon for an entity marker.
   */
  private _createIcon(data: EntityMarkerData): DivIcon {
    return leaflet().divIcon({
      className: "entity-marker",
      html: createMarkerIconElement(data, this._markerSize, this._colorConfig),
      iconSize: [this._markerSize, this._markerSize],
      iconAnchor: [this._markerSize / 2, this._markerSize / 2],
      popupAnchor: [0, -this._markerSize / 2],
    });
  }

  /**
   * Gets all current marker positions for bounds calculation.
   */
  public getMarkerPositions(include: (entityId: string) => boolean = () => true): [number, number][] {
    const positions: [number, number][] = [];
    for (const [entityId, marker] of this._markers) {
      if (!include(entityId)) continue;
      const latLng = marker.getLatLng();
      positions.push([latLng.lat, latLng.lng]);
    }
    return positions;
  }

  public changeTarget(id: string): { anchor: HTMLElement; opener: HTMLElement } | undefined {
    const opener = this._markers.get(id)?.getElement();
    return opener && !opener.classList.contains("zoom-hidden") ? { anchor: opener, opener } : undefined;
  }

  /**
   * Opens a marker's popup and focuses its icon (#122). Returns false when no
   * marker exists for the entity (for example, a polygon-only incident).
   */
  public openMarkerPopup(entityId: string): boolean {
    const marker = this._markers.get(entityId);
    if (!marker) return false;
    marker.openPopup();
    marker.getElement()?.focus();
    return true;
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
          restoreMarkerFocus(element);
        } else {
          element.classList.add("zoom-hidden");
          removeMarkerFocus(element);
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
    this._popupKeys.clear();
  }

  /**
   * Cleans up resources.
   */
  public destroy(): void {
    this.clear();
  }
}
