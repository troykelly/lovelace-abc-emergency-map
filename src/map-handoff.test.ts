import { describe, it, expect, vi } from "vitest";
import { bindHandoffFit, buildMapLinks, createMapHandoff, detectMapPlatform, validHandoffCoordinates } from "./map-handoff";
import { createPopupContent, EntityMarkerManager, popupKey, replacePopupContent } from "./entity-markers";
import { createZonePopup } from "./zone-renderer";
import type { EntityMarkerData } from "./types";

const LAT = -33.71234;
const LON = 150.31234;

function mount(el: HTMLElement): HTMLElement {
  document.body.appendChild(el);
  return el;
}

function anchors(root: ParentNode): HTMLAnchorElement[] {
  return Array.from(root.querySelectorAll("a"));
}

/** True if any attribute in the subtree contains a coordinate digit string. */
function coordinatesInAttributes(root: Element): boolean {
  const needles = ["33.71", "150.31"];
  const all = [root, ...Array.from(root.querySelectorAll("*"))];
  return all.some((el) => Array.from(el.attributes).some((a) => needles.some((n) => a.value.includes(n))));
}

describe("detectMapPlatform (#139)", () => {
  it("chooses the app link by user agent only", () => {
    expect(detectMapPlatform("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("android");
    expect(detectMapPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)")).toBe("ios");
    expect(detectMapPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)", 5)).toBe("ios");
    expect(detectMapPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)", 0)).toBe("other");
    expect(detectMapPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other");
  });
});

describe("validHandoffCoordinates (#139)", () => {
  it("accepts only finite in-range numbers", () => {
    expect(validHandoffCoordinates(LAT, LON)).toBe(true);
    expect(validHandoffCoordinates(90, 180)).toBe(true);
    expect(validHandoffCoordinates(91, 0)).toBe(false);
    expect(validHandoffCoordinates(0, -181)).toBe(false);
    expect(validHandoffCoordinates(Number.NaN, 0)).toBe(false);
    expect(validHandoffCoordinates(Infinity, 0)).toBe(false);
    expect(validHandoffCoordinates("-33.7", 150)).toBe(false);
    expect(validHandoffCoordinates(undefined, undefined)).toBe(false);
  });
});

describe("buildMapLinks (#139)", () => {
  it("offers only a browser link on desktop", () => {
    const links = buildMapLinks(LAT, LON, "other");
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe("https://www.openstreetmap.org/?mlat=-33.71234&mlon=150.31234#map=16/-33.71234/150.31234");
    expect(links[0].newTab).toBe(true);
    expect(links[0].primary).toBe(true);
  });

  it("puts the platform app first and keeps the browser fallback", () => {
    const ios = buildMapLinks(LAT, LON, "ios");
    expect(ios.map((l) => l.href)).toEqual([
      "https://maps.apple.com/?ll=-33.71234,150.31234&q=-33.71234,150.31234",
      "https://www.openstreetmap.org/?mlat=-33.71234&mlon=150.31234#map=16/-33.71234/150.31234",
    ]);
    const android = buildMapLinks(LAT, LON, "android");
    expect(android[0].href).toBe("geo:-33.71234,150.31234?q=-33.71234,150.31234");
    expect(android[1].href).toContain("openstreetmap.org");
  });

  it("never requests directions", () => {
    for (const platform of ["ios", "android", "other"] as const) {
      for (const link of buildMapLinks(LAT, LON, platform)) {
        expect(link.href).not.toMatch(/daddr|saddr|directions|dirflg|route/i);
      }
    }
  });
});

describe("createMapHandoff (#139)", () => {
  it("holds no coordinates in any link or attribute before activation", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "ios"));
    expect(anchors(root)).toHaveLength(0);
    expect(coordinatesInAttributes(root)).toBe(false);
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    expect(trigger.textContent).toContain("View in another map");
    expect(trigger.type).toBe("button");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    root.remove();
  });

  it("expands on activation with caution, disclosure and view-only links", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "android"));
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const panel = root.querySelector(".map-handoff-panel") as HTMLElement;
    expect(panel.id).toBe(trigger.getAttribute("aria-controls"));
    expect(panel.getAttribute("role")).toBe("region");
    expect(panel.textContent).toContain("does not check whether this place, or a route to it, is safe");
    expect(panel.textContent).toContain("In danger, call 000");
    expect(panel.textContent).toContain("The name and entity ID are not sent");
    expect(panel.textContent).toContain("If no maps app opens, use the browser link.");
    expect(panel.textContent).not.toMatch(/safe route|all clear|safe to travel/i);
    const links = anchors(panel);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "geo:-33.71234,150.31234?q=-33.71234,150.31234",
      "https://www.openstreetmap.org/?mlat=-33.71234&mlon=150.31234#map=16/-33.71234/150.31234",
    ]);
    for (const a of links) expect(a.rel).toBe("noopener noreferrer");
    expect(links[1].target).toBe("_blank");
    expect(document.activeElement).toBe(panel.querySelector(".map-handoff-heading"));
    root.remove();
  });

  it("Cancel removes the links and returns focus to the trigger", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "other"));
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    (root.querySelector("button.map-handoff-cancel") as HTMLButtonElement).click();
    expect(root.querySelector(".map-handoff-panel")).toBeNull();
    expect(anchors(root)).toHaveLength(0);
    expect(coordinatesInAttributes(root)).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
    root.remove();
  });

  it("Escape in the panel collapses it without closing the popup", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "other"));
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    const heading = root.querySelector(".map-handoff-heading") as HTMLElement;
    heading.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.body.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
    expect(root.querySelector(".map-handoff-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    root.remove();
  });

  it("Cancel does not let the click reach the map, which would close the popup", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "other"));
    (root.querySelector("button.map-handoff-trigger") as HTMLButtonElement).click();
    const outer = vi.fn();
    document.body.addEventListener("click", outer);
    (root.querySelector("button.map-handoff-cancel") as HTMLButtonElement).click();
    document.body.removeEventListener("click", outer);
    expect(outer).not.toHaveBeenCalled();
    root.remove();
  });

  it("keeps an expanded popup inside the map and resets on collapse", () => {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    popup.getBoundingClientRect = () => ({ top: -300 }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 80, height: 400 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    bindHandoffFit(map, popup);
    // The collapsed popup is placed on open too, once per open (#139 collapsed rework).
    expect(map.panBy).toHaveBeenCalledTimes(2);
    map.panBy.mockClear();
    const trigger = content.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    expect(content.style.maxHeight).toBe("344px");
    expect(content.style.overflowY).toBe("auto");
    expect(map.panBy).toHaveBeenCalledTimes(1);
    expect(map.panBy).toHaveBeenCalledWith([0, -388], { animate: false });
    trigger.click();
    // Collapsed keeps the same height cap, so a long title never outgrows the map (#139 collapsed rework).
    expect(content.style.maxHeight).toBe("344px");
    popup.remove();
  });

  it("lifts a popup that the height cap left below the map, to the same place as a later open (#298)", () => {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    // 320x320: map 63..313. The cap shrank the popup from the top, so it hangs below the map.
    let shift = 0;
    popup.getBoundingClientRect = () => ({ top: 148 - shift, bottom: 330 - shift }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 63, bottom: 313, height: 250 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn((o: [number, number]) => { shift += o[1]; }) };
    bindHandoffFit(map, popup);
    expect(map.panBy).toHaveBeenCalledTimes(1);
    expect(map.panBy).toHaveBeenCalledWith([0, 77], { animate: false });
    popup.remove();
  });

  it("leaves a popup that sits inside the map where it is (#298)", () => {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    popup.getBoundingClientRect = () => ({ top: 148, bottom: 281 }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 63, bottom: 313, height: 250 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    expect(map.panBy).not.toHaveBeenCalled();
    popup.remove();
  });

  it("keeps the expanded popup below a top-right count badge it shares columns with", () => {
    const wrapper = mount(document.createElement("div"));
    const badge = document.createElement("div");
    badge.className = "badge-top-right";
    badge.getBoundingClientRect = () => ({ left: 260, right: 300, top: 90, bottom: 110 }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 80, height: 400 }) as DOMRect;
    wrapper.append(badge, container);
    const popup = document.createElement("div");
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    container.appendChild(popup);
    popup.getBoundingClientRect = () => ({ top: 100, left: 90, right: 290 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    (content.querySelector("button.map-handoff-trigger") as HTMLButtonElement).click();
    expect(map.panBy).toHaveBeenCalledWith([0, -18], { animate: false });
    expect(content.style.maxHeight).toBe("314px");
    wrapper.remove();
  });

  it("fits again on the next frame when the size was not final at click time", () => {
    vi.useFakeTimers();
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    let top = 300;
    popup.getBoundingClientRect = () => ({ top }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 80, height: 400 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    (content.querySelector("button.map-handoff-trigger") as HTMLButtonElement).click();
    expect(map.panBy).not.toHaveBeenCalled();
    top = -200;
    vi.advanceTimersToNextFrame();
    expect(map.panBy).toHaveBeenCalledWith([0, -288], { animate: false });
    vi.useRealTimers();
    popup.remove();
  });

  it("activating the trigger again collapses the panel", () => {
    const root = mount(createMapHandoff(LAT, LON, undefined, "other"));
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    trigger.click();
    expect(root.querySelector(".map-handoff-panel")).toBeNull();
    root.remove();
  });

  it("gives a reason and no trigger for invalid coordinates", () => {
    const root = createMapHandoff(212.4, LON, undefined, "ios");
    expect(root.querySelector("button")).toBeNull();
    expect(anchors(root)).toHaveLength(0);
    expect(root.textContent).toBe("No map link: coordinates are not valid.");
  });

  it("uses French text for a French locale", () => {
    const root = mount(createMapHandoff(LAT, LON, { language: "fr" } as never, "other"));
    const trigger = root.querySelector("button.map-handoff-trigger") as HTMLButtonElement;
    expect(trigger.textContent).toContain("Voir dans une autre carte");
    trigger.click();
    expect(root.textContent).toContain("appelez le 000");
    root.remove();
  });
});

function marker(overrides: Partial<EntityMarkerData>): EntityMarkerData {
  return {
    entityId: "person.alex",
    domain: "person",
    name: "Alex",
    latitude: LAT,
    longitude: LON,
    state: "home",
    lastUpdated: "2026-01-01T00:00:00Z",
    ...overrides,
  } as EntityMarkerData;
}

describe("popup integration (#139)", () => {
  it("adds the trigger to person and device_tracker popups", () => {
    expect(createPopupContent(marker({})).querySelector(".map-handoff-trigger")).not.toBeNull();
    expect(
      createPopupContent(marker({ entityId: "device_tracker.phone", domain: "device_tracker" })).querySelector(".map-handoff-trigger")
    ).not.toBeNull();
  });

  it("never adds a map handoff to a geo_location incident or warning", () => {
    const plain = createPopupContent(marker({ entityId: "geo_location.fire", domain: "geo_location" }));
    expect(plain.querySelector(".map-handoff")).toBeNull();
    const incident = createPopupContent(
      marker({
        entityId: "geo_location.fire",
        domain: "geo_location",
        incidentDetails: { alert_level: "extreme", event_type: "Bushfire" } as never,
      })
    );
    expect(incident.querySelector(".map-handoff")).toBeNull();
  });

  it("gives a reason and no trigger or link for a device with missing or non-numeric coordinates", () => {
    for (const bad of [undefined, null, "", "abc", NaN]) {
      const root = createMapHandoff(bad as never, LON, undefined, "ios");
      expect(root.querySelector("button")).toBeNull();
      expect(anchors(root)).toHaveLength(0);
      expect(root.textContent).toBe("No map link: coordinates are not valid.");
    }
    const popup = createPopupContent(marker({ entityId: "device_tracker.phone", domain: "device_tracker", latitude: undefined as never }));
    expect(popup.querySelector(".map-handoff-trigger")).toBeNull();
  });

  it("adds the trigger to a zone popup, and a reason for an invalid zone", () => {
    const zone = { entityId: "zone.school", name: "School", latitude: LAT, longitude: LON, radius: 250, passive: false };
    expect(createZonePopup(zone as never).querySelector(".map-handoff-trigger")).not.toBeNull();
    const bad = createZonePopup({ ...zone, latitude: 212.4 } as never);
    expect(bad.querySelector("button")).toBeNull();
    expect(bad.textContent).toContain("No map link: coordinates are not valid.");
  });

  it("moves focus into new popup content when the old content had focus", () => {
    let content: HTMLElement = mount(createPopupContent(marker({})));
    const layer = {
      setPopupContent: (next: HTMLElement) => {
        content.replaceWith(next);
        content = next;
      },
      getPopup: () => ({ getContent: () => content }),
    };
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    expect(content.contains(document.activeElement)).toBe(true);
    replacePopupContent(layer, createPopupContent(marker({ latitude: -33.8 })));
    expect(document.activeElement).toBe(content.querySelector(".map-handoff-trigger"));
    content.remove();
  });
});

describe("marker refresh lifecycle (#139)", () => {
  async function setup() {
    const leaflet = (await import("leaflet")).default;
    const original = (globalThis as { L?: unknown }).L;
    (globalThis as { L?: unknown }).L = leaflet;
    const host = document.createElement("div");
    host.style.width = "400px";
    host.style.height = "400px";
    document.body.appendChild(host);
    const map = leaflet.map(host).setView([LAT, LON], 12);
    const manager = new EntityMarkerManager(map);
    const popupContent = () => host.querySelector<HTMLElement>(".leaflet-popup-content")?.firstElementChild as HTMLElement;
    const cleanup = () => {
      manager.clear();
      map.remove();
      host.remove();
      (globalThis as { L?: unknown }).L = original;
    };
    return { manager, popupContent, host, map, cleanup };
  }

  it("keeps an expanded handoff open and focused when only last_updated changes", async () => {
    const { manager, popupContent, cleanup } = await setup();
    try {
      manager.updateMarkers([marker({ lastUpdated: "2026-01-01T00:00:00Z" })]);
      manager.openMarkerPopup("person.alex");
      (popupContent().querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
      const before = popupContent();
      const panel = before.querySelector(".map-handoff-panel") as HTMLElement;
      const link = panel.querySelector("a") as HTMLAnchorElement;
      const href = link.href;
      expect(panel).not.toBeNull();
      const focused = document.activeElement;

      manager.updateMarkers([marker({ lastUpdated: "2026-01-01T00:05:00Z" })]);

      expect(popupContent()).toBe(before);
      expect(popupContent().querySelector(".map-handoff-panel")).toBe(panel);
      expect(panel.querySelector("a")).toBe(link);
      expect(link.href).toBe(href);
      expect(document.activeElement).toBe(focused);
    } finally {
      cleanup();
    }
  });

  it("tears the panel down when the coordinates really change", async () => {
    const { manager, popupContent, cleanup } = await setup();
    try {
      manager.updateMarkers([marker({})]);
      manager.openMarkerPopup("person.alex");
      (popupContent().querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
      manager.updateMarkers([marker({ latitude: -33.8 })]);
      expect(popupContent().querySelector(".map-handoff-panel")).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("tears the panel down when the marker stops being eligible for a handoff", async () => {
    const { manager, popupContent, cleanup } = await setup();
    try {
      manager.updateMarkers([marker({})]);
      manager.openMarkerPopup("person.alex");
      (popupContent().querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
      manager.updateMarkers([marker({ domain: "geo_location" })]);
      expect(popupContent().querySelector(".map-handoff")).toBeNull();
    } finally {
      cleanup();
    }
  });
});

describe("popupKey (#139)", () => {
  it("ignores a state timestamp that no popup renders, but not the rendered incident update time", () => {
    const base = marker({ entityId: "geo_location.fire", domain: "geo_location", incidentDetails: { updated: "2026-01-01T00:00:00Z" } as never });
    expect(popupKey(base)).toBe(popupKey({ ...base, lastUpdated: "2026-02-02T00:00:00Z" }));
    expect(popupKey(base)).not.toBe(popupKey({ ...base, incidentDetails: { updated: "2026-01-01T00:09:00Z" } as never }));
  });
});

describe("one scrolling disclosure flow (#139 rework)", () => {
  function popupWith(platform: "android" | "other" = "android", box = { top: 80, height: 320 }) {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    content.appendChild(createMapHandoff(LAT, LON, undefined, platform));
    popup.appendChild(content);
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: box.top, height: box.height }) as DOMRect;
    popup.getBoundingClientRect = () => ({ top: box.top + 20 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    return { popup, content, map };
  }
  const size = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  };

  it("keeps links and the fallback instruction in one flow, with only a footer for Cancel and the cue", () => {
    const { popup, content } = popupWith();
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    const panel = content.querySelector(".map-handoff-panel") as HTMLElement;
    const kids = Array.from(panel.children).map((c) => c.className.split(" ")[0]);
    expect(kids).toEqual([
      "map-handoff-heading", "map-handoff-caution", "map-handoff-note", "map-handoff-note",
      "map-handoff-link", "map-handoff-link", "map-handoff-note",
    ]);
    const footer = content.querySelector(".map-handoff-footer") as HTMLElement;
    expect(footer.parentElement).toBe(panel.parentElement);
    expect(panel.querySelector(".map-handoff-footer")).toBeNull();
    expect(Array.from(footer.children).map((c) => c.className)).toEqual(["map-handoff-cue", "map-handoff-cancel"]);
    expect(footer.querySelector(".map-handoff-cue")?.getAttribute("aria-hidden")).toBe("true");
    expect(footer.querySelector(".map-handoff-cue")?.textContent).toBe("More below ▾ Scroll for links");
    popup.remove();
  });

  it("makes the scroll area a focusable named region only while expanded", () => {
    const { popup, content } = popupWith();
    const trigger = content.querySelector(".map-handoff-trigger") as HTMLButtonElement;
    expect(content.hasAttribute("tabindex")).toBe(false);
    trigger.click();
    expect(content.getAttribute("tabindex")).toBe("0");
    expect(content.getAttribute("role")).toBe("region");
    expect(content.getAttribute("aria-label")).toBe("Place details and map handoff");
    trigger.click();
    expect(content.hasAttribute("tabindex")).toBe(false);
    expect(content.hasAttribute("role")).toBe(false);
    expect(content.hasAttribute("aria-label")).toBe(false);
    popup.remove();
  });

  it("shows the cue only while more content is below, and tracks scrolling", () => {
    const { popup, content } = popupWith();
    size(content, 600, 260);
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    const cue = content.querySelector(".map-handoff-cue") as HTMLElement;
    expect(cue.hidden).toBe(false);
    content.scrollTop = 340;
    content.dispatchEvent(new Event("scroll"));
    expect(cue.hidden).toBe(true);
    content.scrollTop = 100;
    content.dispatchEvent(new Event("scroll"));
    expect(cue.hidden).toBe(false);
    popup.remove();
  });

  it("hides the cue when everything fits", () => {
    const { popup, content } = popupWith();
    size(content, 250, 260);
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    expect((content.querySelector(".map-handoff-cue") as HTMLElement).hidden).toBe(true);
    popup.remove();
  });

  it("scrolls back to the top on expand", () => {
    const { popup, content } = popupWith();
    content.scrollTop = 50;
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    expect(content.scrollTop).toBe(0);
    popup.remove();
  });

  it("Escape on the scroll area collapses the panel once, then the next Escape reaches the map", () => {
    const { popup, content } = popupWith();
    const trigger = content.querySelector(".map-handoff-trigger") as HTMLButtonElement;
    trigger.click();
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    const first = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    content.dispatchEvent(first);
    expect(outer).not.toHaveBeenCalled();
    expect(first.defaultPrevented).toBe(true);
    expect(content.querySelector(".map-handoff-panel")).toBeNull();
    expect(content.querySelector(".map-handoff-footer")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    const second = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    trigger.dispatchEvent(second);
    expect(outer).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
    document.body.removeEventListener("keydown", outer);
    popup.remove();
  });
});

describe("collapsed placement at 320x320 (#139 collapsed rework)", () => {
  const LONG = "Kitchen tablet in the downstairs hallway of the family home";
  function setup(top: () => number) {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    const title = document.createElement("h3");
    title.textContent = LONG;
    content.append(title, createMapHandoff(LAT, LON, undefined, "other"));
    popup.appendChild(content);
    popup.getBoundingClientRect = () => ({ top: top(), left: 40, right: 240 }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 100, height: 320 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    return { popup, content, map };
  }

  it("pans the initial collapsed popup below the map top and caps its height", () => {
    const { popup, content, map } = setup(() => 20);
    bindHandoffFit(map, popup);
    expect(map.panBy).toHaveBeenCalledWith([0, -88], { animate: false });
    expect(content.style.maxHeight).toBe("264px");
    expect(content.style.overflowY).toBe("auto");
    expect(content.hasAttribute("tabindex")).toBe(false);
    popup.remove();
  });

  it("leaves a collapsed popup that already fits where it is", () => {
    const { popup, map } = setup(() => 150);
    bindHandoffFit(map, popup);
    expect(map.panBy).not.toHaveBeenCalled();
    popup.remove();
  });

  it("re-fits after Cancel and after the first Escape, with the same tab targets and no coordinates", () => {
    for (const how of ["cancel", "escape"]) {
      let top = 150;
      const { popup, content, map } = setup(() => top);
      bindHandoffFit(map, popup);
      (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
      map.panBy.mockClear();
      top = 30; // collapsed layout puts the popup top above the map top
      if (how === "cancel") (content.querySelector(".map-handoff-cancel") as HTMLButtonElement).click();
      else content.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(map.panBy).toHaveBeenCalledWith([0, -78], { animate: false });
      expect(content.style.maxHeight).toBe("264px");
      expect(document.activeElement).toBe(content.querySelector(".map-handoff-trigger"));
      expect(content.querySelectorAll("button, a, [tabindex]")).toHaveLength(1);
      expect(content.hasAttribute("tabindex")).toBe(false);
      expect(coordinatesInAttributes(popup)).toBe(false);
      popup.remove();
    }
  });

  it("shows the title again after Cancel from a scrolled panel", () => {
    const { popup, content } = setup(() => 150);
    (content.querySelector(".map-handoff-trigger") as HTMLButtonElement).click();
    content.scrollTop = 120;
    (content.querySelector(".map-handoff-cancel") as HTMLButtonElement).click();
    expect(content.scrollTop).toBe(0);
    popup.remove();
  });

  it("fits the initial collapsed popup again on the next frame", () => {
    vi.useFakeTimers();
    let top = 150;
    const { popup, map } = setup(() => top);
    bindHandoffFit(map, popup);
    top = -40;
    vi.advanceTimersToNextFrame();
    expect(map.panBy).toHaveBeenCalledWith([0, -148], { animate: false });
    vi.useRealTimers();
    popup.remove();
  });

  it("re-fits on move end during the settle window, but not after it or once closed", () => {
    vi.useFakeTimers();
    let top = 150;
    const { popup, map } = setup(() => top);
    const handlers: Array<() => void> = [];
    const m = { ...map, on: vi.fn((_e: string, f: () => void) => handlers.push(f)), off: vi.fn() };
    bindHandoffFit(m, popup);
    expect(m.on).toHaveBeenCalledWith("moveend", expect.any(Function));
    top = -40; // a running map animation moved the popup out after the first fit
    handlers[0]();
    expect(m.panBy).toHaveBeenCalledWith([0, -148], { animate: false });
    vi.advanceTimersByTime(1500); // also flushes the next-frame fit
    m.panBy.mockClear();
    handlers[0](); // later user pan: no snap back
    expect(m.panBy).not.toHaveBeenCalled();
    expect(m.off).toHaveBeenCalledWith("moveend", handlers[0]);
    vi.useRealTimers();
    popup.remove();
  });

  it("does nothing to a popup with no handoff", () => {
    const popup = mount(document.createElement("div"));
    const content = document.createElement("div");
    content.className = "leaflet-popup-content";
    popup.appendChild(content);
    popup.getBoundingClientRect = () => ({ top: -50 }) as DOMRect;
    const container = document.createElement("div");
    container.getBoundingClientRect = () => ({ top: 100, height: 320 }) as DOMRect;
    const map = { getContainer: () => container, panBy: vi.fn() };
    bindHandoffFit(map, popup);
    expect(map.panBy).not.toHaveBeenCalled();
    expect(content.style.maxHeight).toBe("");
    popup.remove();
  });
});
