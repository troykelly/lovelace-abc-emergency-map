/**
 * History Trails Manager
 *
 * Fetches entity location history from Home Assistant and renders
 * polyline trails on the Leaflet map with age-based gradient coloring.
 */

import { leaflet } from "./card-leaflet";
import type { HomeAssistant } from "custom-card-helpers";
import type { Map as LeafletMap, Polyline, LatLngExpression } from "leaflet";
import type {
  ABCEmergencyMapCardConfig,
  HistoryPoint,
  EntityHistoryData,
  MarkerEntityDomain,
} from "./types";
import {
  DEFAULT_SHOW_HISTORY,
  DEFAULT_HISTORY_LINE_WEIGHT,
  DEFAULT_HOURS_TO_SHOW,
  DOMAIN_COLORS,
} from "./types";
import { getDomain, isLocationDomain } from "./entity-markers";

/** Minimum time between history request batches (ms) */
const FETCH_DEBOUNCE_MS = 5000;

/**
 * Maximum entity IDs sent in one `history/history_during_period` request.
 * The API accepts an `entity_ids` array; batching bounds the payload size
 * while keeping request count at ceil(trackers / HISTORY_BATCH_SIZE).
 */
export const HISTORY_BATCH_SIZE = 10;

/**
 * How long an unchanged selection reuses fetched history before it is
 * refetched. Unrelated hass state churn never triggers a request before this.
 */
export const HISTORY_REFRESH_MS = 60000;

/** Maximum gap in minutes before breaking the trail */
export const MAX_GAP_MINUTES = 30;

/** Number of segments for gradient effect */
const GRADIENT_SEGMENTS = 10;

/** Compact recorder attributes returned in Home Assistant history rows. */
interface CompactHistoryAttributes {
  latitude?: unknown;
  longitude?: unknown;
  [key: string]: unknown;
}

interface CompactHistoryRow {
  lu?: number;
  a?: CompactHistoryAttributes;
  /** Keep compatibility with expanded responses. */
  last_changed?: string;
  last_updated?: string;
  attributes?: CompactHistoryAttributes;
}

/** Decode compact recorder rows; `lu` is a Unix timestamp in seconds. */
export function decodeHistoryRows(rows: unknown): HistoryPoint[] {
  if (!Array.isArray(rows)) return [];
  const points: HistoryPoint[] = [];
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as CompactHistoryRow;
    const attributes = row.a ?? row.attributes;
    const latitude = attributes?.latitude;
    const longitude = attributes?.longitude;
    const timestamp =
      typeof row.lu === "number"
        ? new Date(row.lu * 1000)
        : new Date(row.last_changed ?? row.last_updated ?? "");
    if (
      typeof latitude === "number" &&
      Number.isFinite(latitude) &&
      typeof longitude === "number" &&
      Number.isFinite(longitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180 &&
      Number.isFinite(timestamp.getTime())
    ) {
      points.push({ timestamp, latitude, longitude });
    }
  }
  return points.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
}

/**
 * Fetches history for a batch of entities in one WebSocket request.
 * Returns decoded points keyed by entity ID; a failed request yields no points.
 */
async function fetchHistoryBatch(
  hass: HomeAssistant,
  entityIds: string[],
  hoursToShow: number
): Promise<Map<string, HistoryPoint[]>> {
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - hoursToShow * 60 * 60 * 1000);
  const result = new Map<string, HistoryPoint[]>();

  try {
    const history = await hass.callWS<Record<string, unknown[]>>({
      type: "history/history_during_period",
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      entity_ids: entityIds,
      minimal_response: false,
      significant_changes_only: false,
    });

    for (const entityId of entityIds) {
      result.set(entityId, decodeHistoryRows(history?.[entityId]));
    }
  } catch (error) {
    console.warn(`Failed to fetch history for ${entityIds.join(", ")}:`, error);
  }
  return result;
}

/**
 * Splits points into segments based on time gaps.
 * This prevents drawing lines across large gaps in data.
 */
export function splitByGaps(
  points: HistoryPoint[],
  maxGapMinutes: number
): HistoryPoint[][] {
  if (points.length === 0) return [];

  const segments: HistoryPoint[][] = [];
  let currentSegment: HistoryPoint[] = [points[0]];

  for (let i = 1; i < points.length; i++) {
    const gap =
      (points[i].timestamp.getTime() - points[i - 1].timestamp.getTime()) /
      (1000 * 60);

    if (gap > maxGapMinutes) {
      // Start a new segment
      if (currentSegment.length > 1) {
        segments.push(currentSegment);
      }
      currentSegment = [points[i]];
    } else {
      currentSegment.push(points[i]);
    }
  }

  // Add the last segment
  if (currentSegment.length > 1) {
    segments.push(currentSegment);
  }

  return segments;
}

