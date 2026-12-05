/**
 * Tests for waitForElementById (regression for #155: map container lookup
 * raced the Lit render and threw "Map container not found in shadow DOM").
 */

import { describe, it, expect, vi } from "vitest";
import { waitForElementById } from "./wait-for-element";

describe("waitForElementById", () => {
  it("returns the element immediately when it already exists", async () => {
    const root = document.createElement("div");
    const map = document.createElement("div");
    map.id = "map";
    root.appendChild(map);
    const awaitRender = vi.fn(async () => {});

    const result = await waitForElementById(() => root, "map", awaitRender);

    expect(result).toBe(map);
    expect(awaitRender).not.toHaveBeenCalled();
  });

  it("waits for the element when the render commits after the first await (#155)", async () => {
    // Simulate the race: a single `updateComplete` resolves BEFORE the
    // template containing #map is committed. The old code did one lookup
    // here and returned null.
    const root = document.createElement("div");
    let renders = 0;
    const awaitRender = vi.fn(async () => {
      renders++;
      if (renders === 2) {
        const map = document.createElement("div");
        map.id = "map";
        root.appendChild(map);
      }
    });

    const result = await waitForElementById(() => root, "map", awaitRender);

    expect(result).not.toBeNull();
    expect(result?.id).toBe("map");
    expect(awaitRender).toHaveBeenCalledTimes(2);
  });

  it("finds an element committed by a scheduled render even when awaitRender resolves immediately (#155 F2)", async () => {
    // updateComplete can resolve at once when no update is pending. The render
    // that adds #map is scheduled as a macrotask. Without yielding to a
    // macrotask between attempts, all lookups run in one microtask chain and
    // the element is never seen.
    const root = document.createElement("div");
    setTimeout(() => {
      const map = document.createElement("div");
      map.id = "map";
      root.appendChild(map);
    }, 0);
    const awaitRender = vi.fn(async () => {});

    const result = await waitForElementById(() => root, "map", awaitRender);

    expect(result).not.toBeNull();
    expect(result?.id).toBe("map");
  });

  it("returns null when the element never appears within maxAttempts", async () => {
    const root = document.createElement("div");
    const awaitRender = vi.fn(async () => {});

    const result = await waitForElementById(() => root, "map", awaitRender, 3);

    expect(result).toBeNull();
    expect(awaitRender).toHaveBeenCalledTimes(3);
  });

  it("returns null when the root is not available", async () => {
    const awaitRender = vi.fn(async () => {});

    const result = await waitForElementById(() => null, "map", awaitRender, 2);

    expect(result).toBeNull();
    expect(awaitRender).toHaveBeenCalledTimes(2);
  });
});
