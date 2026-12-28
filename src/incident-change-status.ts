import type { Map as LeafletMap } from "leaflet";
import type { HassEntity } from "home-assistant-js-websocket";
import { extractIncidentDetails } from "./incident-popup";
import { effectivePolygon } from "./geometry-utils";
import { french, type CardLocale } from "./ha-locale";
import { DEFAULT_ANIMATION_DURATION, type ABCEmergencyMapCardConfig } from "./types";

export type ChangeKind = "new" | "updated";
type Active = { kind: ChangeKind; until: number; name: string };

/** Use source data, not HA write timestamps, distance, or locale. */
export function changeSignature(entity: HassEntity): string {
  const a = entity.attributes;
  const { agency, external_link } = extractIncidentDetails(entity);
  const area = effectivePolygon(a);
  return JSON.stringify([a.updated, a.alert_level, a.alert_text, a.headline, a.event_type, a.status,
    agency, external_link, a.friendly_name, area?.type, area?.coordinates, a.latitude, a.longitude]);
}

export class IncidentChangeTracker {
  private _previous?: Map<string, string>;
  public readonly active = new Map<string, Active>();

  public update(incidents: Iterable<HassEntity>, now: number, duration: number): void {
    this.expire(now);
    const next = new Map<string, string>();
    for (const entity of incidents) {
      const id = entity.entity_id;
      const signature = changeSignature(entity);
      next.set(id, signature);
      const previous = this._previous?.get(id);
      if (this._previous && previous !== signature && duration > 0) {
        const name = entity.attributes.headline || entity.attributes.friendly_name || id;
        this.active.set(id, { kind: previous === undefined ? "new" : "updated", until: now + duration, name: String(name) });
      }
    }
    for (const id of this.active.keys()) if (!next.has(id)) this.active.delete(id);
    this._previous = next;
  }

  public expire(now: number): void {
    for (const [id, change] of this.active) if (change.until <= now) this.active.delete(id);
  }
}

type Rect = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
export function clearOf(rect: Rect, occupied: Rect[]): boolean {
  return !occupied.some((o) => rect.right + 3 > o.left && rect.left - 3 < o.right &&
    rect.bottom + 3 > o.top && rect.top - 3 < o.bottom);
}

/** Scan each visible component separately. Even/odd crossings exclude holes,
 * including when the viewport clips away the opener and both ring edges.
 * Never use a truncated ring: on budget exhaustion keep the accessible cue. */
export function visibleInterior(geometry: unknown, view: Rect, project: (lat: number, lng: number) => { x: number; y: number },
  fits: (x: number, y: number) => boolean): [number, number] | undefined {
  type Polygon = number[][][];
  const g = geometry as { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };
  const polygons = g.type === "MultiPolygon" ? g.coordinates : g.type === "Polygon" ? [g.coordinates] : [];
  let vertices = 8192, attempts = 64;
  for (const polygon of polygons.slice(0, 32)) {
    let top = Infinity, bottom = -Infinity;
    const rings = [];
    for (const ring of polygon) {
      vertices -= ring.length + 1;
      if (vertices < 0) return;
      const points = ring.map(([lng, lat]) => project(lat, lng));
      rings.push(points);
      if (rings.length === 1) for (const p of points) {
        top = Math.min(top, p.y);
        bottom = Math.max(bottom, p.y);
      }
    }
    top = Math.max(top, view.top);
    bottom = Math.min(bottom, view.bottom);
    if (top >= bottom) continue;
    // A central 44px area button leaves only 23px above and below on a
    // 90px island. Keep the cue's centre inside, clear of the button.
    for (const fraction of [0.5, 0.25, 0.75, 0.125, 0.875, 0.05, 0.95]) {
      const y = top + fraction * (bottom - top);
      const crossings: number[] = [];
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[j], b = ring[i];
          if ((a.y > y) !== (b.y > y)) crossings.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
        }
      }
      crossings.sort((a, b) => a - b);
      for (let i = 1; i < crossings.length; i += 2) {
        const left = Math.max(view.left, crossings[i - 1]), right = Math.min(view.right, crossings[i]);
        if (left >= right) continue;
        for (const f of [0.5, 0.25, 0.75]) {
          const x = left + (right - left) * f;
          if (fits(x, y)) return [x, y];
          if (--attempts === 0) return;
        }
      }
    }
  }
}

