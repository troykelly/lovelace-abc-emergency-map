import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Inlines leaflet/dist/leaflet.css as a string constant for the card bundle and
 * the unit suite. The card ships its own Leaflet stylesheet so it can start with
 * no public CDN and no Home Assistant asset.
 */
export function leafletCssAsString() {
  const cssPath = fileURLToPath(new URL("../node_modules/leaflet/dist/leaflet.css", import.meta.url));
  const virtualId = "\0virtual:leaflet-css";
  return {
    name: "leaflet-css-as-string",
    resolveId(source) {
      return source === "virtual:leaflet-css" ? virtualId : null;
    },
    load(id) {
      if (id !== virtualId) return null;
      this.addWatchFile(cssPath);
      return `export default ${JSON.stringify(readFileSync(cssPath, "utf8"))};`;
    },
  };
}
