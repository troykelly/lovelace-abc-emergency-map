/**
 * Optional grouped view of point markers (#134, `group_markers`).
 *
 * Entity markers are replaced by true-position point targets on the map and
 * linked text controls above (warnings) and below (people, devices) the map.
 * Choices and details open in a panel under the map. Nothing here moves the
 * camera, so closing the panel returns to the same map view.
 */

import { composing, HANDOFF_RESIZE_EVENT, updateMapHandoff } from "./map-handoff";
import { leaflet } from "./card-leaflet";
import type { GeoJSON as LeafletGeoJSON, Map as LeafletMap, Marker, Polyline } from "leaflet";
import { alertLevelLabel } from "./incident-popup";
import { french, type CardLocale } from "./ha-locale";
import { createPopupContent, popupKey } from "./entity-markers";
import { buildPlaces, clusterTargets, highestKnownLevel, levelRank, sortItems, TARGET_SIZE, type GroupItem, type Place, type TargetCluster } from "./marker-groups";
import { readableOn } from "./contrast";
import { createLevelSymbol } from "./level-symbol";
import { getAlertColor, getSeverityColor, type ABCEmergencyMapCardConfig, type EntityMarkerData } from "./types";

export type GroupedEntity = GroupItem & { data: EntityMarkerData };

export interface GroupingHost {
  onActiveItem?: (id?: string) => void;
  map: LeafletMap;
  root: ShadowRoot;
  /** Drawn warning area of an incident, if any. */
  geometry: (id: string) => unknown;
  /** Keyboard opener of a drawn warning area, for focus return. */
  polygonOpener: (id: string) => HTMLElement | undefined;
  announce: (message: string) => void;
}

interface Context {
  config: ABCEmergencyMapCardConfig;
  locale?: CardLocale;
  timeZone?: string;
  /** Entity ids that pass the card's marker filters (areas can replace markers). */
  markers: ReadonlySet<string>;
}

type View =
  | { kind: "choose"; keys: string[]; more?: boolean }
  | { kind: "areas"; ids: string[] }
  | { kind: "place"; key: string }
  | { kind: "item"; id: string };

type Origin = () => HTMLElement | undefined;

interface Row {
  f: string;
  level: string;
  title: string;
  lines: string[];
  go: View;
  ids: string[];
}

const NEAR_METRES = 500;

/** A panel row and its list order, kept to recover focus when the row goes. */
interface RowFocus {
  f: string;
  rows: Array<{ f: string; role: string }>;
}

/** Height of a focus outline and its offset, outside the focused box. */
const FOCUS_RING = 6;

