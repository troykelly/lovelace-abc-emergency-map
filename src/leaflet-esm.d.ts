/** Leaflet's ESM build has the same API as the package entry, without the global. */
declare module "leaflet/dist/leaflet-src.esm.js" {
  export * from "leaflet";
}
