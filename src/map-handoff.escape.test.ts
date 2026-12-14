/** #134: Escape on the handoff closes only the handoff, and never while composing. */
import { describe, it, expect } from "vitest";
import { createMapHandoff } from "./map-handoff";

function mount() {
  const host = document.createElement("div");
  const root = createMapHandoff(-33.7, 150.3);
  host.appendChild(root);
  document.body.appendChild(host);
  let outside = 0;
  host.addEventListener("keydown", () => outside++);
  const trigger = root.querySelector<HTMLButtonElement>(".map-handoff-trigger")!;
  trigger.click();
  const press = (selector: string, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
    root.querySelector(selector)!.dispatchEvent(event);
  };
  return { root, trigger, press, outside: () => outside, done: () => host.remove() };
}

describe("handoff Escape", () => {
  for (const target of [".map-handoff-cancel", ".map-handoff-heading"]) {
    for (const [name, init] of [["isComposing", { isComposing: true }], ["keyCode 229", { keyCode: 229 }]] as const) {
      it(`ignores a composing Escape (${name}) on ${target}`, () => {
        const h = mount();
        h.press(target, init);
        expect(h.root.querySelector(".map-handoff-panel")).not.toBeNull();
        h.done();
      });
    }
    it(`closes the handoff only on the first Escape on ${target}`, () => {
      const h = mount();
      h.press(target, {});
      expect(h.root.querySelector(".map-handoff-panel")).toBeNull();
      expect(document.activeElement).toBe(h.trigger);
      expect(h.outside()).toBe(0);
      h.press(".map-handoff-trigger", {});
      expect(h.outside()).toBe(1);
      h.done();
    });
  }
});
