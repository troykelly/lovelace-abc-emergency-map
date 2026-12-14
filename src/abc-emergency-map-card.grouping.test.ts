/**
 * Card-level tests for #134 (group_markers): real card, real Leaflet map.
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
const ALL = () => ({
  "geo_location.fire": entity("geo_location.fire", -33.5, 150.5, { alert_level: "extreme", geojson: POLY }),
  "geo_location.flood": entity("geo_location.flood", -33.5, 150.5, { alert_level: "minor", geojson: POLY }),
  "geo_location.point": entity("geo_location.point", -33.5, 150.5, { alert_level: "severe" }),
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
const rows = () => $$(".group-panel .group-row").map((r) => r.dataset.f);
const camera = () => [card._map.getCenter().lat, card._map.getCenter().lng, card._map.getZoom()];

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
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
});
afterEach(() => {
  card?.remove();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
  vi.unstubAllGlobals();
});

describe("#134 group_markers off (default)", () => {
  it("adds no grouping controls and keeps markers", async () => {
    await mount({});
    expect($(".group-rail")).toBeNull();
    expect($$(".entity-marker").length).toBeGreaterThan(0);
  });
});

describe("#134 group_markers on", () => {
  it("shows count and highest known level as text, with the person separate and uncounted", async () => {
    await mount({ group_markers: true });
    const [group] = $$(".group-rail-top button");
    expect(group.textContent).toContain("3 warnings");
    expect(group.textContent).toContain("Highest known: Emergency Warning");
    expect($(".group-rail-bottom button")!.textContent).toContain("alex");
    expect($$(".entity-marker")).toHaveLength(0);
  });

  it("merges the shared point into one target that offers the group and the person, without moving the camera", async () => {
    await mount({ group_markers: true });
    const targets = $$("button.group-target");
    expect(targets).toHaveLength(1);
    const before = camera();
    targets[0].click();
    expect(rows()).toHaveLength(2);
    expect($(".group-panel h3")!.textContent).toBe("2 items here");
    $(".group-panel .group-row")!.click();
    expect(rows()).toEqual(["i:geo_location.fire", "i:geo_location.point", "i:geo_location.flood", "i:person.alex"]);
    $('.group-panel [data-f="i:geo_location.fire"]')!.click();
    expect($(".group-panel")!.textContent).toContain("Emergency Warning");
    $('.group-panel [data-f="close"]')!.click();
    expect($(".group-panel")!.childElementCount).toBe(0);
    expect(root().activeElement).toBe(targets[0]);
    expect(camera()).toEqual(before);
  });

  it("opens the incident list row in the panel and returns focus to the row, camera unchanged", async () => {
    await mount({ group_markers: true, show_incident_list: true });
    const before = camera();
    const row = $<HTMLButtonElement>('[data-incident-id="geo_location.flood"]')!;
    row.click();
    expect($(".group-panel h3")!.textContent).toContain("flood");
    expect($$(".leaflet-popup")).toHaveLength(0);
    $('.group-panel [data-f="close"]')!.click();
    expect(root().activeElement).toBe(row);
    expect(camera()).toEqual(before);
  });

  it("lists every area that contains a tapped polygon point", async () => {
    await mount({ group_markers: true });
    const layers: Array<{ fire: (t: string, e: object) => void }> = [];
    card._map.eachLayer((l) => { if ((l as unknown as { feature?: unknown }).feature) layers.push(l as never); });
    layers[0].fire("click", { latlng: { lat: -33.4, lng: 150.4 }, originalEvent: { detail: 1, stopPropagation() {} } });
    expect(rows()).toEqual(["i:geo_location.fire", "i:geo_location.flood"]);
    expect($$(".leaflet-popup")).toHaveLength(0);
  });

  it("keeps focus on a logical neighbour on live removal and announces once", async () => {
    await mount({ group_markers: true });
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:geo_location.point"]')!.focus();
    const next = ALL() as Record<string, unknown>;
    delete next["geo_location.point"];
    const live = $("#accessibility-live-region")!;
    const said: string[] = [];
    new MutationObserver(() => { if (live.textContent) said.push(live.textContent); }).observe(live, { childList: true, characterData: true, subtree: true });
    await push(next);
    expect((root().activeElement as HTMLElement).dataset.f).toBe("i:geo_location.flood");
    expect($(".group-rail-top button")!.textContent).toContain("2 warnings");
    await push({ ...next });
    expect(said).toHaveLength(1);
  });

  it("moves focus to the next row when the open warning is removed", async () => {
    await mount({ group_markers: true });
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:geo_location.point"]')!.click();
    const next = ALL() as Record<string, unknown>;
    delete next["geo_location.point"];
    await push(next);
    expect((root().activeElement as HTMLElement).dataset.f).toBe("i:geo_location.flood");
  });

  it("keeps focus in the card when the focused warning area is removed", async () => {
    await mount({ group_markers: true });
    const opener = $$(".incident-keyboard-opener").find((o) => o.getAttribute("aria-label")!.startsWith("flood"))!;
    opener.focus();
    const next = ALL() as Record<string, unknown>;
    delete next["geo_location.flood"];
    await push(next);
    expect((root().activeElement as HTMLElement)?.closest(".group-rail, #map, .incident-keyboard-opener")).toBeTruthy();
  });

  it("closes the panel and focuses a remaining control when its last warning goes", async () => {
    const states = { "geo_location.point": ALL()["geo_location.point"], "person.alex": ALL()["person.alex"] };
    await mount({ group_markers: true }, states);
    $(".group-rail-top button")!.click();
    await push({ "person.alex": states["person.alex"] });
    expect($(".group-panel")!.childElementCount).toBe(0);
    expect(root().activeElement).toBe($(".group-rail-bottom button"));
  });

  it("separates the merged target into true positions when zoom no longer collides them", async () => {
    const states = ALL() as Record<string, unknown>;
    states["person.alex"] = entity("person.alex", -33.5, 150.503);
    await mount({ group_markers: true }, states);
    card._map.setView([-33.5, 150.5], 10, { animate: false });
    await settle();
    expect($$("button.group-target")).toHaveLength(1);
    expect($("button.group-target")!.getAttribute("aria-label")).toContain("nearby items");
    card._map.setView([-33.5, 150.5], 16, { animate: false });
    await settle();
    expect($$("button.group-target")).toHaveLength(2);
  });

  it("removes every grouping control and restores markers when switched off", async () => {
    await mount({ group_markers: true });
    card.setConfig({ type: "custom:abc-emergency-map-card", entities: Object.keys(ALL()) } as never);
    await push(ALL());
    expect($("button.group-target")).toBeNull();
    expect($(".group-rail")).toBeNull();
    expect($$(".entity-marker").length).toBeGreaterThan(0);
  });
});
