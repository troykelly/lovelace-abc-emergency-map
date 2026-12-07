/**
 * Ambient declaration for the build-time virtual module that inlines
 * leaflet/dist/leaflet.css as a string (see scripts/leaflet-css-plugin.mjs).
 */
declare module "virtual:leaflet-css" {
  const css: string;
  export default css;
}
