/**
 * Card-level tests for #357 (hidden incidents notice): real card, real Leaflet map.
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

const ring = [[150.2, -33.2], [150.8, -33.2], [150.8, -33.8], [150.2, -33.8], [150.2, -33.2]];
const POLY = { type: "Polygon", coordinates: [ring] };

function entity(id: string, lat: number, lng: number, extra: Record<string, unknown> = {}) {
  return {
    entity_id: id, state: id.startsWith("person.") ? "home" : "1",
    attributes: { friendly_name: id.split(".")[1], latitude: lat, longitude: lng, ...extra },
    last_changed: "2026-01-01T00:00:00+00:00", last_updated: "2026-01-01T00:00:00+00:00",
    context: { id: "t", parent_id: null, user_id: null },
  };
}
const TINY = { type: "Polygon", coordinates: [[[149, -34], [149.001, -34], [149.001, -33.999], [149, -33.999], [149, -34]]] };
/** One visible area, one area that is too small, one point, one person: two hidden incidents. */
const ALL = () => ({
  "geo_location.fire": entity("geo_location.fire", -33.5, 150.5, { alert_level: "extreme", geojson: POLY }),
  "geo_location.tiny": entity("geo_location.tiny", -34, 149, { alert_level: "minor", geojson: TINY }),
  "geo_location.point": entity("geo_location.point", -33, 151, { alert_level: "severe" }),
  "person.alex": entity("person.alex", -33.5, 150.5),
});
const hassFor = (states: Record<string, unknown>) => ({
  states,
  connection: { subscribeEvents: () => Promise.resolve(() => {}), subscribeMessage: () => Promise.resolve(() => {}) },
  themes: { darkMode: false }, config: { latitude: -33.5, longitude: 150.5 }, locale: { language: "en" },
});

type TestCard = HTMLElement & {
  _map: import("leaflet").Map; _updateMapData: () => void; hass: unknown;
  setConfig: ABCEmergencyMapCard["setConfig"]; updateComplete: Promise<boolean>;
};
let card: TestCard;
const root = () => card.shadowRoot!;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => root().querySelector<T>(s);
const $$ = (s: string) => [...root().querySelectorAll<HTMLElement>(s)];
const settle = async () => { await card.updateComplete; await new Promise((r) => setTimeout(r, 30)); await card.updateComplete; };
const push = async (states: Record<string, unknown>) => { card.hass = hassFor(states); card._updateMapData(); await settle(); };
async function mount(config: Record<string, unknown>, states: Record<string, unknown> = ALL()) {
  await import("./abc-emergency-map-card");
  card = document.createElement("abc-emergency-map-card") as unknown as TestCard;
  card.setConfig({ type: "custom:abc-emergency-map-card", entities: Object.keys(states), ...config } as never);
  card.hass = hassFor(states) as never;
  document.body.appendChild(card);
  await vi.waitFor(() => expect(card._map).toBeTruthy());
  await settle();
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  // Leaflet animations outlive the card in this fake DOM.
  vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, addEventListener() {} }));
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
});
afterEach(() => {
  card?.remove();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
  vi.unstubAllGlobals();
});


const notice = () => $(".hidden-incidents span")?.textContent?.replace(/\u00a0/g, " ");
const shownMarkers = () => $$(".entity-marker:not(.zoom-hidden)").length;
const spoken: string[] = [];
const listen = () => new MutationObserver(() => {
  const text = $("#accessibility-live-region")!.textContent;
  if (text) spoken.push(text.replace(/\u00a0/g, " "));
}).observe($("#accessibility-live-region")!, { childList: true, characterData: true, subtree: true });
const later = async () => { await new Promise((r) => setTimeout(r, 1100)); await settle(); };
const open = async (config: Record<string, unknown> = {}, states?: Record<string, unknown>) => {
  await mount({ marker_min_zoom: 12, auto_fit: false, default_zoom: 8, ...config }, states);
  spoken.length = 0;
  listen();
  await later();
};

const toggle = () => $<HTMLButtonElement>(".hidden-incidents-toggle")!;
const config = () => (card as unknown as { _config: Record<string, unknown> })._config;
const tabStops = () => $$(".leaflet-marker-icon").filter((e) => e.tabIndex === 0 && e.getAttribute("aria-hidden") !== "true").length;
const zoomTo = async (zoom: number) => { card._map.setZoom(zoom, { animate: false }); await new Promise((r) => setTimeout(r, 350)); await settle(); };
const point = (id: string) => entity(`geo_location.${id}`, -33, 151, { alert_level: "severe" });