export interface ChangeTarget {
  anchor: HTMLElement;
  opener: HTMLElement;
  geometry?: unknown;
}

const statusText = (kind: ChangeKind, fr: boolean) => kind === "new"
  ? fr ? "Nouveau" : "New"
  : fr ? "Mis à jour" : "Updated";
let nextDescription = 0;

/** The overlay cannot intercept pointer events or take focus. Hidden visual cues keep their accessible descriptions. */
export class IncidentChangeStatus {
  private readonly _tracker = new IncidentChangeTracker();
  private readonly _host = document.createElement("div");
  private readonly _media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private readonly _described = new Map<HTMLElement, string>();
  private _locale?: CardLocale;
  private _animationsOff = false;
  private _expiry?: number;
  private _frame?: number;

  constructor(private readonly _map: LeafletMap, private readonly _container: HTMLElement, private readonly _targets: (id: string) => ChangeTarget[]) {
    this._host.className = "incident-change-overlay";
    _container.appendChild(this._host);
    _map.on("move zoom resize popupopen popupclose", this._queue);
    _container.addEventListener("focusin", this._queue);
    _container.addEventListener("focusout", this._queue);
    _container.addEventListener("abc-area-level-layout", this._queue);
    this._media?.addEventListener?.("change", this._queue);
  }

  public update(incidents: Iterable<HassEntity>, config: ABCEmergencyMapCardConfig, locale?: CardLocale): void {
    this._locale = locale;
    this._animationsOff = config.animations_enabled === false;
    const duration = config.animation_duration ?? DEFAULT_ANIMATION_DURATION;
    this._tracker.update(incidents, Date.now(), Number.isFinite(duration) ? duration : DEFAULT_ANIMATION_DURATION);
    this._scheduleExpiry();
    this._queue();
  }

  private _scheduleExpiry(): void {
    window.clearTimeout(this._expiry);
    let until = Infinity;
    for (const change of this._tracker.active.values()) until = Math.min(until, change.until);
    if (until < Infinity) this._expiry = window.setTimeout(() => {
      this._tracker.expire(Date.now());
      this._scheduleExpiry();
      this._queue();
    }, Math.min(2147483647, Math.max(0, until - Date.now())));
  }

  private readonly _queue = (): void => {
    if (this._frame !== undefined || (!this._tracker.active.size && !this._host.firstChild)) return;
    this._frame = window.requestAnimationFrame(() => {
      this._frame = undefined;
      this._draw();
    });
  };

