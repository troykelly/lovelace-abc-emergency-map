import { defineConfig } from "vitest/config";

// Hermetic real-browser contract suite (#246). Runs in Node, drives headless
// Chrome via puppeteer-core against the built dist/ bundle. Kept separate from
// vitest.config.ts so the unit suite stays in happy-dom.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/browser/**/*.browser.test.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