describe("#357 strip for incidents that marker_min_zoom hides", () => {
  it("counts incidents without a visible area, never people, says it once and describes the map", async () => {
    await open();
    expect(notice()).toBe("2 incidents hidden at this zoom");
    expect(spoken).toEqual(["2 incidents hidden at this zoom"]);
    expect($("#map")!.getAttribute("aria-describedby")).toBe("hidden-incidents-text");
    expect($("#hidden-incidents-text")).not.toBeNull();
    await push(ALL());
    await later();
    expect(spoken).toHaveLength(1);
  });

  it("has no strip and no reserved row without a limit", async () => {
    for (const marker_min_zoom of [undefined, 0]) {
      await open({ marker_min_zoom, show_legend: false });
      expect(notice()).toBeUndefined();
      expect($("#map")!.hasAttribute("aria-describedby")).toBe(false);
      expect((card as unknown as ABCEmergencyMapCard).getGridOptions().min_rows).toBe(5);
      card.remove();
    }
    await open({ show_legend: false });
    expect((card as unknown as ABCEmergencyMapCard).getGridOptions().min_rows).toBe(6);
  });

  it("Show and Hide switch in place, keep the focus and leave the configuration", async () => {
    await open();
    const button = toggle();
    expect(button.getAttribute("aria-label")).toBe("Show the 2\u00a0hidden incidents");
    button.focus();
    button.click();
    await settle();
    expect(notice()).toBe("2 incidents shown at every zoom");
    // Point, tiny area and person; the large area needs no marker.
    expect(shownMarkers()).toBe(3);
    expect(root().activeElement).toBe(button);
    expect(button.textContent).toBe("Hide");
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "2 incidents now shown on the map"]);
    button.click();
    await settle();
    expect(shownMarkers()).toBe(0);
    expect(root().activeElement).toBe(button);
    await later();
    expect(spoken.at(-1)).toBe("2 incidents hidden at this zoom");
    expect(spoken).toHaveLength(3);
    expect(config().marker_min_zoom).toBe(12);
  });

  it("goes from the strip to a marker with one more button", async () => {
    await open();
    expect($(".hidden-incidents-go")).toBeNull();
    toggle().click();
    await settle();
    expect(toggle().nextElementSibling).toBe($(".hidden-incidents-go"));
    $(".hidden-incidents-go")!.click();
    expect(root().activeElement?.classList.contains("entity-marker")).toBe(true);
  });

  it("has one Tab stop for each incident while a small area has a marker", async () => {
    await open();
    // Two area openers.
    expect(tabStops()).toBe(2);
    toggle().click();
    await settle();
    // Large area, tiny area, point, person.
    expect(tabStops()).toBe(4);
    toggle().click();
    await settle();
    expect(tabStops()).toBe(2);
  });

  it("shows only while the present zoom would hide incidents, and changes after the zoom gesture", async () => {
    await open();
    toggle().click();
    await settle();
    card._map.setZoom(12, { animate: false });
    await settle();
    expect(notice()).toBe("2 incidents shown at every zoom");
    await new Promise((r) => setTimeout(r, 350));
    await settle();
    expect(notice()).toBeUndefined();
    await zoomTo(8);
    expect(notice()).toBe("2 incidents shown at every zoom");
    // Far out, the large area is too small as well and gets a marker.
    await zoomTo(2);
    expect(notice()).toBe("3 incidents shown at every zoom");
    expect(shownMarkers()).toBe(4);
  });

  it("keeps a marker for an area that is still too small at the limit", async () => {
    await open({ marker_min_zoom: 9, default_zoom: 9 });
    expect(notice()).toBeUndefined();
    expect(shownMarkers()).toBe(3);
    expect(spoken).toEqual(["3 entity markers displayed"]);
    await zoomTo(8);
    expect(shownMarkers()).toBe(0);
  });

  it("brings the incidents into the view when none of them is there", async () => {
    await open();
    card._map.setView([-20, 120], 8, { animate: false });
    await settle();
    expect(notice()).toBe("2 incidents hidden at this zoom");
    expect($(".hidden-incidents-line")).not.toBeNull();
    toggle().click();
    await later();
    expect(card._map.getBounds().contains([-34, 149])).toBe(true);
    expect(card._map.getBounds().contains([-33, 151])).toBe(true);
    expect($(".hidden-incidents-line")).toBeNull();
  });

  it("applies the limit again when the option changes", async () => {
    await open();
    toggle().click();
    await settle();
    card.setConfig({ ...config(), marker_min_zoom: 13 } as never);
    await settle();
    expect(notice()).toBe("2 incidents hidden at this zoom");
  });

  it("changes the hidden notice to French without replacing its focused control or repeating speech", async () => {
    const states = ALL();
    await open({}, states);
    const button = toggle();
    button.focus();
    card.hass = { ...hassFor(states), locale: { language: "fr" } };
    await settle();
    expect(notice()).toBe("2 incidents masqués à ce niveau de zoom");
    expect(button.textContent).toBe("Afficher");
    expect(root().activeElement).toBe(button);
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "2 incidents masqués à ce niveau de zoom"]);
  });

  it("does not repeat speech for time zone, date, clock or equivalent language changes", async () => {
    const states = ALL();
    await open({}, states);
    card.hass = { ...hassFor(states), locale: { language: "en-GB", time_zone: "local", time_format: "24", date_format: "DMY", number_format: "comma_decimal" } };
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom"]);
  });

  it("uses the final language once after a pending initial fit", async () => {
    const states = ALL();
    await mount({ marker_min_zoom: 12, auto_fit: false, default_zoom: 8 }, states);
    spoken.length = 0;
    listen();
    card.hass = { ...hassFor(states), locale: { language: "fr" } };
    await settle();
    expect(spoken).toEqual([]);
    await later();
    expect(spoken).toEqual(["2 incidents masqués à ce niveau de zoom"]);
  });

  it("holds an unchanged count through a long gesture and translates once at the end", async () => {
    const states = ALL();
    await open({}, states);
    card._map.fire("zoomstart");
    card.hass = { ...hassFor(states), locale: { language: "fr" } };
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom"]);
    card._map.fire("zoomend");
    await zoomTo(7);
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "2 incidents masqués à ce niveau de zoom"]);
  });

  it("does not speak the old count when the locale changes during a pending change", async () => {
    const states = ALL();
    await open({}, states);
    const next = Object.fromEntries(Object.entries(states).filter(([id]) => id !== "geo_location.point"));
    await push(next);
    card.hass = { ...hassFor(next), locale: { language: "fr" } };
    await settle();
    expect(spoken).toEqual(["2 incidents hidden at this zoom"]);
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "1 incident masqué à ce niveau de zoom"]);
  });

  it("excludes tiny areas only when their actual severity badge is placed", async () => {
    await open();
    const manager = (card as unknown as { _incidentManager: {representedAreas: Set<string>;onAreaPlacement():void} })._incidentManager;
    manager.representedAreas.add("geo_location.tiny");
    manager.onAreaPlacement();
    await settle();
    expect(notice()).toBe("1 incident hidden at this zoom");
    manager.representedAreas.clear();
    manager.onAreaPlacement();
    await settle();
    expect(notice()).toBe("2 incidents hidden at this zoom");
  });

  it("works in grouped mode", async () => {
    await open({ group_markers: true });
    expect(notice()).toBe("2 incidents hidden at this zoom");
    expect($$(".group-target")).toHaveLength(0);
    toggle().click();
    await settle();
    expect($$(".group-target").length).toBeGreaterThan(0);
    toggle().click();
    await settle();
    expect($$(".group-target")).toHaveLength(0);
  });
});

