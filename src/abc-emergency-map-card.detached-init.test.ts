/**
 * A card that leaves the page while its map is still being built (#337).
 *
 * The deferred cleanup runs while there is no map yet. A map built afterwards
 * on the detached card would never be destroyed, and its auto-fit timer would
 * fire with nothing left to stop it.
 *
 * The test holds Leaflet loading open, so the order does not depend on timing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const leafletLoad = vi.hoisted(() => ({ release: () => {} }));
vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(() => new Promise<void>((resolve) => { leafletLoad.release = resolve; })),
  injectLeafletCSS: vi.fn(async () => {}),
}));

import "./abc-emergency-map-card";
import { loadLeaflet } from "./leaflet-loader";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = { _map?: unknown; _boundsManager?: unknown; _loadingState: string };

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("ABCEmergencyMapCard removed while its map is loading (#337)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"] } as never);
    internals = card as unknown as Internals;
    document.body.appendChild(card);
    await vi.waitFor(() => expect(loadLeaflet).toHaveBeenCalled());
  });

  afterEach(async () => {
    card.remove();
    await macrotask(); // the card's deferred cleanup
    vi.clearAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  async function removeThenFinishLoading(): Promise<void> {
    card.remove();
    await macrotask(); // the card's deferred cleanup, with no map to clean
    leafletLoad.release();
    await vi.waitFor(() => expect(internals._loadingState).toBe("ready"));
    await macrotask(); // the rest of the initialisation
    await card.updateComplete;
  }

  it("builds no map and no auto-fit manager", async () => {
    await removeThenFinishLoading();
    expect(internals._map).toBeUndefined();
    expect(internals._boundsManager).toBeUndefined();
  });

  it("builds the map when the card returns to the page", async () => {
    await removeThenFinishLoading();
    document.body.appendChild(card);
    await vi.waitFor(() => expect(loadLeaflet).toHaveBeenCalledTimes(2));
    leafletLoad.release();
    await vi.waitFor(() => expect(internals._boundsManager).toBeDefined());
    expect(internals._map).toBeDefined();
  });
});
