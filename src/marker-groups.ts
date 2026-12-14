/**
 * Pure rules for optional marker grouping (#134): which items share a place,
 * which point targets collide on screen, and which areas cover a tapped point.
 */

export interface GroupItem {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** True for a warning (geo_location). People and devices are never counted. */
  warning: boolean;
  /** Alert level of a warning; "unknown" when the source gives none. */
  level: string;
}

export interface Place<T extends GroupItem = GroupItem> {
  key: string;
  warning: boolean;
  lat: number;
  lng: number;
  /** Highest level first, then name, then id. */
  items: T[];
}

/** Size of one point target in CSS px (WCAG 2.2 minimum). */
export const TARGET_SIZE = 24;

const RANK: Record<string, number> = { extreme: 4, severe: 3, moderate: 2, minor: 1 };
export const levelRank = (level: string): number => RANK[level] ?? 0;

export function sortItems<T extends GroupItem>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(b.warning) - Number(a.warning) ||
    levelRank(b.level) - levelRank(a.level) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The highest known level, or undefined: unknown is never ranked as a level. */
export function highestKnownLevel(items: GroupItem[]): string | undefined {
  const top = sortItems(items.filter((i) => levelRank(i.level) > 0))[0];
  return top?.level;
}

/** Warnings at identical coordinates share a place; every person or device has its own. */
export function buildPlaces<T extends GroupItem>(items: T[]): Place<T>[] {
  const places = new Map<string, Place<T>>();
  for (const item of sortItems(items)) {
    const key = item.warning ? `${item.lat},${item.lng}` : item.id;
    const place = places.get(key);
    if (place) place.items.push(item);
    else places.set(key, { key, warning: item.warning, lat: item.lat, lng: item.lng, items: [item] });
  }
  return [...places.values()];
}

export interface TargetCluster {
  keys: string[];
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Merges point targets whose squares overlap, repeating until no two do. */
export function clusterTargets(points: Array<{ key: string; x: number; y: number }>, size = TARGET_SIZE): TargetCluster[] {
  const half = size / 2;
  const boxes: TargetCluster[] = points.map((p) => ({ keys: [p.key], left: p.x - half, top: p.y - half, right: p.x + half, bottom: p.y + half }));
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          boxes[i] = { keys: [...a.keys, ...b.keys], left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
          boxes.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return boxes.map((b) => ({ ...b, keys: [...b.keys].sort() }));
}

type Ring = number[][];

function inRing(lat: number, lng: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if ((y1 > lat) !== (y2 > lat) && lng < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** True when a GeoJSON area (with its holes and collections) covers the point. */
export function pointInGeometry(lat: number, lng: number, geometry: unknown): boolean {
  const g = geometry as { type?: string; coordinates?: unknown; geometries?: unknown[]; geometry?: unknown; features?: unknown[] } | undefined;
  const polygon = (rings: Ring[]) => !!rings[0] && inRing(lat, lng, rings[0]) && !rings.slice(1).some((hole) => inRing(lat, lng, hole));
  switch (g?.type) {
    case "Polygon": return polygon(g.coordinates as Ring[]);
    case "MultiPolygon": return (g.coordinates as Ring[][]).some(polygon);
    case "GeometryCollection": return (g.geometries ?? []).some((child) => pointInGeometry(lat, lng, child));
    case "Feature": return pointInGeometry(lat, lng, g.geometry);
    case "FeatureCollection": return (g.features ?? []).some((child) => pointInGeometry(lat, lng, child));
    default: return false;
  }
}
