/**
 * A keyboard-focused marker stays on its geographic place. When that place is
 * hidden, a separate non-geographic control shows the selection (#129).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FOCUS_LABEL_ATTR,
  FOCUS_SELECTED_ATTR,
  removeSelectionControl,
  revealFocusedMarker,
} from "./focus-reveal";

type Box = { left: number; top: number; width: number; height: number };
const rect = (b: Box) => ({ ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height }) as DOMRect;
type Edges = { left: number; top: number; right: number; bottom: number };
const apart = (a: Edges, b: Edges) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;

const native = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  // happy-dom has no layout: a control takes its set place and width.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.className !== "focus-selection" && !this.classList.contains("focus-selection")) return native.call(this);
    return rect({
      left: parseFloat(this.style.left) || 0,
      top: parseFloat(this.style.top) || 0,
      width: parseFloat(this.style.width) || 0,
      height: 36,
    });
  };
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = native;
  document.body.innerHTML = "";
});

/** A 300x300 map with one popup, the attribution and one focused 40px marker. */
function setup(at: { left: number; top: number }, popup: Box = { left: 60, top: 40, width: 180, height: 160 }) {
  const wrapper = document.createElement("div");
  const container = document.createElement("div");
  const surface = document.createElement("div");
  surface.className = "leaflet-popup-content-wrapper";
  const attribution = document.createElement("div");
  attribution.className = "leaflet-control leaflet-control-attribution";
  const marker = document.createElement("div");
  marker.className = "leaflet-marker-icon incident-keyboard-opener";
  marker.tabIndex = 0;
  marker.setAttribute(FOCUS_LABEL_ATTR, "Keyboard selection: Creek fire");
  marker.setAttribute("aria-label", "Creek fire, show details");
  marker.style.cssText = "margin-left: -20px; margin-top: -20px; transform: translate3d(1px, 2px, 0)";
  container.append(surface, attribution, marker);
  wrapper.appendChild(container);
  document.body.appendChild(wrapper);
  container.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 300, height: 300 });
  surface.getBoundingClientRect = () => rect(popup);
  attribution.getBoundingClientRect = () => rect({ left: 100, top: 280, width: 200, height: 20 });
  marker.getBoundingClientRect = () => rect({ ...at, width: 40, height: 40 });
  marker.focus();
  const control = () => container.querySelector<HTMLButtonElement>("button.focus-selection");
  return { container, marker, control, popup: rect(popup), attribution: rect({ left: 100, top: 280, width: 200, height: 20 }) };
}

