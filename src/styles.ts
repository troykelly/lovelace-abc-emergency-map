/**
 * Styles for ABC Emergency Map Card
 */

import { css } from "lit";

export const styles = css`
  :host {
    display: block;
  }

  ha-card {
    height: 100%;
    overflow: hidden;
    /* Narrow rules follow the card width, not the viewport (#129). */
    container-type: inline-size;
    /* Theme-aware CSS custom properties for consistent styling */
    --map-shadow-color: rgba(0, 0, 0, 0.15);
    --map-border-color: var(--divider-color, rgba(0, 0, 0, 0.12));
  }

  /* Dark theme adjustments */
  ha-card.theme-dark {
    --map-shadow-color: rgba(0, 0, 0, 0.4);
    --map-border-color: var(--divider-color, rgba(255, 255, 255, 0.12));
  }

  /* Light theme explicit styling (for clarity) */
  ha-card.theme-light {
    --map-shadow-color: rgba(0, 0, 0, 0.15);
    --map-border-color: var(--divider-color, rgba(0, 0, 0, 0.12));
  }

  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 16px 16px 0;
    font-size: 1.2em;
    font-weight: 500;
  }

  .header-title {
    flex: 1;
  }

  /* Incident count badge */
  .incident-badge {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 16px;
    /* Browsers without relative colours, such as older Cast devices, get this
       fixed pair, which is the pair of the default themes. */
    --badge-default: #141414;
    background: var(--badge-default);
    color: #ffffff;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }

  ha-card.theme-dark .incident-badge {
    --badge-default: #e1e1e1;
    color: #1c1c1c;
  }

  /* Inverse pill (#336). The fill is the theme text colour, made opaque. It goes
     through the pill's own color: a value that is not a colour, or currentColor,
     then gives the inherited colour instead of no fill. The line and the texts are
     computed from that same color. A theme can make every background colour
     transparent, so those are not used. By WCAG luminance of the fill, clipped to
     sRGB: white up to 0.179, black up to 0.228, then #1c1c1c. That is at least
     4.5:1 on every fill. */
  @supports (color: color(from currentColor srgb-linear clamp(0, (0.5 - r) * 1000000, 1) g b / 1)) {
    .incident-badge,
    ha-card.theme-dark .incident-badge {
      --badge-luminance: (0.2126 * clamp(0, r, 1) + 0.7152 * clamp(0, g, 1) + 0.0722 * clamp(0, b, 1));
      --badge-ink: calc(clamp(0, (0.179 - var(--badge-luminance)) * 1000000, 1) +
        clamp(0, (var(--badge-luminance) - 0.228) * 1000000, 0.0116122));
      --badge-text: color(from currentColor srgb-linear var(--badge-ink) var(--badge-ink) var(--badge-ink) / 1);
      color: var(--primary-text-color, var(--badge-default));
      background: rgb(from currentColor clamp(0, r, 255) clamp(0, g, 255) clamp(0, b, 255) / 1);
    }

    /* In a color property, currentColor is the inherited colour: the pill's. */
    .incident-badge .badge-count {
      color: var(--badge-text);
    }

    /* Softer than the count, but only where the fill leaves enough contrast. */
    .incident-badge .badge-new {
      opacity: 1;
      color: color(from currentColor srgb-linear var(--badge-ink) var(--badge-ink) var(--badge-ink) /
        clamp(0.9, 0.9 + min(var(--badge-luminance) - 0.12, 0.35 - var(--badge-luminance)) * 1000000, 1));
    }
  }

  .incident-badge ha-icon {
    --mdc-icon-size: 16px;
  }

  .badge-count {
    font-weight: 700;
  }

  /* Over map tiles of any colour, a line in the text colour keeps the badge edge
     visible (#336). */
  .map-wrapper:has(.leaflet-tile-pane > .leaflet-layer) > .incident-badge {
    outline: 1px solid var(--badge-text, currentColor);
    outline-offset: -1px;
  }

  /* Badge placement over the map (#128). Stays above Leaflet panes and
     controls, and does not cover the attribution or zoom control. */
  .map-wrapper > .incident-badge {
    position: absolute;
    z-index: 800;
    pointer-events: none;
    max-width: calc(100% - 24px);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Reserve the left control column even when local/all and empty-state
     controls grow taller than a short map (#94). */
  .map-wrapper > .badge-top-left {
    top: 8px;
    left: 120px;
    max-width: calc(100% - 128px);
  }

  .map-wrapper > .badge-top-right {
    top: 8px;
    right: 8px;
  }

  .map-wrapper > .badge-bottom-left {
    bottom: 28px;
    left: 120px;
    max-width: calc(100% - 128px);
  }

  .map-wrapper > .badge-bottom-right {
    bottom: 28px;
    right: 8px;
  }

  .badge-new {
    font-size: 11px;
    font-weight: 400;
    opacity: 0.9;
    margin-left: 4px;
    padding-left: 6px;
    border-left: 1px solid currentColor;
  }

  .source-status {
    padding: 4px 16px;
    font-size: 0.9em;
  }

  /* #134 grouped markers */
  ha-card:has(> .group-rail) {
    position: relative;
  }

  .group-rail {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    padding: 6px;
  }

  .group-rail:empty {
    display: none;
  }

  .group-control,
  .group-action,
  .group-row {
    box-sizing: border-box;
    min-width: 44px;
    min-height: 44px;
    padding: 4px 8px;
    font: inherit;
    line-height: 1.25;
    color: var(--primary-text-color, #111);
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 2px solid var(--secondary-text-color, #5d6873);
    border-radius: 8px;
    cursor: pointer;
    overflow-wrap: anywhere;
    touch-action: manipulation;
  }

  .group-control {
    flex: 1 1 6.5rem;
    max-width: 16rem;
    position: relative;
    z-index: 2;
    font-size: 0.85rem;
    border-left-width: 6px;
  }

  .group-control.group-person {
    border-left-style: double;
  }

  /* Keep the grouped warning level visible beside text even when points sit apart. */
  .group-control.group-warning-control > svg {
    display: block;
    margin: 0 auto;
  }

  .group-control span,
  .group-row span {
    display: block;
  }

  .group-title {
    font-weight: 700;
  }

  .group-panel {
    flex: none;
    max-height: 60vh;
    overflow: auto;
    padding: 8px;
    overflow-wrap: anywhere;
  }

  /* Focus must stop below the Home Assistant header. */
  .group-control,
  .group-panel button,
  .group-panel h3,
  .group-panel a,
  .group-panel .map-handoff-heading,
  ha-card:has(.group-panel) button[data-incident-id] {
    scroll-margin-top: calc(var(--header-height, 0px) + var(--safe-area-inset-top, 0px));
  }

  /* The handoff's pinned Cancel footer must not cover a focused link. */
  .group-panel:has(.map-handoff-panel) {
    scroll-padding-bottom: 5rem;
  }

  .group-panel:empty {
    display: none;
  }

  .group-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .group-panel h3 {
    margin: 8px 0;
    font-size: 1rem;
  }

  .group-panel ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .group-panel li {
    margin: 0 0 6px;
  }

  .group-row {
    display: block;
    width: 100%;
    text-align: left;
    border-left-width: 8px;
  }

  .group-control:focus-visible,
  .group-action:focus-visible,
  .group-row:focus-visible,
  .group-target:focus-visible,
  .group-panel h3:focus-visible {
    outline: 3px solid var(--primary-color, #1a3fb0);
    outline-offset: 2px;
  }

  .group-connectors {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    pointer-events: none;
    z-index: 1;
  }

  .group-target-icon {
    background: none;
    border: 0;
  }

  .group-target {
    display: block;
    position: relative;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    pointer-events: none;
  }

  .group-spot {
    position: absolute;
    width: 24px;
    height: 24px;
    margin: -12px 0 0 -12px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    pointer-events: auto;
  }

  .group-spot::after {
    content: "";
    position: absolute;
    inset: 1px;
    border: 1px solid var(--group-edge, var(--primary-text-color, #111));
    border-radius: 50%;
    background: var(--group-fill, transparent);
    box-shadow: 0 0 0 1px var(--ha-card-background, #fff);
    pointer-events: none;
  }

  /* Keep the warning disc and its glyph in the same paint layer, above
     person squares, without changing the hit spots or their DOM order. */
  .group-spot.group-warning:not(.group-glyph-suppressed) {
    z-index: 1;
  }

  .group-spot.group-warning > svg {
    position: relative;
    z-index: 1;
    width: 14px;
    height: 14px;
    color: var(--group-ink, #fff);
    pointer-events: none;
  }

  .group-spot.group-glyph-suppressed::after {
    display: none;
  }

  .group-spot.group-person::after {
    inset: 3px;
    border-radius: 2px;
    background: var(--ha-card-background, #fff);
    border: 2px solid var(--primary-text-color, #111);
    box-shadow: 0 0 0 1px var(--ha-card-background, #fff);
  }

  .map-wrapper {
    position: relative;
    width: 100%;
    height: 300px;
    /* Popups size against the map height with cqh units (#129). */
    container-type: size;
    /* Own stacking context: Leaflet's panes and controls use z-index 400-1000
       and must not compete with page-level dialogs such as the sensor detail
       modal opened from tile card sensors (see #97). */
    isolation: isolate;
  }

  .map-external-toolbar:not([hidden]),
  .map-external-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 8px;
  }

  .map-external-toolbar .leaflet-control,
  .map-external-attribution .leaflet-control {
    float: none;
    margin: 0;
  }

  .map-external-toolbar :is(.leaflet-control-zoom, .fit-control) {
    display: flex;
    flex-wrap: wrap;
    max-width: 100%;
  }

  .map-external-toolbar > .incident-badge {
    margin-inline-start: auto;
  }

  .map-external-toolbar .leaflet-control-zoom a {
    display: grid;
    place-items: center;
    min-width: 44px;
    min-height: 44px;
    font-size: 20px;
    background: var(--card-background-color, white);
    color: var(--primary-text-color, #212121);
  }

  /* Above the map, not over it: the notice stays until the settings change, and
     must not cover incidents (#351). */
  .basemap-status {
    /* Home Assistant's light warning colour alone has 1.9:1 on a white card. */
    --basemap-status-accent: color-mix(in srgb, var(--warning-color, #ffa600) 50%, var(--primary-text-color, #182630));
    display: grid;
    gap: 3px;
    margin-block: 4px;
    /* With the bar, the text starts where the card title starts. */
    padding: 4px 16px 4px 12px;
    border-inline-start: 4px solid var(--basemap-status-accent);
    color: var(--primary-text-color, #182630);
    font-size: 14px;
    line-height: 1.35;
  }

  .basemap-status ha-icon {
    --mdc-icon-size: 18px;
    color: var(--basemap-status-accent);
  }

  /* Experimental provider: warning and retry are outside the map, not over
     its incidents or controls. The neutral loading chip is noninteractive. */
  .ha-tile-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    border-inline-start: 4px solid var(--warning-color, #a45600);
    background: var(--card-background-color, #fff);
    color: var(--primary-text-color, #182630);
    font-size: 14px;
  }

  .ha-tile-error span { flex: 1; }
  .ha-tile-error button {
    min-height: 44px;
    color: var(--primary-text-color, #182630);
    background: var(--card-background-color, #fff);
    border: 1px solid var(--divider-color, #9aa5ab);
    border-radius: 4px;
  }
  .ha-tile-error button:focus-visible { outline: 2px solid var(--primary-color, #005a9c); outline-offset: 2px; }

  /* Incidents that marker_min_zoom hides (#357). Attached under the map: it covers
     nothing, and the map stays in place when a zoom adds or removes it. It has the
     weight of the basemap notice, in the theme's information colour. A value that is
     not a colour gives the text colour: the bar and the icon inherit it. */
  .hidden-incidents {
    --hidden-incidents-accent: color-mix(in srgb, var(--info-color, #039be5) 45%, var(--primary-text-color, #182630));
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 52px;
    box-sizing: border-box;
    padding: 4px 12px;
    border-inline-start: 4px solid;
    border-inline-start-color: var(--hidden-incidents-accent);
    color: var(--primary-text-color, #182630);
    font-size: 14px;
    line-height: 1.3;
  }

  /* Hue from the information colour, lightness from the text colour, moved 20% to the
     middle. So the contrast follows the text, not the theme's choice of blue: 3:1 or
     more wherever the text has 4.5:1. "none" takes the part of the other colour. */
  @supports (color: color-mix(in oklch, oklch(from red calc(l + (0.6 - l) * 0.2) none none / 1), oklch(from red none min(c, 0.12) h / 1))) {
    .hidden-incidents {
      --hidden-incidents-accent: color-mix(in oklch,
        oklch(from var(--primary-text-color, #182630) calc(l + (0.6 - l) * 0.2) none none / 1),
        oklch(from var(--info-color, #039be5) none min(c, 0.12) h / 1));
    }
  }

  .hidden-incidents ha-icon {
    flex: none;
    --mdc-icon-size: 20px;
    color: var(--hidden-incidents-accent);
  }

  .hidden-incidents span {
    flex: 1;
    min-width: 0;
  }

  .hidden-incidents strong {
    font-weight: 500;
  }

  .hidden-incidents button {
    flex: none;
    min-width: 44px;
    min-height: 44px;
    padding: 0 12px;
    border: 1px solid currentColor;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    touch-action: manipulation;
  }

  .hidden-incidents button[aria-busy] {
    border-style: dashed;
    cursor: progress;
  }

  .hidden-incidents button:focus-visible {
    outline: 3px solid currentColor;
    outline-offset: 2px;
  }

  /* A shortcut for keyboards and screen readers. With focus it takes the place of the text. */
  .hidden-incidents .hidden-incidents-go {
    position: absolute;
    inset-inline-start: 8px;
    top: 4px;
  }

  .hidden-incidents .hidden-incidents-go:not(:focus) {
    width: 1px;
    min-width: 0;
    height: 1px;
    min-height: 0;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .hidden-incidents:has(.hidden-incidents-go:focus) :is(span, ha-icon) {
    visibility: hidden;
  }

  /* On a tall map the strip can be far from the empty middle, or below the screen. */
  .hidden-incidents-line {
    display: none;
  }

  @container (min-height: 480px) {
    .hidden-incidents-line {
      position: absolute;
      z-index: 690;
      inset: 0;
      display: block;
      width: fit-content;
      max-width: calc(100% - 24px);
      height: fit-content;
      margin: auto;
      color: var(--primary-text-color, #182630);
      font-size: 16px;
      line-height: 1.35;
      text-align: center;
      text-wrap: balance;
      pointer-events: none;
    }

    /* Map tiles can be any colour. */
    .map-wrapper:has(.leaflet-tile-pane > .leaflet-layer) .hidden-incidents-line {
      box-sizing: border-box;
      padding: 6px 10px;
      border-radius: 6px;
      background: var(--card-background-color, #fff);
    }
  }

  /* Map focus: inside the edge, because the card clips an outer ring. The second
     line keeps it visible over tiles of any colour. */
  .map-container:focus-visible {
    outline: none;
  }

  .map-wrapper:has(> .map-container:focus-visible)::after {
    content: "";
    position: absolute;
    z-index: 1200;
    inset: 0;
    border: 3px solid currentColor;
    border-radius: 0 0 var(--ha-card-border-radius, 12px) var(--ha-card-border-radius, 12px);
    color: var(--primary-text-color, #182630);
    box-shadow: inset 0 0 0 2px var(--card-background-color, #fff);
    pointer-events: none;
  }

  .ha-tile-loading {
    position: absolute;
    z-index: 700;
    left: 8px;
    bottom: 8px;
    max-width: calc(100% - 110px);
    padding: 3px 8px;
    border: 1px solid var(--divider-color, #9aa5ab);
    border-radius: 10px;
    background: var(--card-background-color, #fff);
    color: var(--primary-text-color, #182630);
    font-size: 12px;
    pointer-events: none;
  }
  .map-wrapper:has(.ha-tile-loading) > .badge-bottom-left { bottom: 52px; }

  /* Neutral, non-live label for a deliberate "no basemap" choice (#133).
     Bottom-left, clear of the top-left controls, bottom-right attribution and popups. */
  .basemap-neutral {
    position: absolute;
    z-index: 700;
    left: 8px;
    bottom: 8px;
    max-width: calc(100% - 110px);
    box-sizing: border-box;
    padding: 3px 8px;
    border: 1px solid var(--divider-color, #9aa5ab);
    border-radius: 10px;
    background: var(--card-background-color, #fff);
    color: var(--secondary-text-color, #334b59);
    font-size: 12px;
    line-height: 1.3;
    pointer-events: none;
  }

  /* A configured bottom-left badge moves above the label rather than overlapping it. */
  .map-wrapper:has(.basemap-neutral:not(.is-visually-hidden)) > .badge-bottom-left {
    bottom: 52px;
  }

  .basemap-neutral.is-visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .basemap-status span {
    color: var(--secondary-text-color, #334b59);
  }

  .map-container {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    height: 100%;
    width: 100%;
  }

  /* Leaflet adds leaflet-container to the existing #map element. */
  .map-container.leaflet-container {
    background: var(--secondary-background-color, #e2e2e2);
    height: 100% !important;
    width: 100% !important;
    border-radius: 0 0 var(--ha-card-border-radius, 12px)
      var(--ha-card-border-radius, 12px);
  }

  ha-card.theme-dark .map-container.leaflet-container {
    background: var(--secondary-background-color, #33424c) !important;
  }

  /* Loading state */
  .loading-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    box-sizing: border-box;
    overflow: auto;
    gap: 16px;
    color: var(--primary-text-color, #333);
  }

  .loading-text {
    font-size: 14px;
    opacity: 0.7;
  }

  /* Error state */
  .error-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    box-sizing: border-box;
    overflow: auto;
    gap: 16px;
    color: var(--error-color, #cc0000);
    padding: 16px;
    text-align: center;
  }

  .error-container ha-icon {
    --mdc-icon-size: 48px;
  }

  .error-text {
    font-size: 14px;
    max-width: 300px;
  }

  .error-hint {
    font-size: 12px;
    color: var(--secondary-text-color, #666);
    margin-top: 4px;
    max-width: 280px;
  }

  /* Leaflet controls styling to match HA theme */
  .leaflet-control-zoom a {
    background: var(--card-background-color, white) !important;
    color: var(--primary-text-color, #333) !important;
  }

  .leaflet-control-zoom a:hover {
    background: var(--secondary-background-color, #f5f5f5) !important;
  }

  .leaflet-control-attribution {
    background: var(--card-background-color, rgba(255, 255, 255, 0.8)) !important;
    color: var(--secondary-text-color, #666) !important;
    font-size: 10px;
  }

  .leaflet-control-attribution a {
    color: var(--primary-color, #03a9f4) !important;
  }

  /* Entity marker styles */
  .entity-marker {
    background: transparent;
    border: none;
  }

  .entity-marker > div {
    transition: transform 0.2s ease;
  }

  .entity-marker:hover > div {
    transform: scale(1.1);
  }

  /* Warning keyboard opener (#307): a real Leaflet marker that stays invisible and
     inert for pointer users, and shows a named severity chip with a full focus
     outline only while it holds keyboard focus. No permanent icon at any zoom. */
  .leaflet-marker-icon.incident-keyboard-opener {
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    opacity: 0;
    pointer-events: none !important;
    overflow: visible;
  }

  .leaflet-marker-icon.incident-keyboard-opener:focus,
  .leaflet-marker-icon.incident-keyboard-opener:focus-visible {
    opacity: 1;
    pointer-events: auto !important;
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: 5px;
    border-radius: 8px;
    box-shadow: 0 0 0 8px var(--card-background-color, #fff);
    z-index: 1000000 !important;
  }

  .incident-keyboard-opener-chip {
    display: block;
    max-width: 160px;
    padding: 6px 8px;
    border: 2px solid #fff;
    border-radius: 4px;
    font: 600 12px/1.2 Roboto, system-ui, sans-serif;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  /* Incident pin edge (#336), painted inside the 40px disc. It has the symbol colour:
     on the plain light and dark maps the edge or the fill is at least 3:1, and
     overlapping pins stay apart. */
  .incident-pin {
    --pin-ring: 0 0 0 1px var(--pin-symbol);
    box-shadow: inset var(--pin-ring), 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  /* The level colour goes through color: a configured value that is not a colour
     must not remove the whole edge. */
  .incident-pin-picture {
    position: relative;
    color: var(--pin-fill);
    box-shadow: inset var(--pin-ring), inset 0 0 0 4px currentColor, 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  /* Map tiles can be any colour: a white line around a dark ring always shows one of them. */
  .map-container:has(.leaflet-tile-pane > .leaflet-layer) .incident-pin {
    --pin-ring: 0 0 0 1px #fff, inset 0 0 0 2px #212121;
  }

  .map-container:has(.leaflet-tile-pane > .leaflet-layer) .incident-pin-picture {
    box-shadow: inset var(--pin-ring), inset 0 0 0 5px currentColor, 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  /* A dark edge disappears on a plain dark map and the pin looks smaller. There it
     sits outside the disc, so the level colour fills the whole 40px (#340). */
  ha-card.theme-dark .map-container:not(:has(.leaflet-tile-pane > .leaflet-layer)) .incident-pin-dark-edge {
    box-shadow: 0 0 0 1px var(--pin-symbol), 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  ha-card.theme-dark .map-container:not(:has(.leaflet-tile-pane > .leaflet-layer)) .incident-pin-picture.incident-pin-dark-edge {
    box-shadow: 0 0 0 1px var(--pin-symbol), inset 0 0 0 3px currentColor, 0 2px 6px rgba(0, 0, 0, 0.3);
  }

  .incident-pin > svg {
    flex: none;
  }

  /* Level mark on a picture pin (#340): at the top right, because within a level the
     southern pin covers the lower part of the northern one, and inside the disc, so
     it stays on its own pin. */
  .level-mark {
    position: absolute;
    top: 3px;
    right: 3px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--pin-fill);
    color: var(--pin-symbol);
    box-shadow: inset 0 0 0 1px var(--pin-symbol);
  }

  .map-container:has(.leaflet-tile-pane > .leaflet-layer) .level-mark {
    box-shadow: inset 0 0 0 1px #212121, 0 0 0 1px #fff;
  }

  /* Legend of the warning levels (#340): its own row, with the left padding and the
     icon column of the source status row. */
  .level-legend {
    padding: 0 16px;
    font-size: 0.9em;
    color: var(--primary-text-color, #212121);
  }

  .level-legend summary {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    list-style: none;
    cursor: pointer;
  }

  .level-legend summary::-webkit-details-marker {
    display: none;
  }

  .level-legend summary ha-icon {
    flex: none;
    width: 24px;
    height: 24px;
  }

  .level-legend[open] summary ha-icon {
    transform: rotate(90deg);
  }

  .level-legend summary:focus-visible {
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: -3px;
    border-radius: 4px;
  }

  .level-legend ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
    gap: 8px 16px;
    margin: 0;
    padding: 0 0 12px;
    list-style: none;
  }

  .level-legend li {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    line-height: 1.35;
  }

  .level-legend .incident-pin {
    flex: none;
    box-shadow: inset var(--pin-ring);
  }

  .legend-name {
    display: block;
    font-weight: 600;
  }

  /* Connectors of grouped markers cross this row behind its text. */
  .level-legend summary span,
  .level-legend li {
    position: relative;
    z-index: 2;
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }

  /* The open pin stays above every warning level; the focused pin is above it. */
  .leaflet-marker-icon.entity-marker[aria-expanded="true"] {
    z-index: 999999 !important;
  }

  /* Marker keyboard focus: full unclipped outline (#307), 5px clear of the pin edge (#336). */
  .leaflet-marker-icon.entity-marker:focus-visible {
    z-index: 1000000 !important;
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: 5px;
    box-shadow: 0 0 0 8px var(--card-background-color, #fff);
    border-radius: 50%;
  }

  /* Focus scrolling keeps targets below the sticky Home Assistant header (#129). */
  .incident-popup-scroll,
  .leaflet-popup a,
  .leaflet-popup-content-wrapper,
  .leaflet-marker-icon {
    scroll-margin-top: calc(var(--header-height, 56px) + 8px);
  }

  /* The hidden marker's tooltip stays at its place, clipped or under chrome. */
  .leaflet-container:has([data-focus-selected]) .leaflet-tooltip {
    visibility: hidden;
  }

  .leaflet-container.has-keyboard-tooltip .leaflet-tooltip {
    visibility: hidden;
  }

  /* A displaced popup tip would point to a different incident. */
  .keyboard-popup-offset .leaflet-popup-tip-container {
    visibility: hidden;
  }

  .keyboard-marker-tooltip {
    display: block;
    box-sizing: border-box;
    border: 1px solid currentColor;
    border-radius: 4px;
    padding: 4px 8px;
    overflow-wrap: anywhere;
    background: var(--card-background-color, white);
    color: var(--primary-text-color, #212121);
    font: 600 13px/1.35 system-ui, sans-serif;
  }

  .leaflet-container > .keyboard-marker-tooltip {
    position: absolute;
    z-index: 850;
    pointer-events: none;
    max-width: calc(100% - 16px);
  }

  /* The keyboard selection of a hidden marker (#129). A dashed button surface,
     not a marker: it has no place on the map. */
  .leaflet-container .focus-selection {
    position: absolute;
    z-index: 900;
    box-sizing: border-box;
    margin: 0;
    min-height: 36px;
    padding: 4px 8px;
    border: 2px dashed var(--primary-text-color, #212121);
    border-radius: 6px;
    background: var(--card-background-color, #fff);
    color: var(--primary-text-color, #212121);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
    font: 600 12px/14px Roboto, system-ui, sans-serif;
    text-align: center;
    overflow-wrap: anywhere;
    cursor: pointer;
    scroll-margin-top: calc(var(--header-height, 56px) + 8px);
  }

  /* Hidden state for markers (zoom-based visibility) */
  .entity-marker.zoom-hidden {
    opacity: 0 !important;
    pointer-events: none !important;
    transition: opacity 0.2s ease;
  }

  .entity-marker:not(.zoom-hidden) {
    opacity: 1;
    transition: opacity 0.2s ease;
  }

  .entity-popup {
    font-size: 13px;
    line-height: 1.4;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .entity-popup-title {
    overflow-wrap: anywhere;
    margin: 0 0 4px 0;
    padding-right: 28px;
    overflow-wrap: anywhere;
    font-size: 14px;
    font-weight: 600;
    color: var(--primary-text-color, #333);
  }

  .entity-popup-id {
    display: block;
    margin-bottom: 8px;
    color: var(--primary-text-color, #333);
    color: color-mix(in srgb, var(--primary-text-color, #333) 78%, var(--card-background-color, #fff));
  }

  .entity-popup-details {
    margin: 0;
    display: grid;
    grid-template-columns: minmax(min-content, 45%) minmax(0, 1fr);
    gap: 4px 8px;
  }

  .entity-popup-details dt {
    font-weight: 500;
    color: var(--primary-text-color, #333);
    color: color-mix(in srgb, var(--primary-text-color, #333) 78%, var(--card-background-color, #fff));
  }

  .entity-popup-details dd {
    margin: 0;
    color: var(--primary-text-color, #333);
  }

  /* A screen-reader-only state term remains a grid item; start its value in column two. */
  .entity-popup-details dt.sr-only + dd {
    grid-column: 2;
  }

  .entity-popup strong {
    color: var(--primary-text-color, #333);
  }

  .entity-popup small {
    color: var(--primary-text-color, #333);
    color: color-mix(in srgb, var(--primary-text-color, #333) 78%, var(--card-background-color, #fff));
  }

  /* Leaflet popup styling to match HA theme */
  .leaflet-popup-content-wrapper {
    background: var(--card-background-color, white);
    color: var(--primary-text-color, #333);
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
  }

  .leaflet-popup-tip {
    background: var(--card-background-color, white);
  }

  .fit-control-explanation {
    display: block;
    padding: 6px 12px;
    overflow-wrap: anywhere;
    font-size: 11px;
    line-height: 1.3;
    white-space: normal;
    background: var(--card-background-color, white);
    color: var(--secondary-text-color, #666);
  }

  /* Leaflet tooltip styling */
  .leaflet-tooltip {
    background: var(--card-background-color, white);
    color: var(--primary-text-color, #333);
    border: none;
    border-radius: 4px;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
    padding: 4px 8px;
    font-size: 12px;
  }

  .leaflet-tooltip-top:before {
    border-top-color: var(--card-background-color, white);
  }

  /* Zone popup styles */
  .zone-popup {
    font-size: 13px;
    line-height: 1.4;
  }

  .zone-popup strong {
    color: var(--primary-text-color, #333);
    overflow-wrap: anywhere;
  }

  .zone-popup small {
    color: var(--secondary-text-color, #666);
  }

  .zone-popup em {
    color: var(--secondary-text-color, #888);
    font-style: italic;
  }

  /* View-only map handoff (#139) */
  .map-handoff-trigger {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 44px;
    margin-top: 10px;
    padding: 0 10px;
    border: 1px solid var(--primary-text-color, #212121);
    border-radius: 6px;
    background: none;
    color: var(--primary-text-color, #212121);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  .map-handoff-chevron {
    margin-left: auto;
  }

  .map-handoff-trigger:focus-visible,
  .map-handoff-link:focus-visible,
  .map-handoff-cancel:focus-visible,
  .map-handoff-heading:focus-visible {
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: 2px;
  }

  .map-handoff-panel {
    margin-top: 8px;
    padding: 10px;
    border: 1px solid var(--divider-color, #d6d6d6);
    border-radius: 6px;
  }

  .map-handoff-heading {
    margin: 0 0 6px;
    font-size: 13px;
    color: var(--primary-text-color, #212121);
  }

  .map-handoff-caution {
    margin: 0 0 8px;
    padding: 8px;
    border-left: 4px solid var(--primary-text-color, #212121);
    background: var(--secondary-background-color, #f0f0f0);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
  }

  .map-handoff-note,
  .map-handoff-reason {
    margin: 6px 0;
    color: var(--secondary-text-color, #5f5f5f);
    font-size: 12px;
  }

  .map-handoff-link {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin-top: 6px;
    padding: 0 10px;
    border: 1px solid var(--primary-text-color, #212121);
    border-radius: 6px;
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    text-decoration: none;
  }

  .map-handoff-link.primary {
    background: var(--primary-text-color, #212121);
    color: var(--card-background-color, #fff);
  }

  .leaflet-container a.map-handoff-link {
    color: var(--primary-text-color, #212121);
  }

  .leaflet-container a.map-handoff-link.primary {
    color: var(--card-background-color, #fff);
  }

  .map-handoff-footer {
    position: sticky;
    bottom: 0;
    z-index: 1;
    margin: 0;
    padding: 8px 0 0;
    background: var(--card-background-color, #fff);
    border-top: 1px solid var(--divider-color, #d6d6d6);
  }

  /* Lets the pinned footer stick to the popup scroll area, not to the panel. */
  .map-handoff:has(.map-handoff-panel) {
    display: contents;
  }

  /* Collapsed: a tall title scrolls, while the trigger stays pinned inside the map (#139). */
  .map-handoff:not(:has(.map-handoff-panel)) {
    position: sticky;
    bottom: 0;
    z-index: 1;
    padding-top: 1px;
    background: var(--card-background-color, #fff);
  }

  .map-handoff-cue {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 22px;
    font-size: 12px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
    background: var(--secondary-background-color, #f0f0f0);
  }

  .map-handoff-cue[hidden] {
    display: flex;
    visibility: hidden;
  }

  /* One scroll area: focus rings and link jumps stay clear of the pinned footer. */
  .leaflet-popup-content:has(.map-handoff-panel) {
    scroll-padding-bottom: 96px;
    overscroll-behavior: contain;
  }

  .leaflet-popup-content:has(.map-handoff-panel):focus-visible {
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: -3px;
  }

  /* No Fit all overlap while a handoff is expanded. */
  .leaflet-container:has(.map-handoff-panel) .fit-control {
    display: none;
  }

  /* Narrow maps: no Fit all beside a collapsed or expanded place popup (#139). */
  /* visibility keeps the control geometry, so popup width and clearance maths do not change. */
  .leaflet-container.fit-control-suppressed .fit-control {
    visibility: hidden;
  }

  .map-handoff-cancel {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 44px;
    margin-top: 6px;
    padding: 0 14px;
    border: 1px solid var(--primary-text-color, #212121);
    border-radius: 6px;
    background: none;
    color: var(--primary-text-color, #212121);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  /* Fit to entities control button */
  .fit-control {
    margin-top: 10px;
    display: grid;
  }

  .fit-control-button {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 84px;
    min-height: 44px;
    padding: 0 8px;
    border: 0;
    border-bottom: 1px solid var(--divider-color, #ccc);
    font: inherit;
    font-size: 13px;
    white-space: nowrap;
    background: var(--card-background-color, white) !important;
    color: var(--primary-text-color, #333) !important;
    text-decoration: none;
    cursor: pointer;
  }

  .fit-control-button.fit-control-compact {
    min-width: 54px;
    box-sizing: border-box;
  }

  .fit-control-status:not([hidden]) {
    display: block;
    max-width: 84px;
    padding: 4px;
    font-size: 11px;
    line-height: 1.3;
    background: var(--card-background-color, white);
    color: var(--primary-text-color, #333);
  }

  .fit-local-short { display: none; }

  /* Keep localized controls inside the map when a narrow card leaves little room. */
  @container (max-width: 420px) {
    .fit-local-full { display: none; }
    .fit-local-short { display: inline; }

    .fit-control {
      max-width: min(44cqw, 176px);
    }

    .fit-control-button {
      box-sizing: border-box;
      max-width: 100%;
      min-width: 0;
      white-space: normal;
      text-align: center;
      overflow-wrap: anywhere;
    }

    .fit-control-button.fit-control-compact {
      min-width: 44px;
      white-space: nowrap;
    }

    .fit-control-status:not([hidden]) {
      box-sizing: border-box;
      max-width: 100%;
      overflow-wrap: anywhere;
    }
  }

  .fit-control-button:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .fit-control-button:hover {
    background: var(--secondary-background-color, #f5f5f5) !important;
  }

  .fit-control-button ha-icon {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Incident popup styles */
  .incident-popup {
    font-size: 13px;
    line-height: 1.5;
    min-width: 0;
    overflow-wrap: anywhere;
    max-width: 300px;
  }

  .incident-popup-header {
    margin-bottom: 8px;
    padding-bottom: 6px;
    /* The Close control has its own gutter beside the scroll region (#135). */
    padding-right: 0;
    border-bottom: 1px solid var(--divider-color, #e0e0e0);
  }

  .incident-popup-header strong,
  .incident-popup-title {
    margin: 0;
    color: var(--primary-text-color, #333);
    font-size: 14px;
    font-weight: 600;
    word-wrap: break-word;
  }

  .incident-popup-body {
    color: var(--primary-text-color, #333);
    color: color-mix(in srgb, var(--primary-text-color, #333) 78%, var(--card-background-color, #fff));
  }

  .incident-alert-badge {
    display: inline-block;
    padding: 3px 8px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 8px;
  }

  .incident-alert-badge > svg,
  .incident-row-severity > svg {
    margin-inline-end: 4px;
    vertical-align: -2px;
  }

  .incident-popup-details {
    display: grid;
    grid-template-columns: minmax(min-content, 40%) minmax(0, 1fr);
    overflow-wrap: anywhere;
    column-gap: 8px;
    margin: 4px 0;
  }

  .incident-popup-details dd {
    min-width: 0;
    margin: 0 0 4px;
    overflow-wrap: anywhere;
  }

  .incident-popup-row {
    margin: 4px 0;
    font-size: 12px;
  }

  .incident-popup-label {
    color: var(--primary-text-color, #333);
    color: color-mix(in srgb, var(--primary-text-color, #333) 78%, var(--card-background-color, #fff));
    margin-right: 4px;
  }

  .incident-popup-advice {
    margin: 8px 0;
    padding: 8px;
    background: color-mix(in srgb, var(--primary-text-color, #212121) 8%, var(--card-background-color, #fff));
    color: var(--primary-text-color, #212121);
    border-radius: 4px;
    font-size: 12px;
    line-height: 1.4;
  }

  /* One native scrolling region (#135): default chaining at both ends, no wheel handler,
     separate gutter so the scrollbar never sits under the Close control. */
  .incident-popup-scroll {
    /* 140px holds the margins, scroll cue, tip, badge and attribution (#129). */
    max-height: 264px; /* Browsers without cqh units. */
    max-height: min(264px, max(64px, calc(100cqh - 140px)));
    margin: 0;
    margin-right: 30px;
    overflow-y: auto;
    overscroll-behavior: auto;
    scrollbar-width: auto;
  }

  .incident-popup-scroll:focus-visible {
    outline: 3px solid var(--primary-text-color, #212121);
    outline-offset: -3px;
  }

  /* The cue sits below the region in normal flow, never over text. */
  .incident-popup-cue {
    min-height: 24px;
    margin-top: 4px;
    padding: 4px 8px;
    box-sizing: border-box;
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
    color: var(--primary-text-color, #212121);
    border-top: 1px solid var(--divider-color, #e0e0e0);
  }

  .incident-popup-cue[hidden] {
    display: none;
  }

  .incident-popup-cue[data-state="end"] {
    font-weight: 400;
  }

  .incident-popup-link {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--divider-color, #e0e0e0);
  }

  .incident-popup-link a {
    color: var(--primary-color, #03a9f4);
    text-decoration: none;
    font-size: 12px;
    font-weight: 500;
  }

  .incident-popup-link a:hover {
    text-decoration: underline;
  }

  /* Responsive popup container */
  .incident-popup-container .leaflet-popup-content {
    margin: 12px;
  }

  .incident-popup-container .leaflet-popup-content-wrapper {
    padding: 0;
    /* Keep the content margin inside the surface, so it reaches its tip (#116). */
    display: flow-root;
  }

  /* Close control: a 24x24 target placed fully inside the popup white surface
     (top/right inset, not straddling its edge) so it never hangs over the top
     edge (#98 r3). Its colour is the HA theme secondary text colour, so it keeps
     contrast on a dark theme too; the fixed #595959 is removed (#98 r3).
     The glyph uses the primary text colour, not the secondary one: the
     secondary colour measured 3.7:1 on the dark popup surface (#98). Contrast
     is verified in a live browser against the dark and light popup surfaces. */
  .leaflet-container .incident-popup-container a.leaflet-popup-close-button {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 24px;
    height: 24px;
    line-height: 24px;
    text-align: center;
    color: var(--primary-text-color, #212121);
    font: 16px/24px Tahoma, Verdana, sans-serif;
    text-decoration: none;
  }

  .leaflet-container .incident-popup-container a.leaflet-popup-close-button:hover,
  .leaflet-container .incident-popup-container a.leaflet-popup-close-button:focus {
    color: var(--primary-text-color, #333);
  }

  /* Dark theme close glyph (#202): #757575 on the #1c1c1c popup surface was
     3.70:1. The glyph follows the popup text colour, because the popup surface is
     var(--card-background-color): a fixed #e0e0e0 was near invisible (1.3:1) when a
     dark card class sat on a light surface (#116 Gate 2). #e0e0e0 stays the
     fallback, 12.91:1 on #1c1c1c (WCAG AA 4.5:1). */
  ha-card.theme-dark .leaflet-container .incident-popup-container a.leaflet-popup-close-button {
    color: var(--primary-text-color, #e0e0e0);
  }

  ha-card.theme-dark .leaflet-container .incident-popup-container a.leaflet-popup-close-button:hover {
    color: var(--primary-text-color, #e0e0e0);
  }

  ha-card.theme-dark .leaflet-container .incident-popup-container a.leaflet-popup-close-button:focus {
    color: var(--primary-text-color, #e0e0e0);
  }

  /* Marker popup close control (#202): entity-markers.ts binds its popup with the
     incident-popup-container class, so the incident rules above also match it.
     This later rule has the same specificity and overrides their 4px inset to 6px,
     so the marker close control stays inset from the top and right edges. */
  .leaflet-container .leaflet-popup a.leaflet-popup-close-button {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 24px;
    height: 24px;
    line-height: 24px;
    text-align: center;
    color: var(--primary-text-color, #212121);
    font: 16px/24px Tahoma, Verdana, sans-serif;
    text-decoration: none;
  }

  /* Marker popup close glyph dark theme (#202). */
  ha-card.theme-dark .leaflet-container .leaflet-popup a.leaflet-popup-close-button {
    color: var(--primary-text-color, #e0e0e0);
  }

  ha-card.theme-dark .leaflet-container .leaflet-popup a.leaflet-popup-close-button:hover {
    color: var(--primary-text-color, #e0e0e0);
  }

  ha-card.theme-dark .leaflet-container .leaflet-popup a.leaflet-popup-close-button:focus {
    color: var(--primary-text-color, #e0e0e0);
  }

  /* Compact narrow incident popup (#116): less spacing, no field hidden, so a
     polygon boundary stays visible below it on a phone. */
  @container (max-width: 480px) {
    .incident-popup {
      font-size: 12px;
      line-height: 1.3;
    }

    .incident-popup-header {
      margin-bottom: 4px;
      padding-bottom: 3px;
    }

    .incident-popup .incident-alert-badge {
      margin-bottom: 2px;
    }

    .incident-popup-details {
      grid-template-columns: minmax(0, 1fr);
      column-gap: 6px;
      margin: 2px 0 0;
    }

    .incident-popup-details dd {
      margin: 0 0 1px;
    }

    .incident-popup-container .leaflet-popup-content {
      margin: 8px;
      max-height: 296px;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
  }

  /* Minimum-width popup (#129): the whole warning label fits, word by word, in
     the first view. Details stay below it in the scroll region. */
  @container (max-width: 260px) {
    .incident-popup-title,
    .incident-popup-header strong {
      font-size: 12px;
    }

    .incident-popup .incident-alert-badge {
      padding: 2px 4px;
      font-size: 10px;
      letter-spacing: 0;
    }
  }

  /* Incident popups scroll only in their one inner region, not in the popup content. */
  .incident-popup-container .leaflet-popup-content:has(> .incident-popup) {
    max-height: none;
    overflow: visible;
  }

  /* Incident animation keyframes */
  @keyframes incident-appear {
    0% {
      opacity: 0;
      filter: drop-shadow(0 0 0 transparent);
    }
    30% {
      opacity: 1;
      filter: drop-shadow(0 0 12px var(--incident-glow-color, rgba(255, 102, 0, 0.8)));
    }
    100% {
      opacity: 1;
      filter: drop-shadow(0 0 0 transparent);
    }
  }

  /* Change status is independent of the severity glyph and pointer hit area. */
  .incident-change-overlay {
    position: absolute;
    inset: 0;
    z-index: 625;
    overflow: hidden;
    pointer-events: none;
  }

  .incident-change-chip {
    position: absolute;
    left: 0;
    top: 0;
    width: max-content;
    white-space: nowrap;
    padding: 2px 7px;
    border: 2px solid #17191b;
    border-radius: 999px;
    box-shadow: 0 0 0 1px #fff;
    color: #17191b;
    background: #fff;
    font: 700 13px/1.2 system-ui, sans-serif;
  }

  @keyframes incident-pulse {
    0%, 100% {
      filter: drop-shadow(0 0 0 transparent);
    }
    25% {
      filter: drop-shadow(0 0 8px var(--incident-glow-color, rgba(255, 102, 0, 0.8)));
    }
    50% {
      filter: drop-shadow(0 0 0 transparent);
    }
    75% {
      filter: drop-shadow(0 0 8px var(--incident-glow-color, rgba(255, 102, 0, 0.8)));
    }
  }

  @keyframes incident-glow-extreme {
    0%, 100% {
      filter: drop-shadow(0 0 4px rgba(204, 0, 0, 0.6));
    }
    50% {
      filter: drop-shadow(0 0 12px rgba(204, 0, 0, 0.9));
    }
  }

  /* Incident animation classes */
  .incident-layer-new {
    animation: incident-appear var(--incident-animation-duration, 2s) ease-out forwards;
  }

  .incident-layer-updated {
    animation: incident-pulse var(--incident-animation-duration, 2s) ease-in-out;
  }

  .incident-layer-extreme {
    animation: incident-glow-extreme 2s ease-in-out infinite;
  }

  /* Respect prefers-reduced-motion */
  @media (prefers-reduced-motion: reduce) {
    .incident-layer-new,
    .incident-layer-updated,
    .incident-layer-extreme {
      animation: none !important;
    }
  }

  /* No transition, hover scale or fade-in either (#348). Hidden markers, the
     skip link and popups still change, at once; the pointer still shows that a
     pin can be selected. */
  @media (prefers-reduced-motion: reduce) {
    .entity-marker > div,
    .entity-marker.zoom-hidden,
    .entity-marker:not(.zoom-hidden),
    .skip-link,
    .leaflet-fade-anim .leaflet-popup {
      transition: none !important;
    }

    .entity-marker:hover > div {
      transform: none;
    }

    /* Leaflet fades tiles in with inline opacity. */
    .leaflet-tile-loaded {
      opacity: 1 !important;
    }
  }

  /* Animation disabled via config */
  .animations-disabled .incident-layer-new,
  .animations-disabled .incident-layer-updated,
  .animations-disabled .incident-layer-extreme {
    animation: none !important;
  }

  /* ============================================
   * RESPONSIVE DESIGN
   * ============================================ */

  /* Sections and panel views (#129): the map is 300px at auto height and takes
     the spare space that HA assigns. Other content stays reachable. */
  :host([layout="grid"]),
  :host([layout="panel"]) {
    height: 100%;
  }

  :host([layout="grid"]) ha-card,
  :host([layout="panel"]) ha-card {
    display: flex;
    flex-direction: column;
    overflow: auto;
  }

  :host([layout="grid"]) ha-card > *,
  :host([layout="panel"]) ha-card > * {
    flex-shrink: 0;
  }

  :host([layout="grid"]) .map-wrapper,
  :host([layout="panel"]) .map-wrapper {
    flex: 1 1 300px;
    min-height: 200px;
  }

  /* An open legend scrolls in the card; the map keeps the height it had (#340).
     A new card width clears the held flex, and the map takes the spare space
     again, like the rule above. */
  :host([layout="grid"]) ha-card:has(> .level-legend[open]) .map-wrapper,
  :host([layout="panel"]) ha-card:has(> .level-legend[open]) .map-wrapper {
    flex: var(--map-held-flex, 1 1 300px);
  }

  /* Five assigned rows also hold the basemap notice, with up to four lines in
     French: its title runs in, the lines are closer, and the map keeps the height
     that its controls need (#351). */
  :host([layout="grid"]) .basemap-status {
    display: block;
    margin-block: 0;
    font-size: 13px;
    line-height: 1.2;
  }

  :host([layout="grid"]) ha-card:has(.basemap-status) .basemap-status {
    padding-block: 1px;
  }

  /* Not taller than its line. */
  :host([layout="grid"]) .basemap-status ha-icon {
    --mdc-icon-size: 15px;
    display: inline-flex;
    height: 15px;
    vertical-align: text-bottom;
  }

  :host([layout="grid"]) ha-card:has(.basemap-status) .source-status {
    padding-block: 2px;
  }

  :host([layout="grid"]) ha-card:has(.basemap-status) .map-wrapper {
    min-height: 176px;
  }

  /* Five assigned rows also hold the strip for hidden incidents (#357). */
  :host([layout="grid"]) ha-card:has(.hidden-incidents) .map-wrapper {
    min-height: 168px;
  }

  /* A card with more content than its height scrolls; the strip stays in view. */
  :host([layout="grid"]) .hidden-incidents,
  :host([layout="panel"]) .hidden-incidents {
    position: sticky;
    z-index: 2;
    bottom: 0;
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }

  /* No room for both: the basemap notice keeps its title. The text stays for screen readers. */
  ha-card[data-compact] .basemap-status-colon {
    display: none;
  }

  ha-card[data-compact] .basemap-status > span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Mobile-specific adjustments */
  @container (max-width: 480px) {
    .card-header {
      padding: 12px 12px 0;
      font-size: 1em;
    }

    .basemap-status,
    .hidden-incidents {
      padding: 4px 12px 4px 8px;
    }

    .incident-badge {
      padding: 3px 8px;
      font-size: 12px;
    }

    .badge-new {
      display: none; /* Hide "new" indicator on very small screens */
    }

    .incident-popup {
      min-width: 0;
      max-width: 250px;
    }

  }

  /* Tablet adjustments */
  @container (min-width: 481px) and (max-width: 768px) {
    .card-header {
      padding: 14px 14px 0;
    }

    .basemap-status,
    .hidden-incidents {
      padding: 4px 14px 4px 10px;
    }
  }

  /* ============================================
   * ACCESSIBILITY - FOCUS INDICATORS
   * ============================================ */

  /* Global focus visible style for keyboard navigation */
  *:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }

  /* Leaflet control focus styles */
  .leaflet-control-zoom a:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4) !important;
    outline-offset: -2px;
  }

  .fit-control-button:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4) !important;
    outline-offset: -2px;
  }

  /* Popup close button focus */
  .leaflet-popup-close-button:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4) !important;
    outline-offset: 2px;
  }

  /* Link focus within popups */
  .incident-popup-link a:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }

  /* ============================================
   * ACCESSIBILITY - TOUCH TARGETS (WCAG 2.1 AA)
   * ============================================ */

  /* Ensure minimum 44x44px touch targets for mobile */
  @media (pointer: coarse) {
    .leaflet-control-zoom a {
      width: 44px !important;
      height: 44px !important;
      line-height: 44px !important;
      font-size: 22px !important;
    }

    .fit-control-button {
      width: auto;
      height: auto;
      min-width: 44px;
      min-height: 44px;
    }

    .leaflet-popup-close-button {
      width: 44px !important;
      height: 44px !important;
      font-size: 24px !important;
      padding: 0 !important;
      right: 0 !important;
      top: 0 !important;
    }

    /* Coarse pointer: reserve 48px so the larger close target never covers the
       title (#98 r3). */
    .incident-popup-header {
      padding-right: 0;
    }
  }

  /* ============================================
   * ACCESSIBILITY - HIGH CONTRAST MODE
   * ============================================ */

  @media (prefers-contrast: more) {
    ha-card {
      border: 2px solid var(--primary-text-color, #000) !important;
    }

    .card-header {
      border-bottom: 2px solid var(--divider-color, #000);
    }

    .incident-badge {
      border: 2px solid var(--badge-text, currentColor);
    }

    .leaflet-control-zoom a {
      border: 2px solid var(--primary-text-color, #000) !important;
    }

    .fit-control-button {
      border: 2px solid var(--primary-text-color, #000) !important;
    }

    /* Increase popup contrast */
    .leaflet-popup-content-wrapper {
      border: 2px solid var(--primary-text-color, #000);
    }

    /* Stronger focus indicators */
    *:focus-visible {
      outline-width: 3px;
    }
  }

  /* ============================================
   * ACCESSIBILITY - SCREEN READER UTILITIES
   * ============================================ */

  /* Visually hidden but accessible to screen readers */
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* Live region for announcements */
  .sr-live-region {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* Skip link for keyboard navigation */
  .skip-link {
    position: absolute;
    top: -40px;
    left: 0;
    background: var(--primary-color, #03a9f4);
    color: white;
    padding: 8px 16px;
    z-index: 10000;
    text-decoration: none;
    font-weight: 500;
    border-radius: 0 0 4px 0;
    transition: top 0.2s ease;
  }

  .skip-link:focus {
    top: 0;
  }

  /* Incident list (#122): full card width, scrolls inside the card. */
  .incident-list {
    list-style: none;
    margin: 0;
    padding: 0;
    width: 100%;
    box-sizing: border-box;
    max-height: 148.7px;
    overflow-y: auto;
    /* Native scrolling only: mandatory snapping can trap a long row (#297).
       scroll-padding lets keyboard focus reveal the whole row and its focus ring. */
    scroll-padding: 4px;
    /* Scroll chaining stays at the browser default: wheel and touch scrolling chain to the dashboard at both ends (#297). */
    /* Bottom padding keeps the last visible row from being cut mid-line. */
    padding: 0 0 8px;
    /* Visible scrollbar so scrolling is obvious (Firefox and WebKit). */
    scrollbar-width: thin;
    scrollbar-color: var(--secondary-text-color, #727272) var(--divider-color, #e0e0e0);
  }

  .incident-list::-webkit-scrollbar {
    width: 8px;
  }

  .incident-list::-webkit-scrollbar-track {
    background: var(--divider-color, #e0e0e0);
  }

  .incident-list::-webkit-scrollbar-thumb {
    background: var(--secondary-text-color, #727272);
    border-radius: 4px;
  }

  .incident-list > li {
    margin: 0;
    padding: 0;
  }

  /* Severity is a small bold label, separate from the headline (#122). */
  .incident-row-severity {
    display: block;
    font-size: 0.85em;
    font-weight: 600;
  }

  /* Cue below the list, shown only when the list scrolls (#122). Not an overlay. */
  .incident-list-more {
    margin-top: 8px;
    padding: 2px 0 4px;
    font-size: 0.8em;
    color: var(--secondary-text-color, #727272);
  }

  /* Timestamp sits on its own smaller, muted line inside the row. */
  .incident-row-time {
    display: block;
    margin-top: 2px;
    font-size: 0.8em;
    color: var(--secondary-text-color, #727272);
  }

  /*
   * Row focus uses the HA primary text colour against the theme's card surface.
   * This assumes HA light and dark theme text tokens keep at least 3:1 contrast
   * against their adjacent card/row colours. The inset outline stays inside
   * the scrollport, including at the first and last visible rows.
   */
  .incident-row:focus-visible {
    outline: 2px solid var(--primary-text-color, #212121);
    outline-offset: -3px;
  }

  @media (forced-colors: active) {
    .incident-row:focus-visible {
      color: CanvasText;
      background-color: Canvas;
      outline: 2px solid CanvasText;
      outline-offset: -3px;
    }
  }

  /* Forced colours remove shadows and fills, so an incident pin needs a real border (#336). */
  @media (forced-colors: active) {
    .incident-pin {
      box-sizing: border-box;
      border: 2px solid CanvasText;
    }

    .incident-badge {
      border: 2px solid CanvasText;
    }

    .level-mark {
      box-sizing: border-box;
      border: 1px solid CanvasText;
      background: Canvas;
      color: CanvasText;
    }
  }

  /* Each row is a full-width button; text wraps inside the card. */
  .incident-row {
    display: block;
    width: 100%;
    box-sizing: border-box;
    margin: 0 0 4px 0;
    padding: 4px 8px;
    font: inherit;
    color: var(--primary-text-color, #212121);
    background: transparent;
    border: 1px solid var(--divider-color, #e0e0e0);
    border-radius: 4px;
    text-align: left;
    white-space: normal;
    word-break: break-word;
    cursor: pointer;
  }
  /* #134: after the host layout rules, which other rules depend on finding first. */
  :host([layout="grid"]) .group-panel,
  :host([layout="panel"]) .group-panel {
    flex: 0 1 auto;
    min-height: 6rem;
    max-height: 50%;
  }

`;
