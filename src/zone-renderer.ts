/**
 * Zone Renderer
 *
 * Handles rendering of Home Assistant zones on the Leaflet map.
 * Zones are displayed as circles with configurable styling.
 */

import { leaflet } from "./card-leaflet";
import type { HomeAssistant } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import type { Map as LeafletMap, Circle, LatLngExpression } from "leaflet";
import type { ZoneData, ABCEmergencyMapCardConfig } from "./types";
import {
  DEFAULT_ZONE_COLOR,
  DEFAULT_ZONE_OPACITY,
  DEFAULT_ZONE_BORDER_OPACITY,
} from "./types";
import { cardNumber, french, type CardLocale } from "./ha-locale";
import { bindHandoffFit, createMapHandoff } from "./map-handoff";
import { replacePopupContent } from "./entity-markers";

/** Default zone radius in meters when not specified */
const DEFAULT_ZONE_RADIUS = 100;

/**
 * Checks if an entity is a zone entity.
 */
export function isZoneEntity(entityId: string): boolean {
  return entityId.startsWith("zone.");
}

/**
 * Extracts zone data from a Home Assistant zone entity.
 */
export function extractZoneData(
  entityId: string,
  entity: HassEntity
): ZoneData | null {
  const attrs = entity.attributes;

  // Zones must have coordinates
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

  return {
    entityId,
    name: attrs.friendly_name || entityId.replace("zone.", ""),
    latitude: lat,
    longitude: lon,
    radius:
      typeof attrs.radius === "number" ? attrs.radius : DEFAULT_ZONE_RADIUS,
    passive: attrs.passive === true,
    icon: attrs.icon as string | undefined,
  };
}

/**
 * Gets all zone entities from Home Assistant state.
 */
export function getAllZones(hass: HomeAssistant, entityIds?: Iterable<string>): ZoneData[] {
  const zones: ZoneData[] = [];

  for (const entityId of entityIds ?? Object.keys(hass.states).filter(isZoneEntity)) {
    if (!isZoneEntity(entityId)) continue;

    const entity = hass.states[entityId];
    const zoneData = extractZoneData(entityId, entity);

    if (zoneData) {
      zones.push(zoneData);
    }
  }

  return zones;
}

/**
 * Creates popup content for a zone.
 */
export function createZonePopup(zone: ZoneData, locale?: CardLocale): HTMLElement {
  // Untrusted name and entity ID are set with textContent, never as markup (#127).
  const root = document.createElement("div");
  root.className = "zone-popup";

  const name = document.createElement("strong");
  name.textContent = zone.name;
  root.appendChild(name);

  root.appendChild(document.createElement("br"));
  const id = document.createElement("small");
  id.textContent = zone.entityId;
  root.appendChild(id);

  root.appendChild(document.createElement("br"));
  const isFrench = french(locale);
  root.appendChild(document.createTextNode(`${isFrench ? "Rayon\u00a0:" : "Radius:"} ${cardNumber(zone.radius, locale)}${isFrench ? "\u00a0m" : "m"}`));

  if (zone.passive) {
    root.appendChild(document.createElement("br"));
    const passive = document.createElement("em");
    passive.textContent = isFrench ? "Zone passive" : "Passive zone";
    root.appendChild(passive);
  }

  // View-only map handoff (#139). Invalid coordinates give a reason, no link.
  root.appendChild(createMapHandoff(zone.latitude, zone.longitude, locale));

  return root;
}

/**
 * Manages zone rendering on a Leaflet map.
 */
export class ZoneManager {
  private _map: LeafletMap;
  private _circles: Map<string, Circle> = new Map();
  private _popupKeys: Map<string, string> = new Map();
  private _config: ABCEmergencyMapCardConfig;
  private _locale?: CardLocale;

  constructor(map: LeafletMap, config: ABCEmergencyMapCardConfig, locale?: CardLocale) {
    this._map = map;
    this._config = config;
    this._locale = locale;
  }

  /**
   * Updates locale-specific popup labels without replacing the map layers.
   */
  public updateLocale(locale?: CardLocale): void {
    this._locale = locale;
  }

  /**
   * Updates the configuration.
   */
  public updateConfig(config: ABCEmergencyMapCardConfig): void {
    this._config = config;
  }

  /**
   * Updates all zone circles based on current zone data.
   */
  public updateZones(zones: ZoneData[]): void {
    // If zones are disabled, clear all and return
    if (this._config.show_zones === false) {
      this.clear();
      return;
    }

    const currentIds = new Set(zones.map((z) => z.entityId));

    // Remove circles for zones that no longer exist
    for (const [entityId, circle] of this._circles) {
      if (!currentIds.has(entityId)) {
        circle.remove();
        this._circles.delete(entityId);
        this._popupKeys.delete(entityId);
      }
    }

    // Update or create circles for each zone
    for (const zone of zones) {
      this._updateOrCreateCircle(zone);
    }
  }

  /**
   * Updates an existing circle or creates a new one.
   */
  private _updateOrCreateCircle(zone: ZoneData): void {
    const center: LatLngExpression = [zone.latitude, zone.longitude];
    const existingCircle = this._circles.get(zone.entityId);

    const fillColor = this._config.zone_color ?? DEFAULT_ZONE_COLOR;
    const fillOpacity = this._config.zone_opacity ?? DEFAULT_ZONE_OPACITY;
    const borderOpacity =
      this._config.zone_border_opacity ?? DEFAULT_ZONE_BORDER_OPACITY;

    const style = {
      color: fillColor,
      fillColor: fillColor,
      fillOpacity: fillOpacity,
      weight: 2,
      opacity: borderOpacity,
      dashArray: zone.passive ? "5, 5" : undefined,
    };

    if (existingCircle) {
      // Update existing circle
      existingCircle.setLatLng(center);
      existingCircle.setRadius(zone.radius);
      existingCircle.setStyle(style);
      // Keep the open popup DOM when nothing shown changed (#139).
      const key = JSON.stringify([zone, this._locale ?? null]);
      if (this._popupKeys.get(zone.entityId) !== key) {
        this._popupKeys.set(zone.entityId, key);
        replacePopupContent(existingCircle, createZonePopup(zone, this._locale));
      }
    } else {
      // Create new circle
      const circle = leaflet().circle(center, {
        radius: zone.radius,
        ...style,
      })
        .bindPopup(createZonePopup(zone, this._locale))
        .bindTooltip(zone.name, {
          permanent: false,
          direction: "center",
        })
        .addTo(this._map);

      // Keep the expanded map-handoff panel inside the map (#139).
      circle.on?.("popupopen", (e: { popup: { getElement?: () => HTMLElement | undefined } }) =>
        bindHandoffFit(this._map, e.popup.getElement?.())
      );

      this._circles.set(zone.entityId, circle);
      this._popupKeys.set(zone.entityId, JSON.stringify([zone, this._locale ?? null]));
    }
  }

  /**
   * Gets all zone positions for bounds calculation.
   */
  public getZonePositions(): [number, number][] {
    const positions: [number, number][] = [];
    for (const circle of this._circles.values()) {
      const latLng = circle.getLatLng();
      positions.push([latLng.lat, latLng.lng]);
    }
    return positions;
  }

  /**
   * Gets the number of rendered zones.
   */
  public get zoneCount(): number {
    return this._circles.size;
  }

  /**
   * Removes all zone circles from the map.
   */
  public clear(): void {
    for (const circle of this._circles.values()) {
      circle.remove();
    }
    this._circles.clear();
    this._popupKeys.clear();
  }

  /**
   * Cleans up resources.
   */
  public destroy(): void {
    this.clear();
  }
}
