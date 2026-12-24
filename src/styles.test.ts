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

describe("tracker popup detail alignment (#135)", () => {
  it("keeps the value in column two when the state label is visually hidden", () => {
    expect(declarationsFor(styles.cssText, ".entity-popup-details dt.sr-only + dd")).toMatch(/grid-column:\s*2/);
  });
});

describe("narrow card popup sizing (#94)", () => {
  it("does not impose a viewport-dependent minimum wider than Leaflet content", () => {
    expect(declarationsFor(styles.cssText, ".incident-popup")).toMatch(/min-width:\s*0/);
    expect(styles.cssText).not.toMatch(/min-width:\s*(150|180)px/);
  });
  it("keeps left badges beside rather than below variable-height controls", () => {
    for (const selector of [".map-wrapper > .badge-top-left", ".map-wrapper > .badge-bottom-left"]) {
      expect(declarationsFor(styles.cssText, selector)).toMatch(/left:\s*120px/);
    }
  });
});

describe("tileless map canvas (#279)", () => {
  it("targets the map and Leaflet classes on the same element", () => {
    const css = styles.cssText;
    expect(declarationsFor(css, ".map-container.leaflet-container")).toMatch(/background:\s*var\(--secondary-background-color/);
    expect(declarationsFor(css, ".map-container .leaflet-container")).toBeUndefined();
  });
});

describe("map stacking context (#97)", () => {
  const css = styles.cssText;

  it("isolates the map wrapper into its own stacking context", () => {
    const block = declarationsFor(css, ".map-wrapper");
    expect(block).toBeDefined();
    expect(block).toMatch(/isolation:\s*isolate/);
  });

  it("puts the basemap notice in the flow above the map, so it covers no incident (#351)", () => {
    const notice = declarationsFor(css, ".basemap-status");
    expect(notice).toBeDefined();
    expect(notice).not.toMatch(/position:|z-index:|display:\s*none/);
    expect(css).not.toContain(".map-wrapper:has(.basemap-status");
  });

  it("lets the map shrink for the notice in assigned Sections rows, down to a height that holds its controls (#351)", () => {
    const at = css.indexOf(':host([layout="grid"]) ha-card:has(.basemap-status) .map-wrapper');
    expect(at).toBeGreaterThan(css.indexOf(':host([layout="panel"]) .map-wrapper'));
    expect(css.slice(at, css.indexOf("}", at))).toMatch(/min-height:\s*176px/);
  });
});

/** Declarations for a selector inside the first @media block matching `media`. */
function declarationsInMedia(css: string, media: string, selector: string): string | undefined {
  const at = css.indexOf(media);
  if (at < 0) return undefined;
  return declarationsFor(css.slice(at), selector);
}

const CLOSE_SELECTOR = ".leaflet-container .incident-popup-container a.leaflet-popup-close-button";

describe("incident popup close control (#98 repair)", () => {
  const css = styles.cssText;

  it("places the close control inside the popup header, not straddling its edge", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/top:\s*(\d+)px/);
    const top = Number(block!.match(/top:\s*(\d+)px/)![1]);
    // Inside the popup, not offset above its top edge.
    expect(top).toBeGreaterThanOrEqual(0);
    expect(block).toMatch(/position:\s*absolute/);
  });

  it("gives the close control a 24x24 px minimum target", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/width:\s*24px/);
    expect(block).toMatch(/height:\s*24px/);
  });
});

