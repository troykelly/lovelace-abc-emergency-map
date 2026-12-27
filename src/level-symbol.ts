/**
 * One symbol per warning level (#340), so the level never depends on colour.
 *
 * "!" marks the three warning levels, and its plate grows with the level: none,
 * diamond, triangle. Information is an "i" in an open ring, so it cannot pass for
 * the solid diamond. An unknown level is a bare "?".
 * The shapes are drawn for this card; they are not the artwork of the Australian
 * Warning System. They are inline, so a level never waits for an icon to load.
 */

/** On the 40-unit grid of a whole pin. */
const PIN = {
  extreme: "M20 3 35 28.5H5ZM17.6 12.5v8.8h4.8v-8.8ZM17.6 23.5v3.7h4.8v-3.7Z",
  severe: "M20 8 32 20 20 32 8 20ZM18.6 14v7h2.8v-7ZM18.6 23v2.8h2.8v-2.8Z",
  moderate: "M17.5 12.5h5l-.9 10h-3.2ZM20 24.7a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z",
  minor: "M20 7.5a12.5 12.5 0 1 0 0 25 12.5 12.5 0 0 0 0-25ZM20 9a11 11 0 1 1 0 22 11 11 0 0 1 0-22ZM18 12v3.5h4V12ZM16 17.5v3h2v5h-2.5v3h9v-3H22v-8Z",
  unknown: "M11.8 15.8a8.2 7.3 0 1 1 12.4 6.3C22.4 23.3 22 23.7 22 25h-4c0-3 1-4.3 3.8-5.9A4.2 3.7 0 1 0 15.8 15.8ZM18 27.5v4h4v-4Z",
} as const;

/** On a 14-unit grid, for about 14px: solid plates, because an inner "!" would blur. */
const SMALL = {
  extreme: "M7 .5 13.8 12.3H.2Z",
  severe: "M7 1 13 7 7 13 1 7Z",
  moderate: "M5.75 1.5h2.5L7.9 8.2H6.1ZM7 9.7a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7Z",
  minor: "M7 .5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM7 1.6a5.4 5.4 0 1 1 0 10.8 5.4 5.4 0 0 1 0-10.8ZM6 3v2h2V3ZM6 6v5h2V6Z",
  unknown: "M2.8 4.8a4.2 4 0 1 1 6.5 3.3C8.1 8.9 8 9.2 8 10H6c0-2 .6-2.7 2.1-3.6A2.2 2 0 1 0 4.8 4.8ZM6 11v2.2h2V11Z",
} as const;

export type SymbolLevel = keyof typeof PIN;
export type SymbolDrawing = "pin" | "small";

/** A level without its own symbol is unknown, never Information (#179). */
export function symbolLevel(level: string): SymbolLevel {
  return Object.prototype.hasOwnProperty.call(PIN, level) ? (level as SymbolLevel) : "unknown";
}

export function symbolPath(level: string, drawing: SymbolDrawing): string {
  return (drawing === "pin" ? PIN : SMALL)[symbolLevel(level)];
}

/** The symbol of a level in the current text colour. Decorative: the level is always in text or in a name. */
export function createLevelSymbol(level: string, size: number, drawing: SymbolDrawing = "small"): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const grid = drawing === "pin" ? 40 : 14;
  svg.setAttribute("viewBox", `0 0 ${grid} ${grid}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.dataset.level = symbolLevel(level);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("fill-rule", "evenodd");
  path.setAttribute("d", symbolPath(level, drawing));
  svg.appendChild(path);
  return svg;
}
