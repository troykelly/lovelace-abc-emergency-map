/**
 * #137: the card hands Home Assistant the lazy editor loader, not the editor.
 * The editor code loads on first use, so it is not part of the card's first paint.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(async () => ({})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

import { ABCEmergencyMapCard } from "./abc-emergency-map-card";
import { EDITOR_LOADER_TAG } from "./editor-loader";

describe("card getConfigElement lazy editor (#137)", () => {
  it("returns the lazy editor loader element", () => {
    const el = ABCEmergencyMapCard.getConfigElement();
    expect(el.tagName.toLowerCase()).toBe(EDITOR_LOADER_TAG);
  });
});