export class MarkerGrouping {
  private _items: GroupedEntity[] = [];
  private _places: Place<GroupedEntity>[] = [];
  private _context: Context = { config: {} as ABCEmergencyMapCardConfig, markers: new Set() };
  private _letters = new Map<string, string>();
  private _rail = new Map<string, HTMLButtonElement>();
  private _targets = new Map<string, { marker: Marker; button: HTMLButtonElement }>();
  private _clusters: TargetCluster[] = [];
  private _hidden: string[] = [];
  private _links: Polyline[] = [];
  private _rings: LeafletGeoJSON[] = [];
  private _hot?: { ids: string[]; keys: string[] };
  private _view?: View;
  private _stack: Array<{ view: View } & RowFocus> = [];
  private _origin?: Origin;
  private _signature?: string;
  private _panelView = "";
  private _panelContext = "";
  private _panelSignature = "";
  private _markersVisible = true;
  private _fr = false;
  private _pending?: ReturnType<MarkerGrouping["_focusState"]>;
  private _resume?: RowFocus;
  private readonly _onMove = () => this._layout();
  private readonly _onKey = (event: Event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "Escape" || e.defaultPrevented || composing(e) || !this._view) return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
  };

  constructor(private readonly _host: GroupingHost) {
    const { map, root } = _host;
    for (const [name, z] of [["abcGroupLinks", "390"], ["abcGroupHighlight", "450"]]) {
      const pane = map.getPane(name) ?? map.createPane(name);
      pane.style.zIndex = z;
      pane.style.pointerEvents = "none";
    }
    map.on("zoomend moveend resize", this._onMove);
    root.addEventListener("keydown", this._onKey);
    root.addEventListener(HANDOFF_RESIZE_EVENT, this._onHandoffResize);
  }

  /** Records focus before warning areas are redrawn, which can remove the focused one. */
  public captureFocus(): void {
    this._pending = this._focusState();
  }

  public update(entities: EntityMarkerData[], context: Context): void {
    const before = this._pending ?? this._focusState();
    this._pending = undefined;
    this._resume = undefined;
    this._context = context;
    this._fr = french(context.locale);
    const items: GroupedEntity[] = entities.map((data) => ({
      id: data.entityId,
      name: data.name,
      lat: data.latitude,
      lng: data.longitude,
      warning: data.domain === "geo_location",
      level: data.domain === "geo_location" ? data.incidentDetails?.alert_level ?? "unknown" : "unknown",
      data,
    }));
    const removed = this._items.filter((old) => !items.some((i) => i.id === old.id));
    this._items = items;
    this._places = buildPlaces(items);
    const signature = items.map((i) => `${i.id}:${i.level}`).sort().join("|");
    let closed = false;
    if (this._view) closed = !this._repairView();
    this._layout();
    this._drawPanel();
    this._restoreFocus(before);
    // One announcement for each real change of the set; never on a plain refresh.
    if (this._signature !== undefined && this._signature !== signature) this._announce(removed, closed);
    this._signature = signature;
  }

  /** Opens one incident or entity, for example from an incident list row. */
  public openItem(id: string, origin: Origin): boolean {
    if (!this._items.some((i) => i.id === id)) return false;
    this._open({ kind: "item", id }, origin);
    return true;
  }

  /** A warning area was activated: every area that covers the point stays reachable. */
  public openAreas(ids: string[], origin: Origin): void {
    const known = sortItems(this._items.filter((i) => ids.includes(i.id))).map((i) => i.id);
    if (known.length > 1) this._open({ kind: "areas", ids: known }, origin);
    else if (known.length === 1) this._open({ kind: "item", id: known[0] }, origin);
  }

  public highlightArea(id: string | undefined): void {
    this._hot = id ? { ids: [id], keys: [] } : undefined;
    this._paint();
  }

  /** The controls below the map moved without a change of the map: draw the connectors again. */
  public refreshConnectors(): void {
    this._paint();
  }

  public get isOpen(): boolean {
    return !!this._view;
  }

  public changeTarget(id: string): { anchor: HTMLElement; opener: HTMLElement } | undefined {
    const place = this._places.find((p) => p.items.some((item) => item.id === id));
    if (!place) return;
    const cluster = this._clusters.find((c) => c.keys.includes(place.key));
    const opener = cluster && this._targets.get(cluster.keys.join("|"))?.button;
    if (!opener) return;
    const anchor = Array.from(opener.children).find((el): el is HTMLElement =>
      el instanceof HTMLElement && el.dataset.glyph === place.key);
    return anchor ? { anchor, opener } : undefined;
  }

  public setMarkersVisible(visible: boolean): void {
    if (this._markersVisible === visible) return;
    this._markersVisible = visible;
    this._layout();
  }

  public close(): void {
    if (!this._view) return;
    const origin = this._origin;
    this._view = undefined;
    this._stack = [];
    this._hot = undefined;
    this._drawPanel();
    this._paint();
    const target = origin?.();
    this._reveal(target?.isConnected ? target : this._neighbour(0));
  }

  public destroy(): void {
    const { map, root } = this._host;
    map.off("zoomend moveend resize", this._onMove);
    root.removeEventListener("keydown", this._onKey);
    root.removeEventListener(HANDOFF_RESIZE_EVENT, this._onHandoffResize);
    for (const { marker } of this._targets.values()) marker.remove();
    for (const layer of [...this._links, ...this._rings]) layer.remove();
    this._targets.clear();
    this._links = [];
    this._rings = [];
    this._rail.clear();
    this._view = undefined;
    for (const selector of [".group-rail-top", ".group-rail-bottom", ".group-panel"]) this._el(selector)?.replaceChildren();
    const svg = this._el(".group-connectors");
    svg?.replaceChildren();
  }

  // ---------- text ----------
  private _t(en: string, fr: string): string {
    return french(this._context.locale) ? fr : en;
  }

  private _level(level: string): string {
    return alertLevelLabel(level, french(this._context.locale));
  }

  private _highest(items: GroupItem[]): string {
    const level = highestKnownLevel(items);
    return level ? this._level(level) : this._t("none", "aucun");
  }

  private _placeTitle(place: Place<GroupedEntity>): string {
    if (place.items.length > 1) return this._t(`${place.items.length} warnings`, `${place.items.length} alertes`);
    return place.warning ? this._level(place.items[0].level) : place.items[0].name;
  }

  private _symbolLevel(level: string): "extreme" | "severe" | "moderate" | "minor" | "unknown" {
    return level === "extreme" || level === "severe" || level === "moderate" || level === "minor" ? level : "unknown";
  }

  private _symbolInk(fill: string): string {
    return readableOn(fill, "#212121");
  }

  private _describe(place: Place<GroupedEntity>): string {
    if (place.items.length > 1) {
      return this._t(`${place.items.length} warnings, highest known level ${this._highest(place.items)}`,
        `${place.items.length} alertes, niveau connu le plus élevé ${this._highest(place.items)}`);
    }
    const item = place.items[0];
    return item.warning ? `${this._level(item.level)}, ${item.name}` : `${item.name}, ${this._t("not a warning", "pas une alerte")}`;
  }

  private _direction(place: { lat: number; lng: number }): string {
    const { map } = this._host;
    const point = map.latLngToContainerPoint([place.lat, place.lng]);
    const size = map.getSize();
    const inset = TARGET_SIZE / 2;
    const ns = point.y < inset ? this._t("north", "nord") : point.y > size.y - inset ? this._t("south", "sud") : "";
    const ew = point.x < inset ? this._t("west", "ouest") : point.x > size.x - inset ? this._t("east", "est") : "";
    return [ns, ew].filter(Boolean).join("-");
  }

  private _offMap(place: Place<GroupedEntity>): string {
    const direction = this._direction(place);
    return direction ? this._t(`Off map: ${direction}`, `Hors carte\u00a0: ${direction}`) : "";
  }

  private _letter(place: Place<GroupedEntity>): string {
    let letter = this._letters.get(place.key);
    if (!letter) {
      const used = [...this._letters.values()].filter((l) => /^[A-Z]+$/.test(l) === place.warning).length;
      letter = place.warning
        ? (used < 26 ? "" : String.fromCharCode(64 + Math.floor(used / 26))) + String.fromCharCode(65 + (used % 26))
        : `P${used + 1}`;
      this._letters.set(place.key, letter);
    }
    return letter;
  }

  private _nearby(place: Place<GroupedEntity>): GroupedEntity[] {
    return this._items.filter((i) => !i.warning && this._host.map.distance([i.lat, i.lng], [place.lat, place.lng]) < NEAR_METRES);
  }

  // ---------- DOM helpers ----------
  private _el<T extends Element = HTMLElement>(selector: string): T | null {
    return this._host.root.querySelector<T>(selector);
  }

  private _button(className: string, title: string, lines: string[], level: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    this._fill(button, title, lines, level);
    return button;
  }

  private _fill(button: HTMLButtonElement, title: string, lines: string[], level: string): void {
    const signature = `${level}|${title}|${lines.join("|")}`;
    if (button.dataset.sig === signature) return;
    button.dataset.sig = signature;
    button.style.borderLeftColor = level ? getAlertColor(level, this._context.config) : "";
    button.replaceChildren(...[title, ...lines].map((text, index) => {
      const span = document.createElement("span");
      span.textContent = text;
      if (index === 0) span.className = "group-title";
      return span;
    }));
  }

  private _reveal(element: HTMLElement | undefined | null): void {
    if (!element) return;
    element.focus({ preventScroll: true });
    // The panel scrolls on its own, so being inside the window is not enough.
    const panel = element.closest<HTMLElement>(".group-panel");
    if (panel) {
      const box = panel.getBoundingClientRect();
      const { top, bottom } = element.getBoundingClientRect();
      // The handoff's pinned Cancel footer covers the bottom of the panel.
      const footer = panel.querySelector<HTMLElement>(".map-handoff-footer");
      const floor = footer && !footer.contains(element) ? Math.min(box.bottom, (footer.getBoundingClientRect().top || box.bottom) - FOCUS_RING) : box.bottom;
      // A target taller than the panel keeps its start in view.
      if (top < box.top) panel.scrollTop += top - box.top;
      else if (bottom > floor) panel.scrollTop += Math.min(bottom - floor, top - box.top);
    }
    // scroll-margin-top is the height of the Home Assistant header over the page.
    const rect = element.getBoundingClientRect();
    const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    if (rect.height && (rect.top < margin || rect.bottom > window.innerHeight)) element.scrollIntoView?.({ block: "nearest" });
  }

  /** The map handoff moves focus without scrolling; keep that focus in view. */
  private readonly _onHandoffResize = (event: Event) => {
    if (!(event.target as HTMLElement).closest?.(".group-panel")) return;
    queueMicrotask(() => {
      const active = this._host.root.activeElement as HTMLElement | null;
      if (active?.closest(".group-panel")) this._reveal(active);
    });
  };

  private _railButtons(): HTMLElement[] {
    return [...this._host.root.querySelectorAll<HTMLElement>(".group-rail button")];
  }

  private _neighbour(index: number): HTMLElement | null {
    const buttons = this._railButtons();
    return buttons[Math.min(Math.max(index, 0), buttons.length - 1)] ?? this._el<HTMLElement>("#map");
  }

  // ---------- layout: rails, point targets, connectors ----------
  private _layout(): void {
    const active = this._host.root.activeElement as HTMLElement | null;
    const targetKeys = active?.dataset.cluster?.split("|");
    this._drawRails();
    this._drawTargets();
    this._paint();
    if (active && !active.isConnected && targetKeys) {
      const cluster = this._clusters.find((c) => c.keys.some((k) => targetKeys.includes(k)));
      this._reveal(cluster ? this._targets.get(cluster.keys.join("|"))?.button : this._neighbour(0));
    } else if (active?.isConnected && this._host.root.activeElement !== active) {
      active.focus({ preventScroll: true });
    }
  }

  private _railButton(key: string): HTMLButtonElement {
    let button = this._rail.get(key);
    if (!button) {
      button = this._button("group-control", "", [], "");
      button.dataset.key = key;
      const created = button;
      button.addEventListener("click", () => {
        const origin = () => this._rail.get(key);
        if (key === "more") this._open({ kind: "choose", keys: [...this._hidden], more: true }, origin);
        else this._open(this._viewForPlace(key), origin);
      });
      const keys = () => (key === "more" ? this._hidden : [key]);
      button.addEventListener("focus", () => this._focusPlaces(created, keys()));
      button.addEventListener("blur", () => this._focusPlaces(created, undefined));
      this._rail.set(key, button);
    }
    return button;
  }

  private _focusPlaces(element: HTMLElement, keys: string[] | undefined): void {
    if (keys && !element.matches(":focus-visible")) return;
    this._hot = keys ? { keys, ids: this._places.filter((p) => keys.includes(p.key)).flatMap((p) => p.items.map((i) => i.id)) } : undefined;
    this._paint();
  }

  private _setRail(rail: HTMLElement, buttons: HTMLElement[]): void {
    buttons.forEach((button, index) => {
      if (rail.children[index] !== button) {
        const focused = this._host.root.activeElement === button;
        rail.insertBefore(button, rail.children[index] ?? null);
        if (focused) button.focus({ preventScroll: true });
      }
    });
    [...rail.children].slice(buttons.length).forEach((child) => child.remove());
  }

  private _drawRails(): void {
    const top = this._el(".group-rail-top");
    const bottom = this._el(".group-rail-bottom");
    if (!top || !bottom) return;
    const warnings = this._places.filter((p) => p.warning);
    const capacity = Math.max(2, Math.floor(this._host.map.getSize().x / 120));
    let shown = warnings;
    let rest: Place<GroupedEntity>[] = [];
    if (warnings.length > capacity) {
      const rank = (p: Place<GroupedEntity>) => (this._direction(p) ? 0 : 1000) + p.items.length * 10 + levelRank(p.items[0].level);
      const ordered = [...warnings].sort((a, b) => rank(b) - rank(a));
      shown = ordered.slice(0, capacity - 1);
      rest = ordered.slice(capacity - 1);
    }
    warnings.forEach((p) => this._letter(p));
    this._hidden = rest.map((p) => p.key);
    const x = (p: Place<GroupedEntity>) => this._host.map.latLngToContainerPoint([p.lat, p.lng]).x;
    const topButtons = [...shown].sort((a, b) => x(a) - x(b)).map((place) => {
      const button = this._railButton(place.key);
      const lines = place.items.length > 1
        ? [this._t(`Highest known: ${this._highest(place.items)}`, `Plus élevé connu\u00a0: ${this._highest(place.items)}`)]
        : [place.items[0].name];
      const off = this._offMap(place);
      if (off) lines.push(off);
      this._fill(button, `${this._letter(place)} · ${this._placeTitle(place)}`, lines, place.items[0].level);
      button.dataset.level = this._symbolLevel(place.items[0].level);
      button.classList.add("group-warning-control");
      // Use the same drawing as the map, independent of installed fonts.
      if (!button.querySelector("svg")) button.prepend(createLevelSymbol(place.items[0].level, 14));
      button.setAttribute("aria-label", `${this._t("Location", "Lieu")} ${this._letter(place)}${this._fr ? "\u00a0:" : ":"} ${this._describe(place)}${off ? `. ${off}` : ""}`);
      return button;
    });
    if (rest.length) {
      const items = rest.flatMap((p) => p.items);
      const button = this._railButton("more");
      const title = this._t(`+${rest.length} more places`, `+${rest.length} autres lieux`);
      const line = this._t(`Highest known: ${this._highest(items)}`, `Plus élevé connu\u00a0: ${this._highest(items)}`);
      this._fill(button, title, [line], highestKnownLevel(items) ?? "unknown");
      button.setAttribute("aria-label", `${title}. ${line}`);
      topButtons.push(button);
    }
    const bottomButtons = this._places.filter((p) => !p.warning).map((place) => {
      const button = this._railButton(place.key);
      const near = warnings.map((w) => ({ w, d: this._host.map.distance([place.lat, place.lng], [w.lat, w.lng]) })).sort((a, b) => a.d - b.d)[0];
      const lines: string[] = [];
      if (near && near.d < NEAR_METRES) lines.push(this._t(`${Math.round(near.d)} m from ${this._letter(near.w)}`, `à ${Math.round(near.d)} m de ${this._letter(near.w)}`));
      const off = this._offMap(place);
      if (off) lines.push(off);
      this._fill(button, `${this._letter(place)} · ${place.items[0].name}`, lines, "");
      button.dataset.level = "person";
      button.classList.add("group-person");
      button.setAttribute("aria-label", [this._describe(place), ...lines].join(". "));
      return button;
    });
    this._setRail(top, topButtons);
    this._setRail(bottom, bottomButtons);
    for (const [key, button] of this._rail) if (!button.isConnected) this._rail.delete(key);
  }

  private _drawTargets(): void {
    const { map } = this._host;
    const L = leaflet();
    const onMap = this._markersVisible
      ? this._places.filter((p) => !this._direction(p)).map((p) => {
        const point = map.latLngToContainerPoint([p.lat, p.lng]);
        // Marker filters apply to a lone item; items that share a point keep their chooser.
        return { key: p.key, x: point.x, y: point.y, kept: p.items.length > 1 || this._context.markers.has(p.items[0].id) };
      })
      : [];
    // A filtered point that another target would cover stays, so the two can be told apart.
    const covered = (a: { x: number; y: number }) => onMap.some((b) => b.kept && Math.abs(a.x - b.x) < TARGET_SIZE && Math.abs(a.y - b.y) < TARGET_SIZE);
    this._clusters = clusterTargets(onMap.filter((p) => p.kept || covered(p)));
    const wanted = new Set<string>();
    for (const cluster of this._clusters) {
      const id = cluster.keys.join("|");
      wanted.add(id);
      const places = cluster.keys.map((key) => this._places.find((p) => p.key === key)!);
      const width = cluster.right - cluster.left;
      const height = cluster.bottom - cluster.top;
      const centre = map.containerPointToLatLng([(cluster.left + cluster.right) / 2, (cluster.top + cluster.bottom) / 2]);
      let entry = this._targets.get(id);
      if (!entry) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "group-target";
        button.dataset.cluster = id;
        const holder = document.createElement("div");
        holder.appendChild(button);
        const marker = L.marker(centre, { keyboard: false, interactive: false, icon: L.divIcon({ className: "group-target-icon", html: holder, iconSize: [width, height], iconAnchor: [width / 2, height / 2] }) }).addTo(map);
        L.DomEvent.disableClickPropagation(button);
        button.addEventListener("click", () => {
          const keys = button.dataset.cluster!.split("|");
          const origin = () => {
            const match = this._clusters.find((c) => c.keys.some((k) => keys.includes(k)));
            return match ? this._targets.get(match.keys.join("|"))?.button : undefined;
          };
          this._open(keys.length > 1 ? { kind: "choose", keys } : this._viewForPlace(keys[0]), origin);
        });
        button.addEventListener("focus", () => this._focusPlaces(button, id.split("|")));
        button.addEventListener("blur", () => this._focusPlaces(button, undefined));
        entry = { marker, button };
        this._targets.set(id, entry);
      }
      entry.marker.setLatLng(centre);
      const icon = entry.button.parentElement?.parentElement;
      if (icon) Object.assign(icon.style, { width: `${width}px`, height: `${height}px`, marginLeft: `${-width / 2}px`, marginTop: `${-height / 2}px` });
      // Keep every 24px hit spot at its true position. Suppress only glyphs
      // with a direct overlap against a higher-ranked glyph, not whole clusters.
      const visiblePlaces = places.map((place) => ({ place, point: map.latLngToContainerPoint([place.lat, place.lng]) }));
      const warnings = visiblePlaces.filter(({ place }) => place.warning)
        .map((candidate) => ({ ...candidate, rank: levelRank(candidate.place.items[0].level) }))
        .sort((a, b) => b.rank - a.rank || a.place.key.localeCompare(b.place.key));
      const suppressedGlyphs = new Set<string>();
      const visibleGlyphs: typeof warnings = [];
      for (const candidate of warnings) {
        const overlapsWinner = visibleGlyphs.some(({ point }) =>
          Math.abs(point.x - candidate.point.x) < TARGET_SIZE && Math.abs(point.y - candidate.point.y) < TARGET_SIZE);
        if (overlapsWinner) suppressedGlyphs.add(candidate.place.key);
        else visibleGlyphs.push(candidate);
      }
      entry.button.replaceChildren(...visiblePlaces.map(({ place, point }) => {
        const spot = document.createElement("span");
        spot.className = `group-spot ${place.warning ? "group-warning" : "group-person"}`;
        spot.dataset.glyph = place.key;
        spot.style.left = `${point.x - cluster.left}px`;
        spot.style.top = `${point.y - cluster.top}px`;
        if (place.warning) {
          const level = highestKnownLevel(place.items) ?? place.items[0].level;
          spot.dataset.level = this._symbolLevel(level);
          const fill = getSeverityColor(level, this._context.config);
          const ink = this._symbolInk(fill);
          spot.style.setProperty("--group-fill", fill);
          spot.style.setProperty("--group-ink", ink);
          spot.style.setProperty("--group-edge", ink);
          if (suppressedGlyphs.has(place.key)) spot.classList.add("group-glyph-suppressed");
          else spot.appendChild(createLevelSymbol(level, 14));
        }
        return spot;
      }));
      const identical = places.every((p) => p.lat === places[0].lat && p.lng === places[0].lng);
      const what = places.length === 1 ? "" : identical
        ? this._t(`${places.length} items here: `, `${places.length} éléments ici\u00a0: `)
        : this._t(`${places.length} nearby items: `, `${places.length} éléments proches\u00a0: `);
      entry.button.setAttribute("aria-label", what + places.map((p) => this._describe(p)).join(this._t("; ", "\u00a0; ")));
    }
    for (const [id, entry] of this._targets) {
      if (!wanted.has(id)) {
        entry.marker.remove();
        this._targets.delete(id);
      }
    }
  }

  private _viewKeys(): string[] {
    const view = this._view;
    if (!view) return [];
    if (view.kind === "place") return [view.key];
    if (view.kind === "choose") return view.keys;
    const ids = view.kind === "item" ? [view.id] : view.ids;
    return this._places.filter((p) => p.items.some((i) => ids.includes(i.id))).map((p) => p.key);
  }

  /** Highlighted areas and the connectors, which run under the outlines. */
  private _paint(): void {
    for (const layer of [...this._links, ...this._rings]) layer.remove();
    this._links = [];
    this._rings = [];
    const { map } = this._host;
    const L = leaflet();
    const styles = getComputedStyle(this._el("ha-card") ?? document.documentElement);
    const color = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
    const paper = color("--ha-card-background", color("--card-background-color", "#ffffff"));
    const ink = color("--primary-text-color", "#111111");
    const ringIds = this._hot?.ids ?? (this._view?.kind === "item" ? [this._view.id] : []);
    for (const id of ringIds) {
      const geometry = this._host.geometry(id);
      const item = this._items.find((i) => i.id === id);
      if (!geometry || !item) continue;
      for (const [stroke, weight] of [[paper, 11], [color("--primary-color", "#1a3fb0"), 7], [getAlertColor(item.level, this._context.config), 3]] as const) {
        const ring = L.geoJSON(geometry as GeoJSON.GeoJsonObject, { pane: "abcGroupHighlight", style: { fill: false, color: stroke, weight, opacity: 1, interactive: false } } as never);
        ring.addTo(map);
        this._rings.push(ring);
      }
    }

    const svg = this._el<SVGSVGElement>(".group-connectors");
    const mapEl = this._el("#map");
    if (!svg || !mapEl) return;
    const frame = svg.getBoundingClientRect();
    const box = mapEl.getBoundingClientRect();
    const left = box.left + mapEl.clientLeft;
    const topEdge = box.top + mapEl.clientTop;
    const crowded = this._hidden.length > 0 || this._clusters.some((c) => c.keys.filter((k) => this._places.find((p) => p.key === k)?.warning).length > 1);
    const chosen = this._hot?.keys ?? this._viewKeys();
    const paths: SVGPathElement[] = [];
    for (const place of this._places) {
      if (!this._markersVisible || this._direction(place) || (crowded && !chosen.includes(place.key))) continue;
      const button = this._rail.get(this._hidden.includes(place.key) ? "more" : place.key);
      if (!button?.isConnected) continue;
      const rect = button.getBoundingClientRect();
      const point = map.latLngToContainerPoint([place.lat, place.lng]);
      const fromX = rect.left + rect.width / 2 - left;
      const fromY = (place.warning ? rect.bottom : rect.top) - topEdge;
      const edge = place.warning ? 0 : mapEl.clientHeight;
      const x = point.y === fromY ? fromX : fromX + ((point.x - fromX) * (edge - fromY)) / (point.y - fromY);
      const dash = place.warning ? undefined : "5 3";
      for (const [stroke, width] of [[paper, 4], [ink, 1.5]] as const) {
        const segment = document.createElementNS("http://www.w3.org/2000/svg", "path");
        segment.setAttribute("d", `M${fromX + left - frame.left} ${fromY + topEdge - frame.top}L${x + left - frame.left} ${edge + topEdge - frame.top}`);
        segment.setAttribute("stroke", stroke);
        segment.setAttribute("stroke-width", String(width));
        if (dash && width < 4) segment.setAttribute("stroke-dasharray", dash);
        paths.push(segment);
        const line = L.polyline([map.containerPointToLatLng([x, edge]), [place.lat, place.lng]], { pane: "abcGroupLinks", color: stroke, weight: width, opacity: 1, dashArray: width < 4 ? dash : undefined, interactive: false });
        line.addTo(map);
        this._links.push(line);
      }
    }
    svg.replaceChildren(...paths);
  }

  // ---------- panel ----------
  private _viewForPlace(key: string): View {
    const place = this._places.find((p) => p.key === key);
    return !place || place.items.length > 1 ? { kind: "place", key } : { kind: "item", id: place.items[0].id };
  }

  private _itemRow(item: GroupedEntity, prefix = ""): Row {
    const title = item.warning ? this._level(item.level) : `${prefix}${item.name}`;
    const lines = item.warning
      ? [[item.data.incidentDetails?.event_type, item.name].filter(Boolean).join(" — ")]
      : [this._t("Not a warning, not counted", "Pas une alerte, non comptée")];
    if (item.warning && !this._host.geometry(item.id)) lines.push(this._t("No area drawn", "Aucune zone tracée"));
    return { f: `i:${item.id}`, level: item.warning ? item.level : "", title, lines, go: { kind: "item", id: item.id }, ids: [item.id] };
  }

  private _rows(view: View): Row[] {
    if (view.kind === "areas") return view.ids.flatMap((id) => this._items.filter((i) => i.id === id)).map((i) => this._itemRow(i));
    if (view.kind === "choose") {
      return view.keys.flatMap((key) => this._places.filter((p) => p.key === key)).map((place) => {
        const row: Row = place.items.length === 1 ? this._itemRow(place.items[0]) : {
          f: `k:${place.key}`,
          level: place.items[0].level,
          title: `${this._letter(place)} · ${this._placeTitle(place)}`,
          lines: [this._t(`Highest known: ${this._highest(place.items)}`, `Plus élevé connu\u00a0: ${this._highest(place.items)}`)],
          go: { kind: "place", key: place.key },
          ids: place.items.map((i) => i.id),
        };
        const off = this._offMap(place);
        return off ? { ...row, lines: [...row.lines, off] } : row;
      });
    }
    if (view.kind === "place") {
      const place = this._places.find((p) => p.key === view.key);
      if (!place) return [];
      return [...place.items.map((i) => this._itemRow(i)), ...this._nearby(place).map((i) => this._itemRow(i, this._t("Nearby: ", "À proximité\u00a0: ")))];
    }
    return [];
  }

  private _valid(view: View): boolean {
    if (view.kind === "item") return this._items.some((i) => i.id === view.id);
    if (view.kind === "place") return !!this._places.find((p) => p.key === view.key);
    return this._rows(view).length > 0;
  }

  /** Steps back to the nearest view that still exists; false closes the panel. */
  private _repairView(): boolean {
    if (this._view && this._valid(this._view)) return true;
    let entry = this._stack.pop();
    while (entry && !this._valid(entry.view)) entry = this._stack.pop();
    this._view = entry?.view;
    this._resume = entry;
    this._hot = undefined;
    return !!entry;
  }

  private _title(view: View): string {
    const count = this._rows(view).length;
    if (view.kind === "areas") return this._t(`${count} warning areas here`, `${count} zones d’alerte ici`);
    if (view.kind === "choose") {
      if (view.more) return this._t(count === 1 ? "1 more place" : `${count} more places`, count === 1 ? "1 autre lieu" : `${count} autres lieux`);
      const places = this._places.filter((p) => view.keys.includes(p.key));
      const identical = places.every((p) => p.lat === places[0].lat && p.lng === places[0].lng);
      if (!identical) return this._t(`${count} nearby items`, `${count} éléments proches`);
      return this._t(count === 1 ? "1 item here" : `${count} items here`, count === 1 ? "1 élément ici" : `${count} éléments ici`);
    }
    if (view.kind === "place") {
      const place = this._places.find((p) => p.key === view.key)!;
      return `${this._letter(place)}${this._fr ? "\u00a0:" : ":"} ${place.items.length === 1
        ? this._t("1 warning at this location", "1 alerte à cet endroit")
        : this._t(`${place.items.length} warnings at this location`, `${place.items.length} alertes à cet endroit`)}`;
    }
    const item = this._items.find((i) => i.id === view.id)!;
    return item.warning ? `${this._level(item.level)}${this._fr ? "\u00a0:" : ":"} ${item.name}` : item.name;
  }

  private _open(view: View, origin: Origin): void {
    this._origin = origin;
    this._stack = [];
    this._view = view;
    this._hot = undefined;
    this._drawPanel();
    this._paint();
    this._focusStart();
  }

  private _focusStart(f?: string): void {
    const panel = this._el(".group-panel");
    const found = f ? panel?.querySelector<HTMLElement>(`[data-f="${CSS.escape(f)}"]`) : undefined;
    this._reveal(found ?? panel?.querySelector<HTMLElement>(".group-row") ?? panel?.querySelector<HTMLElement>('[data-f="title"]'));
  }

  private _back(): void {
    let entry = this._stack.pop();
    while (entry && !this._valid(entry.view)) entry = this._stack.pop();
    if (!entry) return this.close();
    this._view = entry.view;
    this._hot = undefined;
    this._drawPanel();
    this._paint();
    this._focusStart(entry.f);
  }

  private _drawPanel(): void {
    const panel = this._el(".group-panel");
    if (!panel) return;
    const view = this._view;
    this._host.onActiveItem?.(view?.kind === "item" ? view.id : undefined);
    if (!view) {
      this._panelView = this._panelSignature = "";
      panel.replaceChildren();
      return;
    }
    const { config, locale, timeZone } = this._context;
    const item = view.kind === "item" ? this._items.find((i) => i.id === view.id) : undefined;
    const rows = this._rows(view);
    const title = this._title(view);
    // Unchanged content keeps its DOM, so a refresh neither moves focus nor
    // resets a map handoff that is open in the details.
    const signature = JSON.stringify([view, this._stack.length, title, rows.map((r) => [r.f, r.title, r.lines]), item ? popupKey(item.data, config, locale, timeZone) : ""]);
    if (signature === this._panelSignature) return;
    this._panelSignature = signature;
    const shown = JSON.stringify(view);
    const context = JSON.stringify([config, locale, timeZone]);
    const same = shown === this._panelView && context === this._panelContext;
    this._panelContext = context;
    if (same && item && !item.warning && this._refreshPerson(panel, item, title)) return;

    const bar = document.createElement("div");
    bar.className = "group-bar";
    const action = (f: string, text: string, label: string, run: () => void) => {
      const button = this._button("group-action", text, [], "");
      button.dataset.f = f;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", run);
      bar.appendChild(button);
    };
    if (this._stack.length) action("back", this._t("Back", "Retour"), this._t("Back to the previous list", "Retour à la liste précédente"), () => this._back());
    action("close", this._t("Close", "Fermer"), this._t("Close and return to the map", "Fermer et revenir à la carte"), () => this.close());

    const heading = document.createElement("h3");
    heading.tabIndex = -1;
    heading.dataset.f = "title";
    heading.textContent = title;
    const content: HTMLElement[] = [bar, heading];

    if (item) {
      content.push(createPopupContent(item.data, config, locale, timeZone) as HTMLElement);
    } else {
      const list = document.createElement("ul");
      rows.forEach((row) => {
        const button = this._button("group-row", row.title, row.lines, row.level);
        button.dataset.f = row.f;
        button.dataset.role = this._items.some((i) => !i.warning && row.ids.includes(i.id)) ? "person" : "warning";
        button.addEventListener("click", () => {
          this._stack.push({ view, f: row.f, rows: this._rowOrder() });
          this._view = row.go;
          this._hot = undefined;
          this._drawPanel();
          this._paint();
          this._reveal(this._el<HTMLElement>('.group-panel [data-f="title"]'));
        });
        button.addEventListener("focus", () => {
          this._hot = { ids: row.ids, keys: this._places.filter((p) => p.items.some((i) => row.ids.includes(i.id))).map((p) => p.key) };
          this._paint();
        });
        const li = document.createElement("li");
        li.appendChild(button);
        list.appendChild(li);
      });
      content.push(list);
    }
    panel.setAttribute("aria-label", title);
    panel.replaceChildren(...content);
    // A new view starts at its top; a refresh of the same view keeps its place.
    if (shown !== this._panelView) panel.scrollTop = 0;
    this._panelView = shown;
  }

  /**
   * A moved or changed person: new text and a new handoff destination, while
   * the handoff controls, their focus and the scroll position stay.
   */
  private _refreshPerson(panel: HTMLElement, item: GroupedEntity, title: string): boolean {
    const article = panel.querySelector<HTMLElement>(".entity-popup");
    const handoff = article?.querySelector<HTMLElement>(":scope > .map-handoff");
    if (!article || !handoff || !updateMapHandoff(handoff, item.data.latitude, item.data.longitude)) return false;
    const { config, locale, timeZone } = this._context;
    const fresh = createPopupContent(item.data, config, locale, timeZone) as HTMLElement;
    for (const child of [...article.children]) if (child !== handoff) child.remove();
    handoff.before(...[...fresh.children].filter((child) => !child.classList.contains("map-handoff")));
    panel.querySelector("h3")!.textContent = title;
    panel.setAttribute("aria-label", title);
    return true;
  }

  // ---------- live changes ----------
  private _focusState() {
    const active = this._host.root.activeElement as HTMLElement | null;
    const inPanel = !!active?.closest(".group-panel");
    const rows = this._rowOrder();
    const opened = active ? this._items.find((i) => this._host.polygonOpener(i.id) === active) : undefined;
    return {
      active,
      place: opened ? this._places.find((p) => p.items.includes(opened))?.key : undefined,
      f: inPanel ? active!.dataset.f : undefined,
      inPanel,
      rows,
      rail: active ? this._railButtons().indexOf(active) : -1,
      grouped: inPanel || !!opened || !!active?.closest(".group-rail, .group-target-icon"),
    };
  }

  private _rowOrder(): RowFocus["rows"] {
    return [...this._host.root.querySelectorAll<HTMLElement>(".group-row")].map((r) => ({ f: r.dataset.f!, role: r.dataset.role! }));
  }

  private _restoreFocus(before: ReturnType<MarkerGrouping["_focusState"]>): void {
    if (!before.grouped) return;
    const current = this._host.root.activeElement as HTMLElement | null;
    if (current && current !== this._host.root.host && current.isConnected) return;
    if (before.inPanel) {
      if (!this._view) {
        const origin = this._origin?.();
        return this._reveal(origin?.isConnected ? origin : this._neighbour(0));
      }
      const lost = this._resume ?? { f: before.f ?? "", rows: before.rows };
      const rows = [...this._host.root.querySelectorAll<HTMLElement>(".group-row")];
      const row = (f: string) => rows.find((r) => r.dataset.f === f);
      const title = this._el<HTMLElement>('.group-panel [data-f="title"]');
      const at = lost.rows.findIndex((r) => r.f === lost.f);
      if (at < 0) return this._reveal(this._el<HTMLElement>(`.group-panel [data-f="${CSS.escape(lost.f)}"]`) ?? rows[0] ?? title);
      // The same row, else the nearest one left of its own kind (warning or person): next, then previous.
      const { role } = lost.rows[at];
      const near = [...lost.rows.slice(at), ...lost.rows.slice(0, at).reverse()].find((r) => r.role === role && row(r.f));
      return this._reveal((near && row(near.f)) ?? rows.find((r) => r.dataset.role === role) ?? rows[Math.min(at, rows.length - 1)] ?? title);
    }
    const place = before.place ? this._rail.get(before.place) : undefined;
    this._reveal(place?.isConnected ? place : this._neighbour(before.rail));
  }

  private _announce(removed: GroupedEntity[], closed: boolean): void {
    const warnings = this._items.filter((i) => i.warning);
    const gone = removed.length ? this._t(`Removed: ${removed.map((i) => i.name).join(", ")}. `, `Retiré\u00a0: ${removed.map((i) => i.name).join(", ")}. `) : "";
    const state = this._t(`${warnings.length} warnings, highest known level ${this._highest(warnings)}.`,
      `${warnings.length} alertes, niveau connu le plus élevé ${this._highest(warnings)}.`);
    this._host.announce(gone + state + (closed ? this._t(" The panel was closed.", " Le panneau a été fermé.") : ""));
  }
}
