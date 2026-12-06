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

describe("incident popup close control (#98 repair)", () => {
  const css = styles.cssText;

  it("places the close control inside the popup header, not straddling its edge", () => {
    const block = declarationsFor(css, ".leaflet-container .incident-popup-container a.leaflet-popup-close-button");
    expect(block).toBeDefined();
    expect(block).toMatch(/top:\s*(\d+)px/);
    const top = Number(block!.match(/top:\s*(\d+)px/)![1]);
    // Inside the popup, not offset above its top edge.
    expect(top).toBeGreaterThanOrEqual(0);
    expect(block).toMatch(/position:\s*absolute/);
  });

  it("uses a text colour of #595959 or darker for the close glyph", () => {
    const block = declarationsFor(css, ".leaflet-container .incident-popup-container a.leaflet-popup-close-button");
    expect(block).toBeDefined();
    expect(block).toMatch(/color:\s*#595959/i);
  });

  it("gives the close control a 24x24 px minimum target", () => {
    const block = declarationsFor(css, ".leaflet-container .incident-popup-container a.leaflet-popup-close-button");
    expect(block).toBeDefined();
    expect(block).toMatch(/width:\s*24px/);
    expect(block).toMatch(/height:\s*24px/);
  });
});
