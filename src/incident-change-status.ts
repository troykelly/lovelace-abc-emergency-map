import type { Map as LeafletMap } from "leaflet";
import type { HassEntity } from "home-assistant-js-websocket";
import { pointInGeometry } from "./marker-groups";
import { french, type CardLocale } from "./ha-locale";
import { DEFAULT_ANIMATION_DURATION, type ABCEmergencyMapCardConfig } from "./types";

export type ChangeKind = "new" | "updated";
type Active = { kind: ChangeKind; until: number; name: string };

/** Use source data, not HA write timestamps, distance, or locale. */
export function changeSignature(entity: HassEntity): string {
  const a = entity.attributes;
  return JSON.stringify([a.updated, a.alert_level, a.alert_text, a.headline, a.event_type, a.status,
    a.friendly_name, a.geojson ?? a.geometry, a.latitude, a.longitude]);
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
      ".leaflet-control, .leaflet-popup, .leaflet-tooltip, .entity-marker:not(.zoom-hidden), .group-spot, .incident-keyboard-opener:focus, .leaflet-marker-icon:not(.incident-keyboard-opener):not(.group-target-icon):not(.entity-marker)"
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
        const a = target.anchor.getBoundingClientRect();
        const x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
        if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue;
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
        const areaPositions = [[0, 0], [-24, -24], [24, -24], [-24, 24], [24, 24], [0, -52], [0, 52], [-52, 0], [52, 0]]
          .map(([dx, dy]) => [x + dx - width / 2, y + dy - height / 2]);
        const spot = (target.geometry ? areaPositions : pinPositions).find(([left, top]) => {
          const r = { left, top, right: left + width, bottom: top + height };
          if (left < view.left + gap || top < view.top + gap || r.right > view.right - gap || r.bottom > view.bottom - gap || !clearOf(r, occupied)) return false;
          if (!target.geometry) return true;
          const point = this._map.containerPointToLatLng([left + width / 2 - view.left, top + height / 2 - view.top]);
          return pointInGeometry(point.lat, point.lng, target.geometry);
        });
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
    this._media?.removeEventListener?.("change", this._queue);
    window.clearTimeout(this._expiry);
    if (this._frame !== undefined) window.cancelAnimationFrame(this._frame);
    this._syncDescriptions(new Map());
    this._host.remove();
  }
}
