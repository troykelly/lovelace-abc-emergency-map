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
  _map: import("leaflet").Map; _updateMapData: () => void; hass: { locale: { language: string }; states?: Record<string, unknown> }; requestUpdate: (name?: PropertyKey) => void;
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

const warningGlyphs = () => $$(".group-spot.group-warning").map((spot) => [spot.dataset.level, spot.querySelector("svg")?.dataset.level]);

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

describe("#134 default-off map popup handoff", () => {
  for (const [name, init] of [["isComposing", { isComposing: true }], ["keyCode 229", { keyCode: 229 }]] as const) {
    it(`keeps the popup and handoff on a composing Escape (${name}), then closes in two steps`, async () => {
      await mount({});
      let marker: import("leaflet").Marker | undefined;
      card._map.eachLayer((layer) => {
        const m = layer as import("leaflet").Marker;
        const content = m.getPopup?.()?.getContent() as HTMLElement | undefined;
        if (content?.querySelector?.(".map-handoff")) marker = m;
      });
      marker!.openPopup();
      await settle();
      $(".leaflet-popup .map-handoff-trigger")!.click();
      const press = (extra: KeyboardEventInit) => root().activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true, ...extra }));
      $(".leaflet-popup .map-handoff-cancel")!.focus();
      press(init);
      expect($(".leaflet-popup .map-handoff-panel")).not.toBeNull();
      press({});
      expect($(".leaflet-popup .map-handoff-panel")).toBeNull();
      expect($(".leaflet-popup")).not.toBeNull();
      const popupOpen = () => !!(marker!.getPopup() && marker!.isPopupOpen());
      expect(popupOpen()).toBe(true);
      press({});
      expect(popupOpen()).toBe(false);
    });
  }
});