describe("incident popup close control placement (#98 r3, finding 3)", () => {
  const css = styles.cssText;

  it("keeps the 24px control fully inside the popup surface on a fine pointer", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR)!;
    const top = Number(block.match(/top:\s*(\d+)px/)![1]);
    const right = Number(block.match(/right:\s*(\d+)px/)![1]);
    const width = Number(block.match(/width:\s*(\d+)px/)![1]);
    const height = Number(block.match(/height:\s*(\d+)px/)![1]);
    // Fully inside: non-negative offsets from the top and right edges.
    expect(top).toBeGreaterThanOrEqual(0);
    expect(right).toBeGreaterThanOrEqual(0);
    expect(width).toBe(24);
    expect(height).toBe(24);
  });

  it("keeps the control inside the surface on a coarse pointer too", () => {
    // The coarse-pointer override for the close button is the general Leaflet
    // selector inside the (pointer: coarse) block.
    const block = declarationsInMedia(css, "@media (pointer: coarse)", ".leaflet-popup-close-button");
    expect(block).toBeDefined();
    // A coarse-pointer override may not push the control off the top or right edge.
    const top = block!.match(/top:\s*(-?\d+)px/);
    const right = block!.match(/right:\s*(-?\d+)px/);
    if (top) expect(Number(top[1])).toBeGreaterThanOrEqual(0);
    if (right) expect(Number(right[1])).toBeGreaterThanOrEqual(0);
  });

  it("leaves header padding to the Close gutter beside the scroll region (#135), fine pointer", () => {
    const block = declarationsFor(css, ".incident-popup-header");
    expect(block).toBeDefined();
    expect(block).toMatch(/padding-right:\s*0/);
  });

  it("leaves header padding to the Close gutter beside the scroll region (#135), coarse pointer", () => {
    const block = declarationsInMedia(css, "@media (pointer: coarse)", ".incident-popup-header");
    expect(block).toBeDefined();
    expect(block).toMatch(/padding-right:\s*0/);
  });
});

