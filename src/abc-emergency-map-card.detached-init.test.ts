/**
 * A card that leaves or moves while its map is still being built (#337).
 *
 * Home Assistant removes and appends a card when it rebuilds dashboard columns.
 * A map built on a detached card would never be destroyed, and two
 * initialisations at once would claim the same container.
 *
 * Two gates hold the initialisation open: one while Leaflet loads, one while the
 * card waits for its map container. Each step waits for a gate or for the end of
 * a call, so the order does not depend on timing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const gates = vi.hoisted(() => {
  type Held = { release: () => void; fail: (error: Error) => void };
  class Gate {
    /** Calls that wait at the gate now, oldest first. */
    held: Held[] = [];
    private _open = false;
    private _waiting: { count: number; done: () => void }[] = [];

    pass(): Promise<void> {
      if (this._open) return Promise.resolve();
      return new Promise<void>((release, fail) => {
        this.held.push({ release, fail });
        this._waiting.filter((w) => w.count === this.held.length).forEach((w) => w.done());
      });
    }

    /** Resolves when `count` calls wait at the gate. */
    holds(count: number): Promise<void> {
      if (this.held.length >= count) return Promise.resolve();
      return new Promise((done) => this._waiting.push({ count, done }));
    }

    open(): void {
      this._open = true;
      this.held.splice(0).forEach((call) => call.release());
    }

    close(): void {
      this._open = false;
      this.held = [];
      this._waiting = [];
    }
  }
  return { load: new Gate(), container: new Gate() };
});

vi.mock("./leaflet-loader", () => ({
  loadLeaflet: vi.fn(() => gates.load.pass()),
  injectLeafletCSS: vi.fn(async () => {}),
}));
vi.mock("./wait-for-element", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./wait-for-element")>();
  return {
    waitForElementById: async (...args: Parameters<typeof actual.waitForElementById>) => {
      await gates.container.pass();
      return actual.waitForElementById(...args);
    },
  };
});

import "./abc-emergency-map-card";
import type { ABCEmergencyMapCard } from "./abc-emergency-map-card";

type Internals = {
  _map?: { getContainer: () => HTMLElement };
  _boundsManager?: unknown;
  _loadingState: string;
  _errorMessage?: string;
  _initializeMap: () => Promise<void>;
};

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("ABCEmergencyMapCard moved or removed while its map is loading (#337)", () => {
  let card: ABCEmergencyMapCard;
  let internals: Internals;
  let runs: Promise<void>[];

  beforeEach(async () => {
    const leaflet = await import("leaflet");
    (globalThis as unknown as { L: unknown }).L = leaflet.default ?? leaflet;
    vi.spyOn(console, "error").mockImplementation(() => {});
    card = document.createElement("abc-emergency-map-card") as ABCEmergencyMapCard;
    card.setConfig({ type: "custom:abc-emergency-map-card", entities: ["geo_location.fire_a"] } as never);
    internals = card as unknown as Internals;
    runs = [];
    const initialize = internals._initializeMap.bind(card);
    internals._initializeMap = () => {
      const run = initialize();
      runs.push(run);
      return run;
    };
    document.body.appendChild(card);
    await gates.load.holds(1);
  });

  afterEach(async () => {
    card.remove();
    await macrotask(); // the card's deferred cleanup
    gates.load.close();
    gates.container.close();
    vi.restoreAllMocks();
    delete (globalThis as unknown as { L?: unknown }).L;
  });

  /** Removes the card and lets its deferred cleanup run. */
  async function leave(): Promise<void> {
    card.remove();
    await macrotask();
  }

  /** Home Assistant moves a card: it removes and appends it in one turn. */
  function move(): void {
    card.remove();
    document.body.appendChild(card);
  }

  /** Lets the call that loads now go on, until `count` calls wait for the container. */
  async function loadUntilContainerPending(count: number): Promise<void> {
    await gates.load.holds(1);
    gates.load.held.shift()!.release();
    await gates.container.holds(count);
  }

  /** Opens both gates, waits until every call has ended, and closes them again. */
  async function finishAll(): Promise<void> {
    gates.load.open();
    gates.container.open();
    for (const run of runs) await run; // includes calls added during the loop
    await card.updateComplete;
    gates.load.close();
    gates.container.close();
  }

  function expectWorkingMap(): void {
    expect(internals._errorMessage).toBeUndefined();
    expect(internals._loadingState).toBe("ready");
    expect(internals._boundsManager).toBeDefined();
    expect(card.shadowRoot?.querySelector(".error-container")).toBeNull();
    expect(internals._map?.getContainer()).toBe(card.shadowRoot?.querySelector("#map"));
  }

  it("builds no map and no auto-fit manager on a detached card", async () => {
    await leave();
    await finishAll();
    expect(internals._map).toBeUndefined();
    expect(internals._boundsManager).toBeUndefined();
  });

  it("builds the map when the card returns to the page", async () => {
    await leave();
    await finishAll();
    document.body.appendChild(card);
    await finishAll();
    expectWorkingMap();
  });

  it("keeps the map when the card left while loading, returned, and moved while the container is pending", async () => {
    await leave();
    await finishAll(); // loading ends while the card is away
    document.body.appendChild(card);
    await loadUntilContainerPending(1);
    move();
    await loadUntilContainerPending(2);
    await finishAll();
    expectWorkingMap();
  });

  it("keeps the map when the first load is moved while the container is pending", async () => {
    await loadUntilContainerPending(1);
    move();
    await loadUntilContainerPending(2);
    await finishAll();
    expectWorkingMap();
  });

  it("keeps the map when a loaded card left, returned, and moved at once", async () => {
    await finishAll();
    expectWorkingMap();
    await leave();
    expect(internals._map).toBeUndefined();
    document.body.appendChild(card);
    await loadUntilContainerPending(1);
    move();
    await loadUntilContainerPending(2);
    await finishAll();
    expectWorkingMap();
  });

  it("keeps the map when a superseded call fails late", async () => {
    await loadUntilContainerPending(1);
    move();
    await loadUntilContainerPending(2);
    gates.container.held[1].release();
    await runs[1];
    const map = internals._map;
    expect(map).toBeDefined();
    gates.container.held[0].fail(new Error("late failure"));
    await runs[0];
    await card.updateComplete;
    expect(internals._map).toBe(map);
    expectWorkingMap();
  });

  it("tries again on return when loading failed while the card was away", async () => {
    await leave();
    gates.load.held.shift()!.fail(new Error("offline"));
    await runs[0];
    document.body.appendChild(card);
    expect(runs).toHaveLength(2);
    await finishAll();
    expectWorkingMap();
  });

  it("shows a real failure, and Retry builds the map", async () => {
    gates.load.held.shift()!.fail(new Error("offline"));
    await runs[0];
    await card.updateComplete;
    expect(internals._loadingState).toBe("error");
    expect(card.shadowRoot?.querySelector(".error-text")?.textContent).toContain("unknown error occurred");
    card.shadowRoot?.querySelector<HTMLElement>("mwc-button")?.click();
    expect(runs).toHaveLength(2);
    await finishAll();
    expectWorkingMap();
  });
});
