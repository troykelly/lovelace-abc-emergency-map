import { css } from "lit";

export const areaLevelStyles = css`
  .area-level-overlay {
    position: absolute;
    inset: 0;
    z-index: 625;
    pointer-events: none;
  }
  .area-level-leaders {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .area-level-leaders line {
    stroke: #fff;
    stroke-width: 5px;
  }
  .area-level-leaders line:nth-child(even) {
    stroke: #111;
    stroke-width: 2px;
  }
  .area-level-badge,
  .area-level-row {
    cursor: pointer;
    font: inherit;
  }
  .area-level-badge {
    position: absolute;
    width: 44px;
    height: 44px;
    border: 0;
    padding: 0;
    background: none;
    color: #111;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    pointer-events: auto;
  }
  .area-level-badge svg {
    background: #fff;
    border: 2px solid #111;
    border-radius: 5px;
    padding: 3px;
    box-sizing: content-box;
  }
  .area-level-badge[aria-pressed="true"] svg,
  .area-level-badge:focus-visible svg {
    outline: 3px solid #0076be;
    outline-offset: 1px;
  }
  .area-level-recovery:empty {
    display: none;
  }
  .area-level-recovery:not(:empty) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 8px;
    max-height: 148px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .area-level-recovery strong {
    flex-basis: 100%;
  }
  .area-level-row {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    max-width: 100%;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .area-level-row[aria-pressed="true"] {
    outline: 2px solid currentColor;
    outline-offset: -3px;
  }
  .area-level-row:focus-visible { outline: 3px solid currentColor; outline-offset: -5px; }
  .area-level-row svg {
    flex-shrink: 0;
  }
  .area-level-selected {
    stroke-width: 4px;
    stroke-opacity: 1;
    filter: drop-shadow(0 0 1px white) drop-shadow(0 0 2px black);
  }
  .area-level-muted {
    opacity: 0.28;
  }
  @media (forced-colors: active) {
    .area-level-badge,
    .area-level-badge svg {
      color: CanvasText;
    }
    .area-level-badge svg {
      background: Canvas;
      border-color: CanvasText;
    }
    .area-level-badge[aria-pressed="true"] svg,
    .area-level-badge:focus-visible svg {
      outline-color: Highlight;
    }
    .area-level-leaders line {
      stroke: Canvas;
    }
    .area-level-leaders line:nth-child(even) {
      stroke: CanvasText;
    }
    .area-level-row:focus-visible { outline-color: Highlight; }
    .area-level-selected {
      stroke: Highlight;
    }
  }
`;