/** WCAG 2.x relative luminance and contrast ratio for #rgb / #rrggbb colours. */
function contrastRatio(a: string, b: string): number {
  const lum = (hex: string): number => {
    let h = hex.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("incident popup close control colour (#98 r3, finding 4)", () => {
  const css = styles.cssText;

  it("does not use the fixed #595959 for the close glyph", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).not.toMatch(/color:\s*#595959/i);
  });

  it("uses the HA theme primary text colour (not secondary) with a fallback", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#[0-9a-f]{3,6}\)/i);
    expect(block).not.toMatch(/--secondary-text-color/);
  });

  it("keeps the fallback glyph colour at least 4.5:1 on a white popup surface", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR)!;
    const hex = block.match(/color:\s*var\(--primary-text-color,\s*(#[0-9a-f]{3,6})\)/i)![1];
    expect(contrastRatio(hex, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("does not hard-code #595959 in the hover or focus states", () => {
    expect(css).not.toMatch(/incident-popup-container a\.leaflet-popup-close-button:(hover|focus)[^{]*\{[^}]*#595959/i);
  });
});

describe("incident popup close control dark theme contrast (#202)", () => {
  const css = styles.cssText;
  const DARK_CLOSE_SELECTOR = `ha-card.theme-dark ${CLOSE_SELECTOR}`;

  it("keeps the light-theme close glyph colour unchanged", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#212121\)/);
  });

  it("ties the dark-theme close glyph to the popup text colour, #e0e0e0 only as fallback (#116 Gate 2)", () => {
    const block = declarationsFor(css, DARK_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    // The popup surface is var(--card-background-color); a fixed light glyph vanished
    // on a light surface under a dark card class (#116 Gate 2 round 1).
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#e0e0e0\)/i);
  });

  it("keeps the dark-theme glyph colour on hover and focus", () => {
    const hover = declarationsFor(css, `ha-card.theme-dark ${CLOSE_SELECTOR}:hover`);
    const focus = declarationsFor(css, `ha-card.theme-dark ${CLOSE_SELECTOR}:focus`);
    expect(hover).toMatch(/color:\s*var\(--primary-text-color,\s*#e0e0e0\)/i);
    expect(focus).toMatch(/color:\s*var\(--primary-text-color,\s*#e0e0e0\)/i);
  });

  it("gives #e0e0e0 at least 4.5:1 on the dark popup surface #1c1c1c", () => {
    expect(contrastRatio("#e0e0e0", "#1c1c1c")).toBeGreaterThanOrEqual(4.5);
  });

  // The marker popup (entity-markers.ts bindPopup) also has the incident-popup-container
  // class, so the incident close rules match its close control too. Its own marker rules
  // below set the dark glyph and the 6px inset.
  const MARKER_CLOSE_SELECTOR = ".leaflet-container .leaflet-popup a.leaflet-popup-close-button";
  const DARK_MARKER_CLOSE_SELECTOR = `ha-card.theme-dark ${MARKER_CLOSE_SELECTOR}`;

  it("ties the marker popup dark close glyph to the popup text colour", () => {
    const block = declarationsFor(css, DARK_MARKER_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#e0e0e0\)/i);
  });

  it("keeps the light-theme incident close glyph rule unchanged (no dark colour leaks into light)", () => {
    const block = declarationsFor(css, CLOSE_SELECTOR);
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#212121\)/);
    expect(block).not.toMatch(/#e0e0e0/i);
    // No light-theme (unscoped) rule may set the dark glyph colour.
    const unscopedRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => m[1]!.trim().split(/\s*,\s*/).includes(MARKER_CLOSE_SELECTOR))
      .map((m) => m[2]!);
    expect(unscopedRules.filter((b) => /#e0e0e0/i.test(b))).toHaveLength(0);
  });
});

describe("marker popup close control glyph and placement (#202)", () => {
  const css = styles.cssText;
  const MARKER_CLOSE_SELECTOR = ".leaflet-container .leaflet-popup a.leaflet-popup-close-button";

  it("gives the marker close control a 24x24 px target", () => {
    const block = declarationsFor(css, MARKER_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/width:\s*24px/);
    expect(block).toMatch(/height:\s*24px/);
  });

  it("uses the incident x glyph font size (16px)", () => {
    const block = declarationsFor(css, MARKER_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/font:\s*16px/);
  });

  it("insets the marker close control at least 6px from the top and right edges", () => {
    const block = declarationsFor(css, MARKER_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    const top = Number(block!.match(/top:\s*(\d+)px/)![1]);
    const right = Number(block!.match(/right:\s*(\d+)px/)![1]);
    expect(top).toBeGreaterThanOrEqual(6);
    expect(right).toBeGreaterThanOrEqual(6);
  });

  it("sets the light-theme marker close colour to the primary text colour", () => {
    const block = declarationsFor(css, MARKER_CLOSE_SELECTOR);
    expect(block).toBeDefined();
    expect(block).toMatch(/color:\s*var\(--primary-text-color,\s*#212121\)/);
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
    // Inverse of the card (#336): text colour behind, card colour in front.
    expect(block).toMatch(/background(-color)?:\s*var\(--primary-text-color,\s*#212121\)/);
    expect(block).toMatch(/[\s;]color:\s*var\(--card-background-color,\s*#ffffff\)/);
  });

  it("uses the same theme pair in the dark theme, without an override (#336)", () => {
    expect(declarationsFor(css, "ha-card.theme-dark .incident-badge")).toBeUndefined();
  });

  it("draws a 1px line in the text colour over map tiles only (#336)", () => {
    expect(declarationsFor(css, ".incident-badge")).not.toMatch(/outline|border:/);
    const overTiles = declarationsFor(css, ".map-wrapper:has(.leaflet-tile-pane > .leaflet-layer) > .incident-badge");
    expect(overTiles).toMatch(/outline:\s*1px solid currentColor/);
  });

  it("insets badge-top-left beside variable-height Leaflet controls", () => {
    const blocks = allDeclarationsFor(css, ".map-wrapper > .badge-top-left");
    expect(blocks[0]).toMatch(/top:\s*8px/);
    expect(blocks[0]).toMatch(/left:\s*120px/);
    expect(blocks[0]).toMatch(/max-width:\s*calc\(100% - 128px\)/);
  });

  it("keeps the same horizontal clearance for coarse pointers", () => {
    const blocks = allDeclarationsFor(css, ".map-wrapper > .badge-top-left");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatch(/left:\s*120px/);
  });

  it("keeps badge-top-right at the top edge, since zoom is on the left", () => {
    const block = declarationsFor(css, ".map-wrapper > .badge-top-right");
    expect(block).toMatch(/top:\s*8px/);
  });
});

describe("incident list layout (#122)", () => {
  const css = styles.cssText;

  it("scrolls the list container inside the card with a max-height and overflow-y auto", () => {
    const block = declarationsFor(css, ".incident-list");
    expect(block).toBeDefined();
    // Whole-row height: three rows at the measured 56.32px pitch (issue #122 clip fix).
    expect(block).toMatch(/max-height:\s*148\.7px/);
    expect(block).toMatch(/overflow-y:\s*auto/);
  });

  it("wraps row text inside the card with white-space normal and word-break break-word", () => {
    const block = declarationsFor(css, ".incident-row");
    expect(block).toBeDefined();
    expect(block).toMatch(/white-space:\s*normal/);
    expect(block).toMatch(/word-break:\s*break-word/);
  });

  it("uses a full inset focus outline with theme text contrast", () => {
    const block = declarationsFor(css, ".incident-row:focus-visible");
    expect(block).toBeDefined();
    expect(block).toMatch(/outline:\s*2px\s+solid\s+var\(--primary-text-color,\s*#212121\)/);
    expect(block).toMatch(/outline-offset:\s*-3px/);
  });

  it("uses the system Canvas pair for forced-colors focus", () => {
    const mediaStart = css.indexOf("@media (forced-colors: active)");
    expect(mediaStart).toBeGreaterThanOrEqual(0);
    const media = css.slice(mediaStart, css.indexOf("}", css.indexOf(".incident-row:focus-visible", mediaStart)) + 1);
    expect(media).toMatch(/outline:\s*2px\s+solid\s+CanvasText/);
    expect(media).toMatch(/background-color:\s*Canvas/);
    expect(media).toMatch(/outline-offset:\s*-3px/);
  });

  it("shows a visible scrollbar or bottom fade on the list so scrolling is obvious", () => {
    const list = declarationsFor(css, ".incident-list");
    const thumb = declarationsFor(css, ".incident-list::-webkit-scrollbar-thumb");
    const fade = declarationsFor(css, ".incident-list-wrapper::after");
    const hasScrollbar = list !== undefined && /scrollbar-width:\s*thin/.test(list) && thumb !== undefined;
    const hasFade = fade !== undefined && /linear-gradient/.test(fade);
    expect(hasScrollbar || hasFade).toBe(true);
  });

  it("gives the list bottom padding so the last visible row is not cut mid-line", () => {
    const block = declarationsFor(css, ".incident-list");
    expect(block).toBeDefined();
    expect(block).toMatch(/padding-bottom:\s*[1-9]\d*px|padding:\s*0\s+0\s+[1-9]\d*px/);
  });

  it("does not use scroll-snap on the list or rows (keyboard reachability, #297)", () => {
    expect(declarationsFor(css, ".incident-list")).not.toMatch(/scroll-snap/);
    expect(declarationsFor(css, ".incident-row")).not.toMatch(/scroll-snap/);
  });

  it("does not block scroll chaining to the scrollable parent at either end (#297)", () => {
    const list = declarationsFor(css, ".incident-list");
    expect(list).not.toMatch(/overscroll-behavior/);
    expect(css).not.toMatch(/\.incident-list[^{}]*\{[^}]*overscroll-behavior:\s*(contain|none)/);
  });

  it("separates the cue from the clipped list with its own spacing (#297)", () => {
    const cue = declarationsFor(css, ".incident-list-more");
    expect(cue).toMatch(/margin-top:\s*(?:[89]|\d{2,})px/);
    expect(cue).toMatch(/padding:\s*[1-9]/);
    expect(cue).not.toMatch(/position:\s*(absolute|fixed|sticky)/);
  });

  it("sets scroll-padding so native focus scrolling reveals the whole row (#297)", () => {
    expect(declarationsFor(css, ".incident-list")).toMatch(/scroll-padding:\s*[1-9]/);
  });

  it("styles .incident-row-time as its own smaller, muted line", () => {
    const block = declarationsFor(css, ".incident-row-time");
    expect(block).toBeDefined();
    expect(block).toMatch(/display:\s*block/);
    expect(block).toMatch(/font-size:\s*0\.[0-9]+em|font-size:\s*\d+(\.\d+)?(px|%)/);
    expect(block).toMatch(/color:/);
  });
});

describe("incident list scrollbar and scroll cue (#122)", () => {
  const css = styles.cssText;
  const LIST = ".incident-list";

  it("keeps the list height and max-height at 148.7px (whole-row boundary)", () => {
    const block = declarationsFor(css, LIST);
    expect(block).toBeDefined();
    expect(block).toMatch(/max-height:\s*148\.7px/);
  });

  it("gives the webkit scrollbar a visible width of at least 8px", () => {
    const block = declarationsFor(css, `${LIST}::-webkit-scrollbar`);
    expect(block).toBeDefined();
    const width = Number(block!.match(/width:\s*(\d+)px/)![1]);
    expect(width).toBeGreaterThanOrEqual(8);
  });

  it("gives the scrollbar track a divider-colour background with a fallback", () => {
    const block = declarationsFor(css, `${LIST}::-webkit-scrollbar-track`);
    expect(block).toBeDefined();
    expect(block).toMatch(/background:\s*var\(--divider-color,\s*#e0e0e0\)/);
  });

  it("gives the scrollbar thumb a secondary-text colour, 4px radius and fallback", () => {
    const block = declarationsFor(css, `${LIST}::-webkit-scrollbar-thumb`);
    expect(block).toBeDefined();
    expect(block).toMatch(/background:\s*var\(--secondary-text-color,\s*#727272\)/);
    expect(block).toMatch(/border-radius:\s*4px/);
  });

  it("sets scrollbar-color to the thumb and track colours for Firefox", () => {
    const block = declarationsFor(css, LIST);
    expect(block).toMatch(
      /scrollbar-color:\s*var\(--secondary-text-color,\s*#727272\)\s+var\(--divider-color,\s*#e0e0e0\)/,
    );
  });

  it("has no ::after overlay on the list that covers rows (no sticky, no negative margin-top)", () => {
    // Match every rule whose selector targets .incident-list::after, in any form.
    const afterRules = [...css.matchAll(/\.incident-list[^{}]*::after\s*\{([^}]*)\}/g)].map((m) => m[1]!);
    for (const block of afterRules) {
      expect(block).not.toMatch(/position:\s*sticky/);
      expect(block).not.toMatch(/margin-top:\s*-/);
    }
  });
});

describe("incident row severity label (#122 r3)", () => {
  it("sets a bold font weight on .incident-row-severity", () => {
    const block = declarationsFor(styles.cssText, ".incident-row-severity");
    expect(block).toBeDefined();
    expect(block).toMatch(/font-weight:\s*(600|bold)/);
  });
});

describe("incident list narrow-card layout (#122)", () => {
  const css = styles.cssText;
  const LIST = ".incident-list";
  const ROW = ".incident-row";

  it("keeps the list within its card: width 100% and box-sizing border-box", () => {
    const block = declarationsFor(css, LIST);
    expect(block).toBeDefined();
    expect(block).toMatch(/width:\s*100%/);
    expect(block).toMatch(/box-sizing:\s*border-box/);
  });

  it("scrolls the list instead of growing: max-height 148.7px and overflow-y auto", () => {
    const block = declarationsFor(css, LIST);
    expect(block).toBeDefined();
    expect(block).toMatch(/max-height:\s*148\.7px/);
    expect(block).toMatch(/overflow-y:\s*auto/);
  });

  it("wraps long headlines inside a narrow card: white-space normal and word-break break-word", () => {
    const block = declarationsFor(css, ROW);
    expect(block).toBeDefined();
    expect(block).toMatch(/white-space:\s*normal/);
    expect(block).toMatch(/word-break:\s*break-word/);
  });

  it("keeps each row within the list: width 100% and box-sizing border-box", () => {
    const block = declarationsFor(css, ROW);
    expect(block).toBeDefined();
    expect(block).toMatch(/width:\s*100%/);
    expect(block).toMatch(/box-sizing:\s*border-box/);
  });
});

describe("incident popup surface meets its tip (#116 Gate 2)", () => {
  it("contains the content margin so the popup surface is not detached from the geometry", () => {
    const block = declarationsFor(styles.cssText, ".incident-popup-container .leaflet-popup-content-wrapper");
    expect(block).toMatch(/display:\s*flow-root/);
  });
});

describe("coarse-pointer close control keeps the theme glyph colour (#116 Gate 2)", () => {
  it("sets size only: no font shorthand or colour that would reset the dark glyph", () => {
    const block = declarationsInMedia(styles.cssText, "@media (pointer: coarse)", ".leaflet-popup-close-button");
    expect(block).toBeDefined();
    expect(block).not.toMatch(/(^|[;\s])font\s*:/);
    expect(block).not.toMatch(/(^|[;\s])color\s*:/);
  });
});

describe("narrow popup is compact without hiding fields (#116 Gate 2 round 4)", () => {
  it("tightens spacing at 480px and below", () => {
    const css = styles.cssText;
    const media = "@container (max-width: 480px)";
    const block = css.slice(css.indexOf("/* Compact narrow incident popup"));
    expect(css).toContain(media);
    expect(declarationsFor(block, ".incident-popup")).toMatch(/line-height:\s*1\.3/);
    expect(declarationsFor(block, ".incident-popup-details dd")).toMatch(/margin:\s*0 0 1px/);
    expect(block.slice(0, 900)).not.toMatch(/display:\s*none/);
  });
});

describe("map handoff contrast (#139 Gate 2)", () => {
  const css = () => styles.cssText;
  const themes = [
    { name: "light", text: "#212121", card: "#ffffff", primary: "#03a9f4" },
    { name: "dark", text: "#e1e1e1", card: "#1c1c1c", primary: "#03a9f4" },
  ];
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it("keeps the collapsed trigger pinned at the popup bottom so a tall title scrolls, not the trigger (#139)", () => {
    const block = declarationsFor(css(), ".map-handoff:not(:has(.map-handoff-panel))") ?? "";
    expect(block).toMatch(/position:\s*sticky/);
    expect(block).toMatch(/bottom:\s*0/);
  });

  it("never sets handoff text from the theme primary colour", () => {
    for (const sel of [".map-handoff-trigger", ".map-handoff-link", ".map-handoff-link.primary"]) {
      const block = declarationsFor(css(), sel) ?? "";
      expect(block, sel).not.toMatch(/(^|[;\s])color:\s*var\(--primary-color/);
      expect(block, sel).not.toMatch(/background:\s*var\(--primary-color/);
    }
  });
  it("pairs text with the card background so every theme gets 4.5:1", () => {
    expect(declarationsFor(css(), ".map-handoff-trigger")).toMatch(/color:\s*var\(--primary-text-color/);
    expect(declarationsFor(css(), ".map-handoff-link")).toMatch(/color:\s*var\(--primary-text-color/);
    const filled = declarationsFor(css(), ".map-handoff-link.primary") ?? "";
    expect(filled).toMatch(/background:\s*var\(--primary-text-color/);
    expect(filled).toMatch(/color:\s*var\(--card-background-color/);
    for (const t of themes) expect(ratio(t.text, t.card), t.name).toBeGreaterThanOrEqual(4.5);
  });
  it("out-ranks Leaflet's .leaflet-container a colour for both link variants", () => {
    // Leaflet CSS sets `.leaflet-container a { color: #0078A8 }` (specificity 0,1,1),
    // which beats a bare class selector and fails 4.5:1 on the dark card.
    const outlined = declarationsFor(css(), ".leaflet-container a.map-handoff-link") ?? "";
    expect(outlined).toMatch(/color:\s*var\(--primary-text-color/);
    const filled = declarationsFor(css(), ".leaflet-container a.map-handoff-link.primary") ?? "";
    expect(filled).toMatch(/color:\s*var\(--card-background-color/);
  });
});

describe("neutral no-basemap label placement (#133)", () => {
  const css = styles.cssText;
  it("sits bottom-left below the controls, non-interactive, clear of attribution and the badge", () => {
    const note = declarationsFor(css, ".basemap-neutral");
    expect(note).toMatch(/pointer-events:\s*none/);
    expect(note).toMatch(/bottom:\s*8px/);
    expect(note).toMatch(/max-width:\s*calc\(100% - 110px\)/);
    expect(declarationsFor(css, ".map-wrapper:has(.basemap-neutral:not(.is-visually-hidden)) > .badge-bottom-left")).toMatch(/bottom:\s*52px/);
    expect(declarationsFor(css, ".basemap-neutral.is-visually-hidden")).toMatch(/clip-path/);
  });
});

describe("one scrolling handoff flow (#139 rework)", () => {
  const css = styles.cssText;
  it("pins only the footer with Cancel and the cue", () => {
    const footer = declarationsFor(css, ".map-handoff-footer") ?? "";
    expect(footer).toMatch(/position:\s*sticky/);
    expect(footer).toMatch(/bottom:\s*0/);
    expect(footer).toMatch(/background:\s*var\(--card-background-color/);
    expect(declarationsFor(css, ".map-handoff-panel") ?? "").not.toMatch(/position:\s*sticky/);
    expect(declarationsFor(css, ".map-handoff-heading") ?? "").not.toMatch(/position:\s*sticky/);
    expect(declarationsFor(css, ".map-handoff-cancel")).toMatch(/width:\s*100%/);
    expect(declarationsFor(css, ".map-handoff:has(.map-handoff-panel)")).toMatch(/display:\s*contents/);
  });
  it("keeps the cue space reserved and readable", () => {
    expect(declarationsFor(css, ".map-handoff-cue")).toMatch(/min-height:\s*22px/);
    expect(declarationsFor(css, ".map-handoff-cue[hidden]")).toMatch(/visibility:\s*hidden/);
  });
  it("hides Fit all while a handoff panel is open, and keeps focused links clear of the footer", () => {
    expect(declarationsFor(css, ".leaflet-container:has(.map-handoff-panel) .fit-control")).toMatch(/display:\s*none/);
    expect(declarationsFor(css, ".leaflet-popup-content:has(.map-handoff-panel)")).toMatch(/scroll-padding-bottom:\s*\d+px/);
  });
  it("hides Fit all on narrow maps while a handoff popup, collapsed or expanded, is open", () => {
    expect(declarationsFor(css, ".leaflet-container.fit-control-suppressed .fit-control")).toMatch(/visibility:\s*hidden/);
  });
  it("wraps a long device label in full", () => {
    expect(declarationsFor(css, ".entity-popup-title")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(declarationsFor(css, ".zone-popup strong")).toMatch(/overflow-wrap:\s*anywhere/);
  });
});

describe("popup readable metadata and wrapping (#135 repair)", () => {
  const css = styles.cssText;
  it("derives muted popup text from the primary text and surface pair, not a bare secondary colour", () => {
    for (const selector of [".incident-popup-label", ".incident-popup-body", ".entity-popup-id", ".entity-popup-details dt"]) {
      const block = declarationsFor(css, selector);
      expect(block, selector).toMatch(/color:\s*color-mix\(in srgb,\s*var\(--primary-text-color[^)]*\)\s*\d+%,\s*var\(--card-background-color/);
      expect(block, selector).not.toMatch(/opacity/);
    }
  });
  it("gives popup values a real column and stacks label over value on narrow maps", () => {
    const block = declarationsFor(css, ".incident-popup-details");
    expect(block).toMatch(/grid-template-columns:\s*minmax\(min-content,\s*40%\)\s+minmax\(0,\s*1fr\)/);
    const narrow = css.match(/@container \(max-width: 480px\) \{[\s\S]*?\.incident-popup-details \{([^}]*)\}/);
    expect(narrow?.[1]).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });
  it("keeps advice text on a surface derived from the card pair, so a theme without a secondary background stays readable", () => {
    const block = declarationsFor(css, ".incident-popup-advice");
    expect(block).toMatch(/background:\s*color-mix\(in srgb,\s*var\(--primary-text-color[^)]*\)\s*\d+%,\s*var\(--card-background-color/);
    expect(block).toMatch(/color:\s*var\(--primary-text-color/);
  });
  it("scrolls a long narrow popup inside the map instead of growing past it", () => {
    const narrow = css.match(/@container \(max-width: 480px\) \{[\s\S]*?\.incident-popup-container \.leaflet-popup-content \{([^}]*)\}/);
    expect(narrow?.[1]).toMatch(/max-height:\s*\d+px/);
    expect(narrow?.[1]).toMatch(/overflow-y:\s*auto/);
  });
});

describe("popup single scroll region (#135 Gate 2 delta)", () => {
  const css = styles.cssText;
  it("scrolls natively with default chaining, a 3px inset focus ring and a Close gutter", () => {
    const block = declarationsFor(css, ".incident-popup-scroll") ?? "";
    expect(block).toMatch(/overflow-y:\s*auto/);
    expect(block).toMatch(/overscroll-behavior:\s*auto/);
    expect(block).toMatch(/margin-right:\s*2[4-9]px|margin-right:\s*3\dpx/);
    const focus = declarationsFor(css, ".incident-popup-scroll:focus-visible") ?? "";
    expect(focus).toMatch(/outline:\s*3px solid/);
    expect(focus).toMatch(/outline-offset:\s*-3px/);
  });
  it("keeps the cue in flow, never overlaid", () => {
    const cue = declarationsFor(css, ".incident-popup-cue") ?? "";
    expect(cue).not.toMatch(/position:\s*(absolute|fixed|sticky)/);
  });
  it("removes the nested advice scroller and the outer popup scroller for incident popups", () => {
    expect(declarationsFor(css, ".incident-popup-advice")).not.toMatch(/max-height|overflow/);
    expect(css).not.toMatch(/\.incident-popup-advice\s*\{[^}]*max-height/);
    expect(css).toMatch(/\.leaflet-popup-content:has\(> \.incident-popup\)\s*\{[^}]*overflow:\s*visible/);
  });
});

describe("incident pin edge (#336)", () => {
  const css = styles.cssText;
  const TILES = ".map-container:has(.leaflet-tile-pane > .leaflet-layer)";

  it("draws the edge in the symbol colour inside the disc", () => {
    const block = declarationsFor(css, ".incident-pin");
    expect(block).toMatch(/--pin-ring:\s*0 0 0 1px var\(--pin-symbol\)/);
    expect(block).toMatch(/box-shadow:\s*inset var\(--pin-ring\)/);
  });

  it("draws a white line around a dark line over map tiles", () => {
    expect(declarationsFor(css, `${TILES} .incident-pin`)).toMatch(/--pin-ring:\s*0 0 0 1px #fff, inset 0 0 0 2px #212121/);
  });

  it("shows 3px of the level colour inside the edge of a picture pin", () => {
    expect(declarationsFor(css, ".incident-pin-picture")).toMatch(/inset 0 0 0 4px var\(--pin-fill\)/);
    expect(declarationsFor(css, `${TILES} .incident-pin-picture`)).toMatch(/inset 0 0 0 5px var\(--pin-fill\)/);
  });

  it("keeps a real border inside the 40px box in forced colours", () => {
    const forced = allDeclarationsFor(css, ".incident-pin").find((block) => block.includes("CanvasText"));
    expect(forced).toMatch(/box-sizing:\s*border-box/);
    expect(forced).toMatch(/border:\s*2px solid CanvasText/);
  });

  it("puts the open pin above every level and the focused pin above that", () => {
    const zIndex = (selector: string) => Number(declarationsFor(css, selector)?.match(/z-index:\s*(\d+)\s*!important/)?.[1]);
    const open = zIndex('.leaflet-marker-icon.entity-marker[aria-expanded="true"]');
    expect(open).toBeGreaterThan(500000);
    expect(zIndex(".leaflet-marker-icon.entity-marker:focus-visible")).toBeGreaterThan(open);
  });

  it("keeps the focus outline clear of the pin edge", () => {
    const block = declarationsFor(css, ".leaflet-marker-icon.entity-marker:focus-visible");
    expect(block).toMatch(/outline-offset:\s*5px/);
    expect(block).toMatch(/box-shadow:\s*0 0 0 8px/);
  });
});
