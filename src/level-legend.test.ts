import { render } from "lit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { alertLevelLabel } from "./incident-popup";
import { renderLevelLegend } from "./level-legend";
import { symbolPath } from "./level-symbol";
import type { ABCEmergencyMapCardConfig } from "./types";

const LEVELS = ["extreme", "severe", "moderate", "minor", "unknown"];

describe("level legend (#340)", () => {
  let host: HTMLElement;
  const draw = (config: Partial<ABCEmergencyMapCardConfig> = {}, language = "en") =>
    render(renderLevelLegend(config as ABCEmergencyMapCardConfig, { language } as never, vi.fn()), host);
  const text = (selector: string) => [...host.querySelectorAll(selector)].map((element) => element.textContent!.trim());

  beforeEach(() => {
    host = document.createElement("div");
  });

  it("is a closed native disclosure by default, and show_legend: false removes it", () => {
    draw();
    expect(host.querySelector("details")!.open).toBe(false);
    expect(host.querySelector("details")!.firstElementChild!.localName).toBe("summary");
    draw({ show_legend: false });
    expect(host.querySelector("details")).toBeNull();
  });

  it.each([["en", "Warning levels"], ["fr", "Niveaux d’alerte"]])("lists every level once with its symbol, name and one meaning in %s", (language, title) => {
    draw({}, language);
    expect(text("summary")).toEqual([title]);
    expect(text(".legend-name")).toEqual(LEVELS.map((level) => alertLevelLabel(level, language === "fr")));
    expect([...host.querySelectorAll("svg")].map((svg) => svg.querySelector("path")!.getAttribute("d"))).toEqual(LEVELS.map((level) => symbolPath(level, "pin")));
    const meanings = text(".legend-meaning");
    expect(meanings.every((meaning) => meaning.length > 10 && meaning.length < 60)).toBe(true);
    expect(new Set(meanings).size).toBe(LEVELS.length);
  });

  it("has different words in French, without a plain space before double punctuation", () => {
    draw({}, "en");
    const english = text(".legend-meaning");
    draw({}, "fr");
    const french = text(".legend-meaning");
    for (const [index, meaning] of french.entries()) {
      expect(meaning).not.toBe(english[index]);
      expect(meaning).not.toMatch(/ [:;!?»%]/);
    }
  });

  it("hides its symbols from assistive technology and follows the configured colours", () => {
    draw({ alert_colors: { severe: "#ffffff" } });
    const pins = [...host.querySelectorAll<HTMLElement>(".incident-pin")];
    expect(pins.every((pin) => pin.getAttribute("aria-hidden") === "true")).toBe(true);
    expect(pins[1].style.getPropertyValue("--pin-fill")).toBe("#ffffff");
    expect(pins[1].style.getPropertyValue("--pin-symbol")).toBe("#212121");
  });

  it("stays open when Home Assistant refreshes the card", () => {
    draw();
    host.querySelector("details")!.open = true;
    draw({}, "fr");
    expect(host.querySelector("details")!.open).toBe(true);
  });
});
