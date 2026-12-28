import type { Map as LeafletMap, GeoJSON } from "leaflet";
import { alertLevelLabel } from "./incident-popup";
import { createLevelSymbol, symbolLevel } from "./level-symbol";

interface Point {
  x: number;
  y: number;
}
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
type Polygon = Point[][];
export interface LevelArea {
  id: string;
  title: string;
  level: string;
  geometry: { type: string; coordinates: unknown };
  layer: GeoJSON;
}
interface Projected extends LevelArea {
  polygons: Polygon[];
  box: Box;
}
const order = ["extreme", "severe", "moderate", "minor", "unknown"];
const half = 22;
const intersects = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const boxAt = (p: Point, r = half): Box => ({
  left: p.x - r,
  right: p.x + r,
  top: p.y - r,
  bottom: p.y + r,
});
const svgNS = "http://www.w3.org/2000/svg";

function ringContains(ring: Point[], point: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!,
      b = ring[j]!;
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

function contains(area: Projected, p: Point): boolean {
  const { box } = area;
  return (
    p.x >= box.left &&
    p.x <= box.right &&
    p.y >= box.top &&
    p.y <= box.bottom &&
    area.polygons.some(
      ([shell, ...holes]) =>
        !!shell &&
        ringContains(shell, p) &&
        !holes.some((ring) => ringContains(ring, p)),
    )
  );
}

function project(area: LevelArea, map: LeafletMap): Projected | undefined {
  const geometry = area.geometry;
  if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return;
  const raw = (
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  ) as number[][][][];
  const box: Box = {
    left: Infinity,
    right: -Infinity,
    top: Infinity,
    bottom: -Infinity,
  };
  const polygons = raw.map((poly) =>
    poly.map((ring) =>
      ring.map(([lng, lat]) => {
        const { x, y } = map.latLngToContainerPoint([lat!, lng!]);
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y);
        box.bottom = Math.max(box.bottom, y);
        return { x, y };
      }),
    ),
  );
  return Number.isFinite(box.left) ? { ...area, polygons, box } : undefined;
}

function candidates(box: Box, viewport: Box): Point[] {
  const left = Math.max(box.left, viewport.left),
    right = Math.min(box.right, viewport.right);
  const top = Math.max(box.top, viewport.top),
    bottom = Math.min(box.bottom, viewport.bottom);
  const fractions = [0.5, 0.25, 0.75, 0.125, 0.875];
  return fractions.flatMap((y) =>
    fractions.map((x) => ({
      x: left + x * (right - left),
      y: top + y * (bottom - top),
    })),
  );
}

/** Screen-space only; does not change Leaflet camera, geometry or perimeter colors. */
export class AreaLevels {
  private areas: LevelArea[] = [];
  private selected?: string;
  private frame = 0;
  private french = false;
  private overlay?: HTMLDivElement;
  private list?: HTMLElement;
  private suspended = false;
  private renderSoon = () => this.schedule();
  private start = () => {
    this.suspended = true;
    if (this.overlay) this.overlay.style.visibility = "hidden";
  };
  private end = () => {
    this.suspended = false;
    this.schedule();
  };
  constructor(
    private map: LeafletMap,
    private activate: (id: string) => void,
  ) {
    map.on?.("movestart zoomstart", this.start);
    map.on?.("moveend zoomend", this.end);
    map.on?.("resize popupopen popupclose", this.renderSoon);
  }

  public update(areas: LevelArea[], french: boolean): void {
    if (
      this.french === french &&
      this.areas.length === areas.length &&
      areas.every((area, i) => {
        const old = this.areas[i];
        return (
          old &&
          area.layer === old.layer &&
          area.title === old.title &&
          area.level === old.level &&
          area.geometry === old.geometry
        );
      })
    )
      return;
    this.areas = areas;
    this.french = french;
    if (!areas.some((area) => area.id === this.selected))
      this.selected = undefined;
    this.schedule();
  }

  public select(id?: string): void {
    if (id && !this.areas.some((area) => area.id === id)) return;
    this.selected = id;
    this.schedule();
  }

  private schedule(): void {
    if (!this.frame)
      this.frame = window.requestAnimationFrame(() => {
        this.frame = 0;
        this.render();
      });
  }

