/**
 * Card-relative sizing for Sections and masonry dashboards (#129).
 * happy-dom does no layout, so these assert the public HA sizing contract and
 * the authored CSS. Rendered sizes are verified in a real browser.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

import "./abc-emergency-map-card";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";
import { styles } from "./styles";

function cardWith(config: Record<string, unknown> = {}): ABCEmergencyMapCard {
  const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
  card.setConfig({ type: "custom:abc-emergency-map-card", ...config } as never);
  return card;
}

describe("masonry estimate (#129)", () => {
  // One masonry unit is about 50px. The map is 300px.
  it("counts the 300px map and the default title", () => {
    expect(cardWith({ show_legend: false }).getCardSize()).toBe(7);
    expect(cardWith({ title: "", show_legend: false }).getCardSize()).toBe(6);
  });
  it("adds the incident list", () => {
    expect(cardWith({ show_incident_list: true, show_legend: false }).getCardSize()).toBe(11);
  });
  it("adds the closed legend (#340)", () => {
    expect(cardWith().getCardSize()).toBe(8);
    expect(cardWith({ show_incident_list: true }).getCardSize()).toBe(12);
  });
});

describe("Sections grid options (#129)", () => {
  it("defaults to full section width and intrinsic height", () => {
    expect(cardWith().getGridOptions()).toEqual({ columns: 12, rows: "auto", min_columns: 9, min_rows: 6 });
  });
  it("requires more rows when the incident list is shown", () => {
    expect(cardWith({ show_incident_list: true }).getGridOptions().min_rows).toBe(9);
  });
  it("needs no row for a legend that is turned off (#340)", () => {
    expect(cardWith({ show_legend: false }).getGridOptions().min_rows).toBe(5);
    expect(cardWith({ show_incident_list: true, show_legend: false }).getGridOptions().min_rows).toBe(8);
  });
  it("reflects the HA layout property so assigned rows can size the map", async () => {
    const card = cardWith();
    card.layout = "grid";
    document.body.appendChild(card);
    await card.updateComplete;
    expect(card.getAttribute("layout")).toBe("grid");
    card.remove();
  });
});

describe("card-relative layout CSS (#129)", () => {
  const css = styles.cssText;
  it("does not depend on viewport height", () => {
    expect(css).not.toMatch(/@media[^{]*(min|max)-height/);
  });
  it("adapts to card width, not viewport width", () => {
    expect(css).not.toMatch(/@media[^{]*(min|max)-width/);
    expect(css).toMatch(/ha-card\s*\{[^}]*container-type:\s*inline-size/);
    expect(css).toContain("@container (max-width: 480px)");
  });
  it("uses a 300px map by default", () => {
    expect(css).toMatch(/\.map-wrapper\s*\{[^}]*height:\s*300px/);
  });
  it("caps the incident popup scroll region by the map height, so a long warning fits the map", () => {
    expect(css).toMatch(/\.map-wrapper\s*\{[^}]*container-type:\s*size/);
    expect(css).toMatch(/\.incident-popup-scroll\s*\{[^}]*max-height:\s*min\(264px, max\(64px, calc\(100cqh - 140px\)\)\)/);
  });
  it("lets the map fill assigned Sections rows and panel views while other content stays reachable", () => {
    for (const layout of ["grid", "panel"]) {
      const host = `:host([layout="${layout}"])`;
      const block = (suffix: string) => {
        const at = css.indexOf(`${host}${suffix}`);
        expect(at, host + suffix).toBeGreaterThan(-1);
        return css.slice(css.indexOf("{", at), css.indexOf("}", at));
      };
      expect(block("")).toMatch(/height:\s*100%/);
      expect(block(" ha-card")).toMatch(/flex-direction:\s*column;[^}]*overflow:\s*auto/);
      expect(block(" .map-wrapper")).toMatch(/flex:\s*1 1 300px;[^}]*min-height:\s*200px/);
    }
  });
});
