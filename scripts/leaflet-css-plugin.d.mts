/** Types for leaflet-css-plugin.mjs, a plugin used by both Rollup and Vite. */
export function leafletCssAsString(): {
  name: string;
  resolveId(source: string): string | null;
  load(this: { addWatchFile(id: string): void }, id: string): string | null;
};