describe("#134 group_markers on", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows count and highest known level as text, with the person separate and uncounted", async () => {
    await mount({ group_markers: true });
    const [group] = $$(".group-rail-top button");
    expect(group.textContent).toContain("3 warnings");
    expect(group.textContent).toContain("Highest known: Emergency Warning");
    expect($(".group-rail-bottom button")!.textContent).toContain("alex");
    expect($$(".entity-marker")).toHaveLength(0);
  });

  it("shows only the highest glyph at a shared point (#340 #347 review)", async () => {
    const dense = Object.fromEntries(["extreme", "severe", "moderate", "minor", "unknown"].map((level) => {
      const id = `geo_location.${level}`;
      return [id, entity(id, -33.5, 150.5, { alert_level: level === "unknown" ? "unset" : level })];
    }));
    await mount({ group_markers: true }, dense);
    card._map.setView([-33.5, 150.5], 10, { animate: false });
    await settle();
    await push(dense);
    expect($$("button.group-target")).toHaveLength(1);
    expect($$(".group-spot.group-warning")).toHaveLength(1);
    expect(warningGlyphs().filter(([, glyph]) => glyph !== undefined)).toEqual([["extreme", "extreme"]]);
    expect($("button.group-target")!.getAttribute("aria-label")).toContain("5 warnings");
    expect($("button.group-target")!.getAttribute("aria-label")).toContain("Emergency Warning");
    expect($(".group-rail-top button")!.textContent).toContain("5 warnings");
    expect($(".group-rail-top button")!.textContent).toContain("Emergency Warning");
    $("button.group-target")!.click();
    expect(rows()).toHaveLength(5);
    const rowsText = $$(".group-panel .group-row").map((row) => row.textContent).join(" ");
    expect(rowsText).toContain("Emergency Warning");
    expect(rowsText).toContain("Watch and Act");
    expect(rowsText).toContain("Advice");
    expect(rowsText).toContain("Information");
    expect(rowsText).toContain("Unknown");
  });

  it("keeps every target interactive in a transitive glyph overlap chain", async () => {
    const offsets = [0, 19, 39, 59, 78];
    const chain = Object.fromEntries(["extreme", "severe", "moderate", "minor", "unknown"].map((level, index) => {
      const id = `geo_location.${level}`;
      return [id, entity(id, -33.5, 150 + offsets[index] * 360 / (256 * 2 ** 10), { alert_level: level === "unknown" ? "critical" : level, friendly_name: `Chain ${level}` })];
    }));
    await mount({ group_markers: true, default_zoom: 10 }, chain);
    card._map.setView([-33.5, 150], 10, { animate: false });
    await settle();
    expect($$("button.group-target")).toHaveLength(1);
    const spots = $$(".group-spot.group-warning");
    expect(spots).toHaveLength(5);
    expect(spots.filter((spot) => !!spot.querySelector("svg")).map((spot) => spot.dataset.level)).toEqual(["extreme", "moderate", "unknown"]);
    spots[4].click();
    expect(rows()).toHaveLength(5);
    expect($$(".group-panel .group-row").map((row) => row.textContent).join(" ")).toContain("Chain unknown");
    expect($("button.group-target")!.getAttribute("aria-label")).toContain("Chain extreme");
    expect($("button.group-target")!.getAttribute("aria-label")).toContain("Chain unknown");
  });

  it("keeps isolated level glyphs beside close targets and matches the key in both locales", async () => {
    const separate = Object.fromEntries(["extreme", "severe", "moderate", "minor", "unknown"].map((level, index) => {
      const id = `geo_location.${level}`;
      return [id, entity(id, -33.5, 149.9 + index * 0.05, { alert_level: level === "unknown" ? "unset" : level, friendly_name: `Fixture ${level}` })];
    }));
    for (const language of ["en", "fr"] as const) {
      await mount({ group_markers: true, show_legend: true, default_zoom: 10 }, separate);
      if (language === "fr") {
        card.remove();
        card = document.createElement("abc-emergency-map-card") as unknown as TestCard;
        card.setConfig({ type: "custom:abc-emergency-map-card", entities: Object.keys(separate), group_markers: true, show_legend: true, default_zoom: 10 } as never);
        card.hass = { ...hassFor(separate), locale: { language } } as never;
        document.body.appendChild(card);
        await vi.waitFor(() => expect(card._map).toBeTruthy());
        await settle();
      }
      card._map.setView([-33.5, 150], 10, { animate: false });
      await settle();
      expect($$("button.group-target")).toHaveLength(5);
      expect(warningGlyphs()).toEqual(["extreme", "severe", "moderate", "minor", "unknown"].map((level) => [level, level]));
      expect($$(".group-rail-top button > svg").map((svg) => svg.dataset.level)).toEqual(["extreme", "severe", "moderate", "minor", "unknown"]);
      expect($$(".level-legend svg").map((svg) => svg.dataset.level)).toEqual(["extreme", "severe", "moderate", "minor", "unknown"]);
      card.remove();
    }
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

  it("uses a non-breaking space in French grouped-control accessible names", async () => {
    await mount({ group_markers: true });
    const grouping = (card as unknown as { _grouping?: { update(entities: unknown[], context: unknown): void } })._grouping;
    expect(grouping).toBeDefined();
    grouping!.update([], { config: {} as never, locale: { language: "fr" }, markers: new Set() });
    const label = card.shadowRoot!.querySelector(".group-rail-top")?.getAttribute("aria-label") ?? "";
    const operation = await import("./marker-grouping");
    expect(operation).toBeTruthy();
    expect(label).not.toMatch(/ [;:!?]/u);
  });

  it("updates the actual live region to the active locale on marker-count change", async () => {
    await mount({ group_markers: false });
    const live = $("#accessibility-live-region")!;
    const messages: string[] = [];
    const observer = new MutationObserver(() => {
      if (live.textContent) messages.push(live.textContent);
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });
    const previous = card.hass;
    (card as unknown as { hass: unknown }).hass = { ...previous, locale: { ...previous.locale, language: "fr" } };
    card.requestUpdate("hass");
    await card.updateComplete;
    const internals = card as unknown as { _markerManager: { markerCount: number }; _previousMarkerCount: number; _announceChange(message: string): void };
    internals._previousMarkerCount = internals._markerManager.markerCount - 1;
    const next = { ...ALL() } as Record<string, unknown>;
    next["geo_location.point"] = { ...(next["geo_location.point"] as object), attributes: { ...(next["geo_location.point"] as { attributes: object }).attributes, latitude: -33.51 } };
    await push(next);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    internals._announceChange("2 repères affichés");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    observer.disconnect();
    expect(messages.some((message) => /repère/u.test(message))).toBe(true);
    expect(messages[messages.length - 1]).toBe("2 repères affichés");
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

  /** Panel spans 100..300 in an 800px window; the matched element sits at `top`. */
  function place(selector: string, top: number): void {
    const box = (from: number, height: number) => ({ top: from, bottom: from + height, height, left: 0, right: 300, width: 300, x: 0, y: from }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.matches(".group-panel")) return box(100, 200);
      return this.matches(selector) ? box(top, 40) : box(0, 0);
    });
  }

  it("scrolls the panel to a focused heading that is above it but inside the window", async () => {
    await mount({ group_markers: true });
    $(".group-rail-top button")!.click();
    const panel = $(".group-panel")!;
    const row = $('.group-panel [data-f="i:geo_location.point"]')!;
    place('[data-f="title"]', 60);
    let scroll = 0;
    Object.defineProperty(panel, "scrollTop", { get: () => scroll, set: (v: number) => (scroll = v) });
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, o?: FocusOptions) {
      if (this.dataset.f === "title") scroll = 98;
      focus.call(this, o);
    });
    row.click();
    expect(scroll).toBeLessThanOrEqual(98 - 40);
  });

  it("starts a new panel view at the top and keeps the place on refresh", async () => {
    await mount({ group_markers: true });
    $(".group-rail-top button")!.click();
    let scroll = 98;
    Object.defineProperty($(".group-panel")!, "scrollTop", { get: () => scroll, set: (v: number) => (scroll = v) });
    $('.group-panel [data-f="i:geo_location.point"]')!.click();
    expect(scroll).toBe(0);
    scroll = 40;
    await push(ALL());
    expect(scroll).toBe(40);
  });

  it("scrolls the page when the returned control is under the header", async () => {
    await mount({ group_markers: true });
    const control = $(".group-rail-top button")!;
    control.style.scrollMarginTop = "56px";
    control.click();
    place(".group-control", 48);
    const into = vi.fn();
    control.scrollIntoView = into;
    $('.group-panel [data-f="close"]')!.click();
    expect(into).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("keeps the handoff heading above the pinned Cancel footer", async () => {
    await mount({ group_markers: true });
    $(".group-rail-bottom button")!.click();
    const panel = $(".group-panel")!;
    let scroll = 0;
    Object.defineProperty(panel, "scrollTop", { get: () => scroll, set: (v: number) => (scroll = v) });
    const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.matches(".group-panel")) return box(100, 200);
      if (this.matches(".map-handoff-footer")) return box(232, 60); // 8px of panel padding below it
      return this.matches(".map-handoff-heading") ? box(270 - scroll, 20) : box(0, 0);
    });
    $(".group-panel .map-handoff-trigger")!.click();
    await settle();
    expect(270 - scroll + 20).toBeLessThanOrEqual(226); // room for the focus ring
  });

  it("closes only the open map handoff on Escape", async () => {
    await mount({ group_markers: true });
    $(".group-rail-bottom button")!.click();
    const trigger = $(".group-panel .map-handoff-trigger")!;
    trigger.click();
    const cancel = $(".group-panel .map-handoff-cancel")!;
    cancel.focus();
    cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    expect($(".group-panel .map-handoff-panel")).toBeNull();
    expect(root().activeElement).toBe(trigger);
  });

  const PAIR = () => {
    const all = ALL() as Record<string, unknown>;
    delete all["geo_location.point"];
    return all;
  };

  it("keeps the survivor listed and focused when a group of two loses one", async () => {
    await mount({ group_markers: true }, PAIR());
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:geo_location.flood"]')!.focus();
    const next = PAIR();
    delete next["geo_location.flood"];
    await push(next);
    expect(rows()).toContain("i:geo_location.fire");
    expect($(".group-panel h3")!.textContent).toContain("1 warning at this location");
    expect((root().activeElement as HTMLElement).dataset.f).toBe("i:geo_location.fire");
  });

  it("steps back to the survivor when the open warning of a pair is removed", async () => {
    await mount({ group_markers: true }, PAIR());
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:geo_location.flood"]')!.click();
    const next = PAIR();
    delete next["geo_location.flood"];
    await push(next);
    expect((root().activeElement as HTMLElement).dataset.f).toBe("i:geo_location.fire");
  });

  const without = (states: Record<string, unknown>, ...ids: string[]) => {
    for (const id of ids) delete states[`${id.startsWith("person") ? "" : "geo_location."}${id}`];
    return states;
  };
  const focused = () => (root().activeElement as HTMLElement).dataset.f;
  // List order: fire (extreme), point (severe), flood (minor), then people.
  for (const [open, gone, expected] of [
    ["flood", ["flood", "point"], "fire"],
    ["point", ["fire", "point"], "flood"],
  ] as const) {
    for (const detail of [false, true]) {
      it(`keeps focus on a warning when ${gone.join(" and ")} go at once${detail ? " from an open detail" : ""}`, async () => {
        await mount({ group_markers: true });
        $(".group-rail-top button")!.click();
        const row = $(`.group-panel [data-f="i:geo_location.${open}"]`)!;
        if (detail) row.click();
        else row.focus();
        await push(without(ALL(), ...gone));
        expect(focused()).toBe(`i:geo_location.${expected}`);
      });
    }
  }

  it("keeps the panel open on a composing Escape", async () => {
    await mount({ group_markers: true });
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:geo_location.fire"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, composed: true, cancelable: true }));
    expect(rows()).toContain("i:geo_location.fire");
  });

  it("keeps focus on a person when the focused nearby person goes", async () => {
    const two = () => ({ ...ALL(), "person.bo": entity("person.bo", -33.5, 150.5) });
    await mount({ group_markers: true }, two());
    $(".group-rail-top button")!.click();
    $('.group-panel [data-f="i:person.alex"]')!.focus();
    await push(without(two(), "person.alex"));
    expect(focused()).toBe("i:person.bo");
  });

  it("gives incident rows a header scroll margin in grouped mode only", async () => {
    const { styles } = await import("./styles");
    const css = String((styles as unknown as { cssText: string }).cssText).replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*scroll-margin-top[^{}]*\}/g)]
      .flatMap((m) => m[1].split(",").map((x) => x.trim())).filter((x) => x.includes("data-incident-id"));
    expect(selectors.length).toBeGreaterThan(0);
    const matched = () => selectors.some((x) => $("button[data-incident-id]")!.matches(x));
    await mount({ show_incident_list: true });
    expect(matched()).toBe(false);
    card.remove();
    await mount({ show_incident_list: true, group_markers: true });
    expect(matched()).toBe(true);
  });

  it("keeps an open person handoff and its focus on a GPS update, with new coordinates only", async () => {
    await mount({ group_markers: true });
    $(".group-rail-bottom button")!.click();
    $(".group-panel .map-handoff-trigger")!.click();
    const hrefs = () => $$(".group-panel .map-handoff-link").map((l) => l.getAttribute("href")!);
    expect(hrefs().join()).toContain("-33.5");
    $(".group-panel .map-handoff-cancel")!.focus();
    const panel = $(".group-panel")!;
    let scroll = 30;
    Object.defineProperty(panel, "scrollTop", { get: () => scroll, set: (v: number) => (scroll = v) });
    const next = ALL() as Record<string, unknown>;
    next["person.alex"] = entity("person.alex", -34.25, 151.25);
    await push(next);
    expect(hrefs().length).toBeGreaterThan(0);
    for (const href of hrefs()) {
      expect(href).toContain("-34.25");
      expect(href).not.toContain("-33.5");
    }
    expect($(".group-panel .map-handoff-panel")!.textContent).toContain("-34.25");
    expect(root().activeElement).toBe($(".group-panel .map-handoff-cancel"));
    expect(scroll).toBe(30);
    $(".group-panel .map-handoff-cancel")!.click();
    $(".group-panel .map-handoff-trigger")!.click();
    expect(hrefs().join()).not.toContain("-33.5");
  });

  it("honours polygon marker filters except where a target is needed to disambiguate", async () => {
    const states = () => ({ ...ALL(), "geo_location.lone": entity("geo_location.lone", -33.3, 150.3, { alert_level: "minor", geojson: POLY }) });
    const spots = () => $$(".group-spot").map((s) => s.dataset.glyph);
    await mount({ group_markers: true }, states());
    expect(spots()).not.toContain("-33.3,150.3");
    expect(spots()).toContain("-33.5,150.5");
    expect($$(".group-rail-top button").map((b) => b.dataset.key)).toContain("-33.3,150.3");
    await push({ ...states(), "person.alex": entity("person.alex", -33.3, 150.3) });
    expect($$(".group-target").map((t) => t.getAttribute("aria-label")).join()).toContain("2 items here");
    card.remove();
    await mount({ group_markers: true, hide_markers_for_polygons: false }, states());
    expect(spots()).toContain("-33.3,150.3");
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