describe("revealFocusedMarker", () => {
  it.each([
    ["covered by the popup", { left: 100, top: 100 }],
    ["outside the map", { left: 900, top: 700 }],
    ["under the attribution", { left: 250, top: 270 }],
  ])("shows a separate control for a marker %s and never moves the marker", (_why, at) => {
    const { container, marker, control, popup, attribution } = setup(at);
    const style = marker.getAttribute("style");
    revealFocusedMarker(container);
    expect(marker.getAttribute("style")).toBe(style);
    expect(marker.children).toHaveLength(0);
    expect(document.activeElement).toBe(marker);
    expect(marker.hasAttribute(FOCUS_SELECTED_ATTR)).toBe(true);
    const button = control()!;
    expect(button.textContent).toBe("Keyboard selection: Creek fire");
    expect(button.querySelector("img, svg, ha-icon")).toBeNull();
    // Not a marker, not a tab stop, and not a second name for a screen reader.
    expect(button.closest(".leaflet-marker-icon")).toBeNull();
    expect([button.type, button.tabIndex, button.getAttribute("aria-hidden")]).toEqual(["button", -1, "true"]);
    const b = button.getBoundingClientRect();
    expect(b.left >= 0 && b.top >= 0 && b.right <= 300 && b.bottom <= 300).toBe(true);
    expect(apart(b, popup)).toBe(true);
    expect(apart(b, attribution)).toBe(true);
    expect(apart(b, marker.getBoundingClientRect())).toBe(true);
  });

  it("shows no control for a clear marker", () => {
    const { container, marker, control } = setup({ left: 8, top: 8 }, { left: 100, top: 100, width: 100, height: 100 });
    revealFocusedMarker(container);
    expect(control()).toBeNull();
    expect(marker.hasAttribute(FOCUS_SELECTED_ATTR)).toBe(false);
  });

  it("ignores a sliver of chrome on the edge of the marker", () => {
    const { container, control } = setup({ left: 58, top: 8 }, { left: 96, top: 0, width: 100, height: 100 });
    revealFocusedMarker(container);
    expect(control()).toBeNull();
  });

  it("needs 8px of map around a marker for its focus ring (#336)", () => {
    const popup = { left: 100, top: 100, width: 100, height: 100 };
    const clear = setup({ left: 8, top: 40 }, popup);
    revealFocusedMarker(clear.container);
    expect(clear.control()).toBeNull();
    const cut = setup({ left: 7, top: 40 }, popup);
    revealFocusedMarker(cut.container);
    expect(cut.control()).not.toBeNull();
  });

  it("keeps one control and removes it completely", () => {
    const { container, marker, control } = setup({ left: 100, top: 100 });
    revealFocusedMarker(container);
    revealFocusedMarker(container);
    expect(container.querySelectorAll(".focus-selection")).toHaveLength(1);
    removeSelectionControl(marker);
    removeSelectionControl(marker);
    expect([control(), marker.hasAttribute(FOCUS_SELECTED_ATTR)]).toEqual([null, false]);
  });

  it("removes the control once focus has left the marker", () => {
    const { container, marker, control } = setup({ left: 100, top: 100 });
    revealFocusedMarker(container);
    marker.blur();
    revealFocusedMarker(container);
    expect(control()).toBeNull();
  });

  it("activates the same marker as Enter does, and keeps focus on it", () => {
    const { container, marker, control } = setup({ left: 100, top: 100 });
    const keys: string[] = [];
    marker.addEventListener("keydown", (e) => keys.push(e.key));
    const mapClick = vi.fn();
    container.addEventListener("click", mapClick);
    revealFocusedMarker(container);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    control()!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    control()!.click();
    expect(keys).toEqual(["Enter"]);
    expect(mapClick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(marker);
  });

  it("narrows the control to fit beside a popup before it covers the popup", () => {
    const { container, control, popup } = setup({ left: 150, top: 100 }, { left: 108, top: 0, width: 192, height: 300 });
    revealFocusedMarker(container);
    expect(apart(control()!.getBoundingClientRect(), popup)).toBe(true);
  });

  it("covers only the popup body when the popup fills the map, never its header or Close", () => {
    const { container, control } = setup({ left: 100, top: 100 }, { left: 0, top: 0, width: 300, height: 300 });
    const header = document.createElement("div");
    header.className = "incident-popup-header";
    header.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 300, height: 90 });
    container.appendChild(header);
    revealFocusedMarker(container);
    const b = control()!.getBoundingClientRect();
    expect(b.top).toBeGreaterThanOrEqual(90);
    expect(b.bottom).toBeLessThanOrEqual(280);
  });

  it("stays on screen over the popup body rather than in clear map below the window", () => {
    const { container, control } = setup({ left: 100, top: 100 }, { left: 0, top: 0, width: 300, height: window.innerHeight });
    container.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 300, height: window.innerHeight * 2 });
    revealFocusedMarker(container);
    expect(control()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
  });

  it("undoes the native focus scroll of the clipped map", () => {
    const { container } = setup({ left: 8, top: 8 });
    container.scrollLeft = 40;
    revealFocusedMarker(container);
    expect(container.scrollLeft).toBe(0);
  });

  it.each([
    ["clear", { left: 8, top: 8 }],
    ["hidden", { left: 120, top: 120 }],
  ])("scrolls the page for a %s marker only on the reader's own action", (kind, at) => {
    const { container, marker } = setup(at, { left: 100, top: 100, width: 100, height: 100 });
    const onMarker = vi.fn();
    const onControl = vi.fn();
    marker.scrollIntoView = onMarker;
    const scrolled = HTMLButtonElement.prototype.scrollIntoView;
    HTMLButtonElement.prototype.scrollIntoView = onControl;
    try {
      revealFocusedMarker(container);
      expect([onMarker.mock.calls.length, onControl.mock.calls.length]).toEqual([0, 0]);
      revealFocusedMarker(container, { scroll: true });
      expect(kind === "clear" ? onMarker : onControl).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    } finally {
      HTMLButtonElement.prototype.scrollIntoView = scrolled;
    }
  });
});
