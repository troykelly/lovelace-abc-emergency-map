/** A keyboard-focused marker must stay visible without a camera change (#129). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOCUS_NAME_ATTR, FOCUS_PROXY_ATTR, restoreMarkerPlace, revealFocusedMarker } from "./focus-reveal";

type Box = { left: number; top: number; width: number; height: number };
const rect = (b: Box) => ({ ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height }) as DOMRect;

/** A 300x300 map with one popup and one focused 40px marker whose margins move it. */
function setup(at: { left: number; top: number }, popup: Box = { left: 60, top: 60, width: 180, height: 180 }) {
  const wrapper = document.createElement("div");
  const container = document.createElement("div");
  const surface = document.createElement("div");
  surface.className = "leaflet-popup-content-wrapper";
  const marker = document.createElement("div");
  marker.className = "leaflet-marker-icon incident-keyboard-opener";
  marker.tabIndex = 0;
  marker.setAttribute(FOCUS_NAME_ATTR, "Creek fire");
  marker.style.marginLeft = "-20px";
  marker.style.marginTop = "-20px";
  container.append(surface, marker);
  wrapper.appendChild(container);
  document.body.appendChild(wrapper);
  container.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 300, height: 300 });
  surface.getBoundingClientRect = () => rect(popup);
  marker.getBoundingClientRect = () => rect({
    left: at.left + (parseFloat(marker.style.marginLeft) + 20),
    top: at.top + (parseFloat(marker.style.marginTop) + 20),
    width: 40,
    height: 40,
  });
  marker.focus();
  return { container, marker, popup: rect(popup) };
}

afterEach(() => { document.body.innerHTML = ""; });

describe("revealFocusedMarker", () => {
  it.each([
    ["covered by the popup", { left: 100, top: 120 }],
    ["outside the map", { left: 900, top: 700 }],
  ])("moves a marker that is %s to a clear spot with its name", (_why, at) => {
    const { container, marker, popup } = setup(at);
    revealFocusedMarker(container);
    const b = marker.getBoundingClientRect();
    expect(b.left >= 0 && b.top >= 0 && b.right <= 300 && b.bottom <= 300).toBe(true);
    expect(b.right <= popup.left || b.left >= popup.right || b.bottom <= popup.top || b.top >= popup.bottom).toBe(true);
    expect(marker.textContent).toBe("Creek fire");
    expect(document.activeElement).toBe(marker);
  });

  it("leaves a clear marker on its place", () => {
    const { container, marker } = setup({ left: 8, top: 8 }, { left: 100, top: 100, width: 100, height: 100 });
    revealFocusedMarker(container);
    expect(marker.hasAttribute(FOCUS_PROXY_ATTR)).toBe(false);
    expect(marker.style.marginLeft).toBe("-20px");
  });

  it("restores the place exactly, and only once moved", () => {
    const { container, marker } = setup({ left: 100, top: 120 });
    revealFocusedMarker(container);
    revealFocusedMarker(container);
    expect(marker.querySelectorAll("span")).toHaveLength(1);
    restoreMarkerPlace(marker);
    restoreMarkerPlace(marker);
    expect([marker.style.marginLeft, marker.style.marginTop, marker.textContent]).toEqual(["-20px", "-20px", ""]);
  });

  it("does not move the marker when no spot is clear", () => {
    const { container, marker } = setup({ left: 100, top: 120 }, { left: 0, top: 0, width: 300, height: 300 });
    revealFocusedMarker(container);
    expect(marker.hasAttribute(FOCUS_PROXY_ATTR)).toBe(false);
    expect(marker.style.marginLeft).toBe("-20px");
  });

  it("undoes the native focus scroll of the clipped map", () => {
    const { container } = setup({ left: 8, top: 8 });
    container.scrollLeft = 40;
    revealFocusedMarker(container);
    expect(container.scrollLeft).toBe(0);
  });

  it.each([
    ["clear", { left: 8, top: 8 }],
    ["hidden", { left: 100, top: 120 }],
  ])("scrolls the page for a %s marker only on the reader's own action", (_kind, at) => {
    const { container, marker } = setup(at, { left: 100, top: 100, width: 100, height: 100 });
    const scrollIntoView = vi.fn();
    marker.scrollIntoView = scrollIntoView;
    revealFocusedMarker(container);
    expect(scrollIntoView).not.toHaveBeenCalled();
    revealFocusedMarker(container, { scroll: true });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });
});
