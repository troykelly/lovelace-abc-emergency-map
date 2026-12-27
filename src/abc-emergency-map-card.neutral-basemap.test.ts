import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(() => new Promise(() => {})),
  injectLeafletCSS: vi.fn(async () => {}),
}));

beforeEach(() => { document.body.replaceChildren(); });

describe("ABCEmergencyMapCard neutral no-basemap label (#133)", () => {
  async function render(config: Record<string, unknown>, locale?: { language: string }) {
    await import("./abc-emergency-map-card");
    const card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", ...config });
    if (locale) (card as unknown as { hass: unknown }).hass = { locale, states: {}, config: {} };
    const internals = card as unknown as {
      _loadingState: string; _basemapMessage?: string; _basemapNeutral: boolean; _popupOpen: boolean;
    };
    document.body.append(card);
    await card.updateComplete;
    internals._loadingState = "ready";
    return { card, internals };
  }

  it("shows a visibility-neutral label, not the warning, for deliberate none", async () => {
    const { card, internals } = await render({});
    internals._basemapNeutral = true;
    await card.requestUpdate();
    await card.updateComplete;
    const note = card.shadowRoot?.querySelector('[data-testid="basemap-neutral"]');
    expect(note?.textContent?.trim()).toBe("No basemap");
    expect(note?.getAttribute("role")).toBeNull();
    expect(note?.getAttribute("aria-live")).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-status"]')).toBeNull();
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });

  it("localises the label in French", async () => {
    const { card, internals } = await render({}, { language: "fr" });
    internals._basemapNeutral = true;
    await card.requestUpdate();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-neutral"]')?.textContent?.trim()).toBe("Aucun fond de carte");
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });

  it("does not claim that incidents remain visible when pins are hidden", async () => {
    const { card, internals } = await render({ hide_markers_for_polygons: true });
    internals._basemapNeutral = true;
    await card.requestUpdate();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-neutral"]')?.textContent?.trim()).toBe("No basemap");
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });

  it("localises the hidden-pins neutral label without a visibility claim", async () => {
    const { card, internals } = await render({ hide_markers_for_polygons: true }, { language: "fr" });
    internals._basemapNeutral = true;
    await card.requestUpdate();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-neutral"]')?.textContent?.trim()).toBe("Aucun fond de carte");
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });

  it("keeps the warning and hides the label when a provider fails; states are exclusive", async () => {
    const { card, internals } = await render({ tile_provider: "osm" });
    internals._basemapNeutral = true;
    internals._basemapMessage = "The selected tile provider did not respond. Check its access and card settings.";
    await card.requestUpdate();
    await card.updateComplete;
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-status"]')).not.toBeNull();
    expect(card.shadowRoot?.querySelector('[data-testid="basemap-neutral"]')).toBeNull();
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });

  it("clears the neutral state for unconfigured-key warnings", async () => {
    const { card, internals } = await render({ tile_provider: "mapbox" });
    const i = card as unknown as { _map: unknown; _updateTileLayer: () => void };
    i._map = { removeLayer: vi.fn() };
    internals._basemapNeutral = true;
    i._updateTileLayer();
    expect(internals._basemapNeutral).toBe(false);
    expect(internals._basemapMessage).toContain("API key");
    (card as unknown as { _map?: unknown })._map = undefined;
    card.remove();
  });
});
