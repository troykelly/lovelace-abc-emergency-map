/**
 * Regression test for #97: the Leaflet map must sit inside its own stacking
 * context so its z-indexed panes and controls cannot render in front of the
 * sensor detail modal.
 *
 * This asserts the authored CSS only. happy-dom does not perform real layout
 * or painting, so it cannot prove the rendered stacking order; that needs a
 * real-browser check (see the PR notes).
 */

import { describe, it, expect } from "vitest";
import { styles } from "./styles";

/** Extracts the declaration block for an exact selector from the CSS text. */
function declarationsFor(css: string, selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[2];
}

describe("map stacking context (#97)", () => {
  const css = styles.cssText;

  it("isolates the map wrapper into its own stacking context", () => {
    const block = declarationsFor(css, ".map-wrapper");
    expect(block).toBeDefined();
    expect(block).toMatch(/isolation:\s*isolate/);
  });
});

/** Returns every declaration block for an exact selector (including inside @media). */
function allDeclarationsFor(css: string, selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`, "g");
  return [...css.matchAll(re)].map((m) => m[2]);
}

describe("incident badge contrast and placement (#128)", () => {
  const css = styles.cssText;

  it("gives the badge an opaque background and a contrasting text color", () => {
    const block = declarationsFor(css, ".incident-badge");
    expect(block).toBeDefined();
    expect(block).toMatch(/background(-color)?:\s*var\(--primary-color,\s*#03a9f4\)/);
    expect(block).toMatch(/[\s;]color:\s*var\(--text-primary-color,\s*#000000\)/);
  });

  it("covers the dark theme with an opaque background and light text", () => {
    const block = declarationsFor(css, "ha-card.theme-dark .incident-badge");
    expect(block).toBeDefined();
    expect(block).toMatch(/background(-color)?:\s*var\(--card-background-color/);
    expect(block).toMatch(/[\s;]color:\s*var\(--primary-text-color,\s*#ffffff\)/);
  });

  it("insets badge-top-left below the top-left Leaflet controls", () => {
    const blocks = allDeclarationsFor(css, ".map-wrapper > .badge-top-left");
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    // Default: zoom bar (10px + ~60px), then Fit control (10px gap + 30px) ends near 112px.
    expect(blocks[0]).toMatch(/top:\s*120px/);
    expect(blocks[0]).toMatch(/left:\s*8px/);
  });

  it("insets badge-top-left further down for coarse pointers (44px controls)", () => {
    const blocks = allDeclarationsFor(css, ".map-wrapper > .badge-top-left");
    expect(blocks.some((b) => /top:\s*160px/.test(b))).toBe(true);
  });

  it("keeps badge-top-right at the top edge, since zoom is on the left", () => {
    const block = declarationsFor(css, ".map-wrapper > .badge-top-right");
    expect(block).toMatch(/top:\s*8px/);
  });
});