  private render(): void {
    for (const area of this.areas)
      area.layer.eachLayer?.((layer) => {
        const path = (
          layer as { getElement?: () => Element | undefined }
        ).getElement?.();
        path?.classList.toggle(
          "area-level-selected",
          this.selected === area.id,
        );
        path?.classList.toggle(
          "area-level-muted",
          !!this.selected && this.selected !== area.id,
        );
      });
    const map = this.map.getContainer?.();
    if (!(map instanceof HTMLElement) || !this.areas.length) {
      this.overlay?.replaceChildren();
      this.list?.replaceChildren();
      return;
    }
    if (this.suspended) return;
    this.overlay ??= document.createElement("div");
    this.overlay.className = "area-level-overlay";
    this.overlay.style.visibility = "";
    if (!this.overlay.isConnected) map.append(this.overlay);
    this.list ??=
      map.getRootNode() instanceof ShadowRoot
        ? ((map.getRootNode() as ShadowRoot).querySelector<HTMLElement>(
            ".area-level-recovery",
          ) ?? undefined)
        : undefined;
    const oldFocus = (map.getRootNode() as Document | ShadowRoot)
      .activeElement as HTMLElement | null;
    const focusId = oldFocus?.dataset.areaLevel;
    const scroll = this.list?.scrollTop ?? 0;
    const focusList = !!oldFocus && this.list?.contains(oldFocus);
    const { width, height, left, top } = map.getBoundingClientRect();
    const viewport = { left: 0, top: 0, right: width, bottom: height };
    const obstacles = Array.from(
      map.querySelectorAll(
        ".leaflet-control, .leaflet-popup, .incident-keyboard-opener:focus, .leaflet-marker-icon:not(.incident-keyboard-opener)",
      ),
    );
    const badge = map.parentElement?.querySelector(".incident-badge");
    if (badge) obstacles.push(badge);
    const controls = obstacles
      .map((node) => node.getBoundingClientRect())
      .filter((r) => r.width && r.height)
      .map((r) => ({
        left: r.left - left,
        top: r.top - top,
        right: r.right - left,
        bottom: r.bottom - top,
      }));
    const placed: Box[] = [];
    const links: Box[] = [];
    const recover: Projected[] = [];
    const items = this.areas
      .map((area) => project(area, this.map))
      .filter(
        (area): area is Projected => !!area && intersects(area.box, viewport),
      );
    // Local queries normally examine only neighboring features. A large area
    // occupies several cells, but insertion is limited to visible map cells.
    const cells = new Map<string, Projected[]>();
    const cell = 96;
    const cellKey = (p: Point) =>
      `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    for (const item of items) {
      const { left, top, right, bottom } = item.box;
      for (
        let x = Math.floor(Math.max(0, left) / cell);
        x <= Math.floor(Math.min(width, right) / cell);
        x++
      ) {
        for (
          let y = Math.floor(Math.max(0, top) / cell);
          y <= Math.floor(Math.min(height, bottom) / cell);
          y++
        ) {
          const key = `${x}:${y}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key)!.push(item);
        }
      }
    }
    items.sort(
      (a, b) =>
        Number(b.id === this.selected) - Number(a.id === this.selected) ||
        order.indexOf(symbolLevel(a.level)) -
          order.indexOf(symbolLevel(b.level)) ||
        a.id.localeCompare(b.id),
    );
    const fragment = document.createDocumentFragment();
    const lines = document.createElementNS(svgNS, "svg");
    lines.setAttribute("aria-hidden", "true");
    lines.classList.add("area-level-leaders");
    fragment.append(lines);
    const leaderBox = (anchor: Point, target: Point) => ({
      left: Math.min(anchor.x, target.x) - 3,
      right: Math.max(anchor.x, target.x) + 3,
      top: Math.min(anchor.y, target.y) - 3,
      bottom: Math.max(anchor.y, target.y) + 3,
    });
    const clearLeader = (anchor: Point, target: Point) => {
      const box = leaderBox(anchor, target);
      return (
        !controls.some((control) => intersects(control, box)) &&
        !placed.some((b) => intersects(b, box)) &&
        !links.some((b) => intersects(b, box))
      );
    };
    const free = (p: Point) =>
      p.x >= half &&
      p.y >= half &&
      p.x <= width - half &&
      p.y <= height - half &&
      !controls.some((b) => intersects(b, boxAt(p))) &&
      !placed.some((b) => intersects(b, boxAt(p))) &&
      !links.some((b) => intersects(b, boxAt(p)));
    for (const area of items) {
      const points = candidates(area.box, viewport).filter((p) =>
        contains(area, p),
      );
      const anchor =
        points[0] ??
        area.polygons
          .flatMap(([ring]) => ring ?? [])
          .find((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
      let position = points.find(
        (p) =>
          free(p) &&
          [-12, 0, 12].every((dx) =>
            [-12, 0, 12].every((dy) => {
              const sample = { x: p.x + dx, y: p.y + dy };
              return (
                contains(area, sample) &&
                !(cells.get(cellKey(sample)) ?? []).some(
                  (other) => other !== area && contains(other, sample),
                )
              );
            }),
          ),
      );
      if (!position && anchor) {
        for (const d of [34, 52, 72]) {
          position = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
            [-1, 1],
            [1, -1],
            [-1, -1],
            [1, 1],
          ]
            .map(([x, y]) => ({ x: anchor.x + x! * d, y: anchor.y + y! * d }))
            .find((p) => free(p) && clearLeader(anchor, p));
          if (position) break;
        }
        if (!position && area.id === this.selected)
          position = candidates(viewport, viewport).find(
            (p) => free(p) && clearLeader(anchor, p),
          );
        if (position) {
          links.push(leaderBox(anchor, position));
          const line = document.createElementNS(svgNS, "line");
          for (const [key, value] of Object.entries({
            x1: anchor.x,
            y1: anchor.y,
            x2: position.x,
            y2: position.y,
          }))
            line.setAttribute(key, String(value));
          lines.append(line.cloneNode(), line);
        }
      }
      if (!position) {
        recover.push(area);
        continue;
      }
      placed.push(boxAt(position));
      const badge = this.button(area, false);
      badge.style.left = `${position.x}px`;
      badge.style.top = `${position.y}px`;
      fragment.append(badge);
    }
    this.overlay.replaceChildren(fragment);
    if (this.list) {
      // Retain the selected row when its badge returns, so keyboard focus stays put.
      const selected = items.find((area) => area.id === this.selected);
      if (selected && !recover.includes(selected)) recover.push(selected);
      const summary = document.createElement("strong");
      summary.textContent = this.french
        ? "Zones dans cette vue"
        : "Areas in this view";
      this.list.replaceChildren(
        ...(recover.length
          ? [summary, ...recover.map((area) => this.button(area, true))]
          : []),
      );
    }
    if (this.list) this.list.scrollTop = scroll;
    if (focusId) {
      const root = focusList ? this.list : this.overlay;
      root
        ?.querySelector<HTMLElement>(
          `[data-area-level="${CSS.escape(focusId)}"]`,
        )
        ?.focus({ preventScroll: true });
    }
  }

  private button(area: LevelArea, list: boolean): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.areaLevel = area.id;
    button.className = list ? "area-level-row" : "area-level-badge";
    const name = `${area.title} — ${alertLevelLabel(area.level, this.french)}`;
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-pressed", String(area.id === this.selected));
    button.title = name;
    button.append(createLevelSymbol(area.level, 16));
    if (list) button.append(document.createTextNode(name));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.select(this.selected === area.id ? undefined : area.id);
      if (!list && this.selected) this.activate(area.id);
    });
    for (const type of ["pointerdown", "mousedown", "touchstart", "dblclick"])
      button.addEventListener(type, (event) => event.stopPropagation());
    return button;
  }

  public clear(): void {
    this.areas = [];
    this.selected = undefined;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.overlay?.remove();
    this.list?.replaceChildren();
  }

  public destroy(): void {
    this.clear();
    this.map.off?.("movestart zoomstart", this.start);
    this.map.off?.("moveend zoomend", this.end);
    this.map.off?.("resize popupopen popupclose", this.renderSoon);
  }
}
