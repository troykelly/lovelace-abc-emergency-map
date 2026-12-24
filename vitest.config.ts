import { defineConfig } from "vitest/config";
import { leafletCssAsString } from "./scripts/leaflet-css-plugin.mjs";

export default defineConfig({
  plugins: [leafletCssAsString()],
  test: {
    environment: "happy-dom",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/*.typecheck.ts", "src/editor.ts"],
    },
    globals: true,
  },
});
