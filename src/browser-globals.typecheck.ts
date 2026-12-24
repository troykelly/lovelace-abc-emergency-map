/**
 * Fails `pnpm run typecheck` if Node.js types reach the browser source (#350).
 * Only tsconfig.browser.json checks this file, and nothing imports it, so it is not bundled.
 * An unused `@ts-expect-error` means that the name below now compiles.
 */

// @ts-expect-error Node.js global
export type NoProcess = typeof process;

// @ts-expect-error Node.js global
export type NoBuffer = typeof Buffer;

// @ts-expect-error newer than the ES2022 lib; @types/node adds it
export type NoFloat16Array = typeof Float16Array;
