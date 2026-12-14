/**
 * #307: direct keyboard openers for place markers and warning polygons, and
 * focus return to the real opener on every close path. Uses the real card and
 * the real Leaflet build; the trusted-key proof is in the browser evidence.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./leaflet-loader", async () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./zone-renderer", () => ({
  ZoneManager: class { updateConfig() {} updateZones() {} destroy() {} getZonePositions() { return []; } },
  getAllZones: () => [],
}));
vi.mock("./history-trails", () => ({
  HistoryTrailManager: class { destroy() {} updateConfig() {} updateTrails() {} },
}));

import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  _map: {
    getCenter: () => { lat: number; lng: number }; getZoom: () => number; getContainer: () => HTMLElement;
    invalidateSize: (o: unknown) => void; setView: (c: [number, number], z: number, o: unknown) => void;
  };
  _updateMapData: () => void; hass: unknown;
};

const POLYGON = { type: "Polygon", coordinates: [[[150, -33], [151, -33], [151, -34], [150, -34], [150, -33]]] };

function entity(id: string, name: string, lat: number, lng: number, extra: Record<string, unknown>) {
  return {
    entity_id: id, state: "active",
    attributes: { friendly_name: name, latitude: lat, longitude: lng, ...extra },
    last_changed: "2026-01-01T00:00:00+00:00", last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}

describe("direct keyboard openers (#307)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  const root = () => card.shadowRoot!;
  const key = (target: Element, k: string) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(ev);
    return ev;
  };
  const named = (selector: string, name: string) =>
    [...root().querySelectorAll<HTMLElement>(selector)].find((el) => el.getAttribute("aria-label")?.startsWith(name))!;
  const person = (name = "Alex") => named(".entity-marker", name);
  const opener = (name = "Creek fire") => named(".incident-keyboard-opener", name);
  const row = (id: string) => root().querySelector<HTMLElement>(`[data-incident-id="geo_location.${id}"]`)!;
  const popup = () => root().querySelector(".leaflet-popup");
  const close = () => root().querySelector<HTMLElement>(".leaflet-popup-close-button")!;

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
    await import("./abc-emergency-map-card");
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({
      type: "custom:abc-emergency-map-card", show_incident_list: true, auto_fit: false, default_zoom: 10,
      entities: ["person.alex", "person.bea", "geo_location.fire_a", "geo_location.fire_b"],
    } as never);
    document.body.appendChild(card);
    internals = card as unknown as Internals;
    internals.hass = {
      states: {
        "person.alex": entity("person.alex", "Alex", -33.5, 150.5, {}),
        "person.bea": entity("person.bea", "Bea", -33.52, 150.52, {}),
        "geo_location.fire_b": entity("geo_location.fire_b", "Ridge fire", -33.5, 150.5, { alert_level: "minor", event_type: "Bush fire", geojson: POLYGON }),
        "geo_location.fire_a": entity("geo_location.fire_a", "Creek fire", -33.5, 150.5, { alert_level: "severe", event_type: "Bush fire", geojson: POLYGON }),
      },
      connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) },
    };
    for (let i = 0; i < 50 && !internals._map; i++) {
      await card.updateComplete;
      await new Promise<void>((r) => setTimeout(r, 10));
    }
    internals._updateMapData();
    await card.updateComplete;
  });

  afterEach(() => {
    card.remove();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  it("names the person marker as a popup opener", () => {
    expect(person().getAttribute("aria-label")).toMatch(/Alex/);
    expect(person().getAttribute("aria-haspopup")).toBe("dialog");
    expect(person().getAttribute("aria-expanded")).toBe("false");
  });

  it("Space opens the marker popup; closing by keyboard returns focus to the marker", () => {
    person().focus();
    expect(key(person(), " ").defaultPrevented).toBe(true);
    expect(popup()).toBeTruthy();
    expect(person().getAttribute("aria-expanded")).toBe("true");
    close().click();
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
    expect(person().getAttribute("aria-expanded")).toBe("false");
  });

  it("Space on the close control closes the popup and restores the marker", () => {
    person().focus();
    key(person(), " ");
    close().focus();
    expect(key(close(), " ").defaultPrevented).toBe(true);
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
  });

  it("Escape restores the marker", () => {
    person().focus();
    key(person(), "Enter");
    key(root().querySelector(".leaflet-popup-content")!, "Escape");
    expect(popup()).toBeNull();
    expect(root().activeElement).toBe(person());
  });

  it("offers a named, hidden-until-focused keyboard opener for the warning polygon", () => {
    const o = opener();
    expect(o).toBeTruthy();
    expect(o.getAttribute("aria-label")).toMatch(/Creek fire/);
    expect(o.getAttribute("aria-label")).toMatch(/Watch and Act/);
    expect(o.getAttribute("aria-haspopup")).toBe("dialog");
    expect(o.tabIndex).toBe(0);
  });

  it("never takes focus when openers are first drawn, and keeps focus on a redraw", () => {
    expect(root().activeElement).toBeNull();
    opener().focus();
    const hass = internals.hass as { states: Record<string, { attributes: Record<string, unknown> }> };
    hass.states["geo_location.fire_a"].attributes.alert_level = "extreme";
    internals._updateMapData();
    expect(root().activeElement).toBe(opener());
  });

  it("opens warning details only (no map handoff) and restores the opener on every close", () => {
    for (const closeWith of ["escape", "close"]) {
      opener().focus();
      key(opener(), "Enter");
      expect(popup()).toBeTruthy();
      expect(root().querySelector(".map-handoff-trigger")).toBeNull();
      expect(opener().getAttribute("aria-expanded")).toBe("true");
      if (closeWith === "escape") key(root().querySelector(".leaflet-popup-content")!, "Escape");
      else close().click();
      expect(popup()).toBeNull();
      expect(root().activeElement).toBe(opener());
    }
  });

  it("Space opens the warning popup", () => {
    opener().focus();
    key(opener(), " ");
    expect(popup()).toBeTruthy();
  });

  describe("replacing an open popup keeps the newest opener", () => {
    const direct = (el: () => HTMLElement) => () => { el().focus(); key(el(), "Enter"); };
    const list = (id: string) => () => { row(id).focus(); row(id).click(); };
    const directA = direct(() => person("Alex"));
    const directB = direct(() => person("Bea"));
    const warningA = direct(() => opener("Creek fire"));
    const cases: [string, Array<() => void>, () => HTMLElement][] = [
      ["marker to marker", [directA, directB], () => person("Bea")],
      ["marker to warning", [directA, warningA], () => opener("Creek fire")],
      ["warning to marker", [warningA, directB], () => person("Bea")],
      ["marker to list", [directA, list("fire_a")], () => row("fire_a")],
      ["warning to another list row", [warningA, list("fire_b")], () => row("fire_b")],
      ["list to marker", [list("fire_a"), directB], () => person("Bea")],
      ["list to warning", [list("fire_b"), warningA], () => opener("Creek fire")],
      ["list to list", [list("fire_a"), list("fire_b")], () => row("fire_b")],
      ["already open warning, then its row", [warningA, list("fire_a")], () => row("fire_a")],
      ["already open row, then its warning", [list("fire_a"), warningA], () => opener("Creek fire")],
    ];
    const closes: [string, () => void][] = [
      ["close control", () => { close().focus(); close().click(); }],
      ["Escape", () => { close().focus(); key(close(), "Escape"); }],
    ];

    for (const [closeName, closeWith] of closes) {
      it.each(cases)(`%s, then ${closeName}`, (_name, steps, expected) => {
        for (const step of steps) step();
        expect(popup()).toBeTruthy();
        closeWith();
        expect(popup()).toBeNull();
        expect(root().activeElement).toBe(expected());
      });
    }

    it("closing after a replacement does not move the camera centre or zoom", () => {
      const map = internals._map;
      const box = map.getContainer();
      Object.defineProperty(box, "clientWidth", { configurable: true, value: 800 });
      Object.defineProperty(box, "clientHeight", { configurable: true, value: 600 });
      map.invalidateSize({ animate: false, pan: false });
      map.setView([-33.51, 150.51], 10, { animate: false });
      const view = () => ({ lat: map.getCenter().lat, lng: map.getCenter().lng, zoom: map.getZoom() });
      for (const steps of [[directA, directB], [directA, list("fire_a")], [list("fire_a"), directB]]) {
        for (const [, closeWith] of closes) {
          for (const step of steps) step();
          // Opening may autopan. Put every opener on screen, then compare the close alone
          // (Escape deliberately pans back to an opener that autopan pushed off the map).
          map.setView([-33.51, 150.51], 10, { animate: false });
          const before = view();
          closeWith();
          expect(view()).toEqual(before);
          expect(before.zoom).toBe(10);
        }
      }
    });
  });

  it("does not move the map view when opening and closing by keyboard", () => {
    const before = [internals._map.getCenter(), internals._map.getZoom()];
    person().focus();
    key(person(), "Enter");
    key(root().querySelector(".leaflet-popup-content")!, "Escape");
    expect(internals._map.getZoom()).toBe(before[1]);
  });

  it("a list-opened popup still returns focus to its list row, not a keyboard opener", () => {
    const row = root().querySelector<HTMLElement>('[data-incident-id="geo_location.fire_a"]')!;
    row.click();
    close().click();
    expect(root().activeElement).toBe(row);
  });

  describe("Escape on the originating list row (#309)", () => {
    const esc = (target: Element, init: KeyboardEventInit = {}) => {
      const ev = new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true, composed: true, ...init });
      target.dispatchEvent(ev);
      return ev;
    };
    const openRow = (id: string) => { row(id).focus(); row(id).click(); };

    it("closes that row's popup, keeps focus and camera, and does not leak the key", () => {
      for (const id of ["fire_a", "fire_b"]) {
        openRow(id);
        expect(popup()).toBeTruthy();
        const view = () => [internals._map.getCenter().lat, internals._map.getCenter().lng, internals._map.getZoom()];
        const before = view();
        const outside = vi.fn();
        document.addEventListener("keydown", outside);
        const ev = esc(row(id));
        document.removeEventListener("keydown", outside);
        expect(popup()).toBeNull();
        expect(ev.defaultPrevented).toBe(true);
        expect(outside).not.toHaveBeenCalled();
        expect(root().activeElement).toBe(row(id));
        expect(view()).toEqual(before);
        expect(esc(row(id)).defaultPrevented).toBe(false);
      }
    });

    it("ignores Escape on another row", () => {
      openRow("fire_a");
      row("fire_b").focus();
      expect(esc(row("fire_b")).defaultPrevented).toBe(false);
      expect(popup()).toBeTruthy();
      expect(root().activeElement).toBe(row("fire_b"));
    });

    it("ignores a popup opened from the map, also after it replaced the row's popup", () => {
      for (const before of [() => {}, () => openRow("fire_a")]) {
        before();
        person().focus();
        key(person(), "Enter");
        row("fire_a").focus();
        expect(esc(row("fire_a")).defaultPrevented).toBe(false);
        expect(popup()).toBeTruthy();
        close().click();
      }
    });

    it("does not swallow Escape after the row's popup was closed", () => {
      openRow("fire_a");
      close().click();
      expect(esc(row("fire_a")).defaultPrevented).toBe(false);
    });

    it.each([
      ["composition", { isComposing: true }],
      ["keyCode 229", { keyCode: 229 }],
      ["another key", { key: "a", keyCode: 65 }],
    ])("ignores %s", (_name, init) => {
      openRow("fire_a");
      expect(esc(row("fire_a"), init).defaultPrevented).toBe(false);
      expect(popup()).toBeTruthy();
    });

    it("ignores an Escape that was already handled", () => {
      openRow("fire_a");
      const handled = (e: Event) => e.preventDefault();
      root().addEventListener("keydown", handled, true);
      esc(row("fire_a"));
      root().removeEventListener("keydown", handled, true);
      expect(popup()).toBeTruthy();
    });

    it("an unsuccessful row open does not take over the popup that was already open", () => {
      person().focus();
      key(person(), "Enter");
      // The incident leaves the map data before the list re-renders.
      delete (internals.hass as { states: Record<string, unknown> }).states["geo_location.fire_a"];
      internals._updateMapData();
      const stale = row("fire_a");
      stale.focus();
      stale.click();
      expect(esc(stale).defaultPrevented).toBe(false);
      expect(popup()).toBeTruthy();
      // The open popup keeps its own opener.
      close().click();
      expect(root().activeElement).toBe(person());
    });
  });
});