  private _syncDescriptions(next: Map<HTMLElement, Set<string>>): void {
    for (const [opener, id] of this._described) {
      if (next.has(opener)) continue;
      const remaining = (opener.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((s) => s && s !== id);
      if (remaining.length) opener.setAttribute("aria-describedby", remaining.join(" "));
      else opener.removeAttribute("aria-describedby");
      this._host.querySelector(`#${id}`)?.remove();
      this._described.delete(opener);
    }
    for (const [opener, labels] of next) {
      const existing = this._described.get(opener);
      const text = [...labels].join("; ");
      const oldDescription = existing && this._host.querySelector(`#${existing}`);
      if (oldDescription) {
        if (oldDescription.textContent !== text) oldDescription.textContent = text;
        continue;
      }
      const description = document.createElement("span");
      description.id = `incident-change-description-${++nextDescription}`;
      description.hidden = true;
      description.textContent = text;
      this._host.append(description);
      const old = opener.getAttribute("aria-describedby");
      opener.setAttribute("aria-describedby", old ? `${old} ${description.id}` : description.id);
      this._described.set(opener, description.id);
    }
  }

  private _draw(): void {
    for (const chip of this._host.querySelectorAll(".incident-change-chip")) chip.remove();
    this._tracker.expire(Date.now());
    if (!(this._animationsOff || this._media?.matches) || !this._tracker.active.size) {
      this._syncDescriptions(new Map());
      return;
    }
    const container = this._container;
    const view = container.getBoundingClientRect();
    const occupied: Rect[] = Array.from(container.querySelectorAll<HTMLElement>(
      ".leaflet-control, .leaflet-popup, .leaflet-tooltip, .entity-marker:not(.zoom-hidden), .group-spot, .area-level-badge, .incident-keyboard-opener:focus, .leaflet-marker-icon:not(.incident-keyboard-opener):not(.group-target-icon):not(.entity-marker)"
    ), (el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    const descriptions = new Map<HTMLElement, Set<string>>();
    for (const [id, change] of this._tracker.active) {
      const fr = french(this._locale);
      const label = statusText(change.kind, fr);
      for (const target of this._targets(id)) {
        if (!target.anchor.isConnected) continue;
        let labels = descriptions.get(target.opener);
        if (!labels) descriptions.set(target.opener, labels = new Set());
        labels.add(`${change.name}: ${label}`);
        if (target.geometry) {
          const badge = container.querySelector<HTMLElement>(`.area-level-badge[data-area-level="${CSS.escape(id)}"]`);
          if (badge) descriptions.set(badge, labels);
        }
        const a = target.anchor.getBoundingClientRect();
        const x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
        if (!target.geometry && (x < view.left || x > view.right || y < view.top || y > view.bottom)) continue;
        const chip = document.createElement("span");
        chip.className = "incident-change-chip";
        chip.dataset.change = change.kind;
        chip.setAttribute("aria-hidden", "true");
        chip.textContent = `${change.kind === "new" ? "+" : "↻"} ${label}`;
        this._host.append(chip);
        const { width, height } = chip.getBoundingClientRect();
        const gap = 4;
        const pinPositions = [[a.right - 3, a.top - height - gap], [a.left - width + 3, a.top - height - gap],
          [x - width / 2, a.bottom + gap], [x - width / 2, a.top - height - gap]];
        const fits = (left: number, top: number) => {
          const r = { left, top, right: left + width, bottom: top + height };
          return left >= view.left + gap && top >= view.top + gap && r.right <= view.right - gap && r.bottom <= view.bottom - gap && clearOf(r, occupied);
        };
        let spot = target.geometry ? undefined : pinPositions.find(([left, top]) => fits(left, top));
        if (target.geometry) {
          const interior = visibleInterior(target.geometry, view, (lat, lng) => {
            const p = this._map.latLngToContainerPoint([lat, lng]);
            return { x: p.x + view.left, y: p.y + view.top };
          }, (cx, cy) => fits(cx - width / 2, cy - height / 2));
          if (interior) spot = [interior[0] - width / 2, interior[1] - height / 2];
        }
        if (spot) {
          const [left, top] = spot;
          Object.assign(chip.style, { left: `${left - view.left}px`, top: `${top - view.top}px` });
          occupied.push({ left, top, right: left + width, bottom: top + height });
        } else chip.remove();
      }
    }
    this._syncDescriptions(descriptions);
  }

  public destroy(): void {
    this._map.off("move zoom resize popupopen popupclose", this._queue);
    this._container.removeEventListener("focusin", this._queue);
    this._container.removeEventListener("focusout", this._queue);
    this._container.removeEventListener("abc-area-level-layout", this._queue);
    this._media?.removeEventListener?.("change", this._queue);
    window.clearTimeout(this._expiry);
    if (this._frame !== undefined) window.cancelAnimationFrame(this._frame);
    this._syncDescriptions(new Map());
    this._host.remove();
  }
}