/**
 * Calculates opacity based on age of the point.
 * Newer points are more opaque, older points are more transparent.
 */
function calculateOpacity(
  timestamp: Date,
  startTime: Date,
  endTime: Date
): number {
  const totalRange = endTime.getTime() - startTime.getTime();
  if (totalRange === 0) return 1;

  const age = endTime.getTime() - timestamp.getTime();
  const ageRatio = age / totalRange;

  // Opacity ranges from 0.2 (oldest) to 0.8 (newest)
  return 0.8 - ageRatio * 0.6;
}

/**
 * Creates gradient polyline segments for a trail.
 */
function createGradientPolylines(
  map: LeafletMap,
  points: HistoryPoint[],
  color: string,
  weight: number,
  hoursToShow: number
): Polyline[] {
  if (points.length < 2) return [];

  const polylines: Polyline[] = [];
  const endTime = new Date();
  const startTime = new Date(endTime.getTime() - hoursToShow * 60 * 60 * 1000);

  // Create segments with varying opacity
  const segmentSize = Math.max(1, Math.floor(points.length / GRADIENT_SEGMENTS));

  for (let i = 0; i < points.length - 1; i += segmentSize) {
    const segmentEnd = Math.min(i + segmentSize + 1, points.length);
    const segmentPoints = points.slice(i, segmentEnd);

    if (segmentPoints.length < 2) continue;

    const midPoint = segmentPoints[Math.floor(segmentPoints.length / 2)];
    const opacity = calculateOpacity(midPoint.timestamp, startTime, endTime);

    const latlngs: LatLngExpression[] = segmentPoints.map((p) => [
      p.latitude,
      p.longitude,
    ]);

    const polyline = leaflet().polyline(latlngs, {
      color: color,
      weight: weight,
      opacity: opacity,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(map);

    polylines.push(polyline);
  }

  return polylines;
}

/**
 * Manages entity history trails on a Leaflet map.
 *
 * Every fetch runs under a generation token. Clearing, disabling, detaching or
 * changing the selection bumps the generation, so a late response from an
 * earlier generation is discarded instead of creating layers or cache entries.
 */
export class HistoryTrailManager {
  private _map: LeafletMap;
  private _config: ABCEmergencyMapCardConfig;
  private _polylines: Map<string, Polyline[]> = new Map();
  private _lastFetch = 0;
  private _fetchTimeout?: number;
  private _cachedHistory: Map<string, EntityHistoryData> = new Map();
  /** Incremented to invalidate in-flight fetches. */
  private _generation = 0;
  /** Selection + window signature of the committed fetch. */
  private _signature?: string;
  /** Completion time of the committed fetch; undefined while in flight. */
  private _fetchedAt?: number;
  /** Latest arguments, so a deferred retry never uses stale ones. */
  private _pendingHass?: HomeAssistant;
  private _pendingEntityIds: string[] = [];

  constructor(map: LeafletMap, config: ABCEmergencyMapCardConfig) {
    this._map = map;
    this._config = config;
  }

  /**
   * Updates the configuration.
   */
  public updateConfig(config: ABCEmergencyMapCardConfig): void {
    this._config = config;
  }

  /**
   * Updates history trails for the given entities.
   */
  public async updateTrails(
    hass: HomeAssistant,
    entityIds: string[]
  ): Promise<void> {
    this._pendingHass = hass;
    this._pendingEntityIds = entityIds;

    // Check if history is enabled
    const showHistory = this._config.show_history ?? DEFAULT_SHOW_HISTORY;
    if (!showHistory) {
      this.clear();
      return;
    }

    // Determine which entities to show history for
    const historyEntities = this._config.history_entities ?? entityIds;
    const entitiesToShow = [
      ...new Set(
        historyEntities.filter((id) => {
          const domain = getDomain(id);
          return isLocationDomain(domain);
        })
      ),
    ];
    const hoursToShow = this._config.hours_to_show ?? DEFAULT_HOURS_TO_SHOW;
    const signature = `${hoursToShow}|${[...entitiesToShow].sort().join(",")}`;

    // Unrelated state churn: an unchanged selection reuses its fetch.
    const now = Date.now();
    if (signature === this._signature) {
      if (this._fetchedAt === undefined) return; // same selection in flight
      if (now - this._fetchedAt < HISTORY_REFRESH_MS) return;
    }

    // Debounce fetch starts; the deferred call reads the latest arguments.
    if (now - this._lastFetch < FETCH_DEBOUNCE_MS) {
      // A pending selection change makes any in-flight response stale now,
      // not when the deferred fetch commits.
      if (signature !== this._signature) {
        this._generation++;
        this._signature = undefined;
        this._fetchedAt = undefined;
      }
      if (this._fetchTimeout === undefined) {
        this._fetchTimeout = window.setTimeout(() => {
          this._fetchTimeout = undefined;
          if (this._pendingHass) {
            void this.updateTrails(this._pendingHass, this._pendingEntityIds);
          }
        }, FETCH_DEBOUNCE_MS);
      }
      return;
    }
    this._lastFetch = now;

    // Clear scheduled fetch
    if (this._fetchTimeout) {
      window.clearTimeout(this._fetchTimeout);
      this._fetchTimeout = undefined;
    }

    // Commit to this selection: earlier in-flight results are now stale.
    const generation = ++this._generation;
    this._signature = signature;
    this._fetchedAt = undefined;

    const weight = this._config.history_line_weight ?? DEFAULT_HISTORY_LINE_WEIGHT;

    // Remove trails and cached positions for entities no longer shown
    const currentIds = new Set(entitiesToShow);
    for (const entityId of [
      ...this._polylines.keys(),
      ...this._cachedHistory.keys(),
    ]) {
      if (!currentIds.has(entityId)) {
        this._removeTrail(entityId);
      }
    }

    // Fetch in bounded batches, one request at a time
    for (let i = 0; i < entitiesToShow.length; i += HISTORY_BATCH_SIZE) {
      const batch = entitiesToShow.slice(i, i + HISTORY_BATCH_SIZE);
      const historyById = await fetchHistoryBatch(hass, batch, hoursToShow);
      if (generation !== this._generation) return;

      for (const entityId of batch) {
        const domain = getDomain(entityId) as MarkerEntityDomain;
        const color = DOMAIN_COLORS[domain] || "#888888";
        const points = historyById.get(entityId) ?? [];

        if (points.length < 2) {
          this._removeTrail(entityId);
          continue;
        }

        // Remove existing polylines (and any cache) before caching fresh data
        this._removeTrail(entityId);
        this._cachedHistory.set(entityId, { entityId, color, points });

        // Split by gaps and render
        const segments = splitByGaps(points, MAX_GAP_MINUTES);

        const polylines: Polyline[] = [];
        for (const segment of segments) {
          const segmentPolylines = createGradientPolylines(
            this._map,
            segment,
            color,
            weight,
            hoursToShow
          );
          polylines.push(...segmentPolylines);
        }

        this._polylines.set(entityId, polylines);
      }
    }

    if (generation === this._generation) {
      this._fetchedAt = Date.now();
    }
  }

  /**
   * Removes a trail for a specific entity, including its cached positions.
   */
  private _removeTrail(entityId: string): void {
    const polylines = this._polylines.get(entityId);
    if (polylines) {
      for (const polyline of polylines) {
        polyline.remove();
      }
      this._polylines.delete(entityId);
    }
    this._cachedHistory.delete(entityId);
  }

  /**
   * Gets all trail positions for bounds calculation.
   */
  public getTrailPositions(): [number, number][] {
    const positions: [number, number][] = [];
    for (const history of this._cachedHistory.values()) {
      for (const point of history.points) {
        positions.push([point.latitude, point.longitude]);
      }
    }
    return positions;
  }

  /**
   * Gets the number of active trails.
   */
  public get trailCount(): number {
    return this._polylines.size;
  }

  /**
   * Removes all trails from the map and invalidates in-flight fetches.
   */
  public clear(): void {
    this._generation++;
    this._signature = undefined;
    this._fetchedAt = undefined;
    if (this._fetchTimeout) {
      window.clearTimeout(this._fetchTimeout);
      this._fetchTimeout = undefined;
    }
    for (const entityId of [...this._polylines.keys()]) {
      this._removeTrail(entityId);
    }
    this._polylines.clear();
    this._cachedHistory.clear();
  }

  /**
   * Cleans up resources. Late history responses are discarded.
   */
  public destroy(): void {
    this._pendingHass = undefined;
    this._pendingEntityIds = [];
    this.clear();
  }
}