describe("#357 announcements", () => {
  const { "geo_location.fire": fire } = ALL();
  const states = (...ids: string[]) => ({ "geo_location.fire": fire, ...Object.fromEntries(ids.map((id) => [`geo_location.${id}`, point(id)])) });
  const replace = async (next: Record<string, unknown>) => {
    card.setConfig({ ...config(), entities: Object.keys(next) } as never);
    await push(next);
  };

  it("one of two replaced: silent, then Show names both present incidents", async () => {
    await open({}, states("a", "b"));
    await replace(states("a", "c"));
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom"]);
    toggle().click();
    await later();
    expect(spoken.at(-1)).toBe("2 incidents now shown on the map");
    expect(spoken).toHaveLength(2);
  });

  it("both replaced: silent, then Show counts the new ones", async () => {
    await open({}, states("a", "b"));
    await replace(states("c", "d"));
    await later();
    toggle().click();
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "2 incidents now shown on the map"]);
  });

  it("Show within a second of zooming out: only the answer to Show", async () => {
    await open({ marker_min_zoom: 9, default_zoom: 9 }, states("a", "b"));
    spoken.length = 0;
    await zoomTo(8);
    toggle().click();
    await later();
    await later();
    expect(spoken).toEqual(["2 incidents now shown on the map"]);
  });

  it("says once that nothing is hidden any more", async () => {
    await open({}, states("a", "b"));
    await replace(states());
    await later();
    await push(states());
    await later();
    expect(spoken).toEqual(["2 incidents hidden at this zoom", "No incidents hidden at this zoom"]);
  });
});
