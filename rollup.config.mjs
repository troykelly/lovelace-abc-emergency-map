import typescript from "@rollup/plugin-typescript";
import nodeResolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import terser from "@rollup/plugin-terser";
import { fileURLToPath } from "node:url";
import { cleanZipChunks } from "./scripts/clean-zip-chunks.mjs";
import { leafletCssAsString } from "./scripts/leaflet-css-plugin.mjs";


const production = !process.env.ROLLUP_WATCH;

const banner = `/* ABC Emergency Map Card - v${process.env.npm_package_version || "0.1.0"} */`;

function makeConfig(output, outputPlugins = []) {
return {
  input: "src/abc-emergency-map-card.ts",
  output: {
    ...output,
    format: "es",
    // Always generate source maps for debugging
    // In production, generate external source map file
    sourcemap: true,
    // Banner with version info for debugging
    banner,
    plugins: outputPlugins,
  },
  plugins: [
    leafletCssAsString(),
    // Resolve node_modules dependencies
    nodeResolve({
      browser: true,
      preferBuiltins: false,
    }),
    // Convert CommonJS modules to ES6
    commonjs(),
    // Compile TypeScript
    typescript({
      tsconfig: "./tsconfig.browser.json",
      outDir: output.dir ?? "dist",
      declaration: false,
      declarationMap: false,
      sourceMap: true,
      inlineSources: true,
    }),
    // Minify in production
    production &&
      terser({
        format: {
          comments: /^!/,
        },
        compress: {
          drop_console: false, // Keep console for debugging in HA
          pure_getters: true,
        },
        mangle: {
          properties: false, // Don't mangle property names
        },
      }),
  ].filter(Boolean),
  // Preserve module structure for tree-shaking
  treeshake: {
    moduleSideEffects: true,
    propertyReadSideEffects: false,
  },
};
}

// Legacy single file: the editor is inlined, so the file works alone (#137).
// Lazy ZIP build: the editor is a separate chunk in dist/zip/ (#137).
export default [
  makeConfig({ file: "dist/abc-emergency-map-card.js", inlineDynamicImports: true }),
  makeConfig(
    { dir: "dist/zip", entryFileNames: "abc-emergency-map-card.js", chunkFileNames: "[name]-[hash].js" },
    production ? [cleanZipChunks(fileURLToPath(new URL(".", import.meta.url)))] : [],
  ),
];
