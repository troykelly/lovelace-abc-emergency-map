# Cast compatibility assessment: Leaflet loader (issue #126)

Status: **Cast is unverified.** No Google Cast device was available to the
author. Nothing in this document proves that the card renders on a Cast
receiver. This document describes what the code does, what the desktop
Home Assistant check showed, and what remains open.

Scope: the Leaflet startup path on `origin/main` at v1.2.30 (PRs #248 and #252),
read from `src/leaflet-loader.ts`, `src/cast-compat.ts` and
`src/abc-emergency-map-card.ts`.

## 1. What the loader does on a Cast receiver

Startup runs in this order inside `loadLeaflet()`:

1. **CSS.** `loadCSSWithFallback()` tries these sources in turn:
   1. HA local CSS at `/static/images/leaflet/leaflet.css`, loaded as a `<link>`.
   2. The bundled Leaflet 1.9.4 CSS, inlined as a `<style>` in the document
      head (`virtual:leaflet-css`, built by `scripts/leaflet-css-plugin.mjs`).
   3. `https://unpkg.com/leaflet@1.9.4/dist/leaflet.css`.
   4. `https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css`.
2. **JS.** `loadScriptWithFallback()` tries these sources in turn:
   1. Existing `window.L` with a `version` string.
   2. HA's own Leaflet, by creating a hidden `ha-map` element and waiting up to
      5 s for `window.L`.
   3. The bundled Leaflet 1.9.4 package, assigned to `window.L`. No network.
   4. `https://unpkg.com/leaflet@1.9.4/dist/leaflet.js`.
   5. `https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js`.
3. **Shadow root.** `injectLeafletCSS()` fetches the CSS once per document
   (shared in-flight promise) and inserts one `<style data-leaflet-css>` into
   each card's shadow root.
4. **Marker images.** `configureLeafletImagePath()` sets the marker image path
   to `/static/images/leaflet/images/`.

On a Cast receiver, `isCastEnvironment()` (`src/cast-compat.ts`) returns true
when any of five checks passes: `cast.framework` exists, `__onGCastApiAvailable`
exists, the user agent contains `CrKey` or `Chromecast`, the custom element
`hc-main` is registered, or the URL is `cast.home-assistant.io` or contains
`/cast`. In a Cast environment the loader:

- logs a Cast-specific message,
- skips the `integrity` attribute on the external CSS `<link>` and JS `<script>`
  tags, and
- adds a `[Cast Environment]` prefix to the final error when all sources fail.

The local CSS link and the bundled paths do not depend on SRI, so they are
unaffected by the Cast switch.

## 2. Home Assistant frontend hooks the loader relies on

| Hook | Used for | Failure mode |
| --- | --- | --- |
| `GET /static/images/leaflet/leaflet.css` | Primary CSS source | Falls through to the bundled CSS. |
| `customElements.get("ha-map")` | Trigger for HA's bundled `window.L` | Returns false: the loader skips HA's Leaflet. |
| `window.L` set by HA's `ha-map` chunk | Reuse of HA's Leaflet, no duplicate copy | Times out after 5 s; the bundled copy loads. |
| `customElements.get("hui-view")` (`waitForHAReady`) | Not called from the loader's Leaflet path | Not on the critical path. |
| `/static/images/leaflet/images/` | Marker icon images | Markers fall back to the default image path; the image requests fail. |

Two cautions for a Cast receiver:

- HA's `ha-map` chunk loads only if HA's own frontend has the map component
  available. On a receiver that runs a reduced frontend, step 2.2 may time out.
  The loader then uses the bundled copy. That costs up to 5 s of startup time.
- `window.L` can already be set by another card. The loader accepts it only if
  `L.version` is a string. An older or differently shaped `L` from another
  card is not checked further.

## 3. Release size

From the `origin/main` build (`dist/abc-emergency-map-card.js`):

- Uncompressed: 296,444 bytes.
- Gzip level default: 83,166 bytes.

The bundled Leaflet package is 147,552 bytes (`leaflet.js`) and 14,806 bytes
(`leaflet.css`) in `node_modules/leaflet/dist/`. Both are inside the card
bundle, so the card works with no CDN.

## 4. What was verified, and where

| Check | Environment | Result |
| --- | --- | --- |
| Unit tests for the loader, including bundled CSS and script-leak tests | Vitest | `pnpm run test` exit 0 |
| Build with bundled CSS marker | `pnpm run build` | exit 0 |
| `GET /api/` without token | Home Assistant test instance, localhost:8123 | 401 |
| `GET /api/` with token | Same instance | 200 |
| `GET /local/abc-emergency-map-card.js` | Same instance | 200 |
| Dashboard `/abc-emergency-test/emergency-map`, origin/main build served via request interception (`check2.cjs origin-main`, 3 runs) | Headless Chrome 158 | Each run: 1 card, 25 `.leaflet-marker-icon`, 5 `path.leaflet-interactive`, 1 `style[data-leaflet-css]` |
| Same dashboard, first run with the main checkout's `dist/` served as-is (`check.cjs`) | Headless Chrome 158 | 1 card, 25 markers, 6 interactive paths, 1 CSS style tag |
| Same dashboard, main checkout's `dist/` via interception (`check2.cjs served`) | Headless Chrome 158 | 1 card, 25 markers, 5 interactive paths, 1 CSS style tag |
| External requests on the dashboard | Headless Chrome 158 | Tile requests to `*.tile.openstreetmap.org` (online tiles). One `script` request to `https://unpkg.com/leaflet@1.9.4/dist/leaflet.js` in 7 of 8 runs, unattributed (see section 5). |

The served build at `/local/abc-emergency-map-card.js` came from the main
checkout's `dist/`. That file predates the bundled-CSS change and still
contains CDN references. It is not the origin/main build. The origin/main
counts above used the worktree's `dist/` through request interception.

## 5. What is not verified

- **Cast on a device.** No Cast receiver was available. Nothing in this
  document shows that the card starts, renders markers, or passes the Cast
  error path on a real receiver.
- **Cast user agent and HA Cast frontend.** The detection checks (section 1)
  are heuristics. They were not confirmed against a live Cast session.
- **HA's Cast frontend and `ha-map`.** Whether a Cast frontend registers
  `ha-map` and sets `window.L` is not confirmed.
- **Live HA offline cold start.** The desktop run above used online
  OpenStreetMap tiles, so it did not test an offline start in HA. The isolated
  browser fixture now covers the card-only cold start (section 7), not an
  offline live HA dashboard.
- **Unattributed unpkg request.** A `script` request to
  `https://unpkg.com/leaflet@1.9.4/dist/leaflet.js` appeared in 7 of 8 headless
  runs, about 9 s after navigation, from the dashboard frame. In a run with
  console logging (`check3.cjs`, no request was seen) the card logged `window.L`
  already present and no CDN fallback. The request is therefore not explained
  by the card's fallback path in that run. It was not traced to its source (for
  example another card, the HA frontend, or the browser). It must be attributed
  before the zero-external-request claim is stated for the dashboard.
- **Live Home Assistant check on v1.2.30.** The live counts above come from the
  origin/main build, not from the published v1.2.30 release asset. The release
  asset was not fetched.

## 6. Next steps (not part of this slice)

1. Run the card on a Cast receiver (or the Cast emulator in HA's frontend) and
   record the console log, the `[Cast Environment]` lines, and the marker count.
2. Attribute the unpkg `script` request: list the initiator with the browser
   debugger, and check whether HA or another card loads Leaflet from unpkg.
3. Run an offline cold start with a local tile fixture and no network, and
   record the request list.
4. Update this document with each result, dated and with the exact command.

## 7. Isolated browser cold-start evidence (2026-12-08)

PR base: `origin/main` at `cbbf388` (v1.2.37). Provenance of the fixture
evidence: the 2026-12-08 browser run recorded below was taken on an earlier
`origin/main` at `e48d8c4` (v1.2.31). That run is not a claim about the
current base, and the current base has not been re-verified by this section.
This is a test-only slice of acceptance checks 1 and 2 in #126; it changes no
runtime code or UI.

Scope of this evidence: the isolated, hermetic local tile fixture (the card
bundle plus local PNG tiles, with external requests aborted) is partially
verified. It proves only the card's local startup path in headless Chrome.
Live Home Assistant and Cast-device behaviour remain unverified: no live HA
offline cold start was run against this fixture, and no Cast receiver or Cast
frontend session was established (see section 5).

The existing `test/browser/local-tiles.browser.test.ts` fixture serves the built
single-file bundle and local PNG tiles. It returns 404 for HA's Leaflet assets
and aborts every request to another origin. Each fresh page now explicitly
checks that `window.L` and `ha-map` are absent before the bundle loads, disables
the browser cache, and checks applied Leaflet CSS in each card's shadow root.
A stylesheet tag alone is not evidence that the rules apply.

Commands (from the repository root):

```sh
pnpm install --frozen-lockfile
pnpm run build
CHROME_PATH=/home/vscode/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome \
LD_LIBRARY_PATH=/home/vscode/.cache/dsh-extras/chromelibs/root/usr/lib/x86_64-linux-gnu \
pnpm exec vitest run --config vitest.browser.config.ts test/browser/local-tiles.browser.test.ts
```

Result: 2 tests passed on headless Chrome 158. Each card rendered 2 incident
markers and decoded local tile images. The two-card test confirmed one
`style[data-leaflet-css]` per shadow root. Both tests confirmed the computed
container overflow was `hidden`, and pane/tile positions were `absolute`.
Neither page attempted an external request.

Negative control: before the passing run, the built bundle's `.leaflet-pane`
CSS selectors were replaced with `.missing-leaflet-pane` in the local build
output only (a temporary mutation, absent from the final diff). Both tests failed
because pane position was `static`, despite the
stylesheet tag and markers being present. The original build was restored,
and both tests passed. No source or shipped asset contains that mutation.

Environment assessment: the live HA API returned 401 without authentication
and 200 with the existing test token. It exposed 48 ABC Emergency (New South
Wales) incidents and no `media_player` entities. No Cast session or receiver
was established. This check does not prove that no physical Cast device exists.
The unexplained dashboard unpkg request remains unattributed. This isolated
fixture proves only the card's local startup path; it does not clear either
Cast-device acceptance or the whole-dashboard zero-external-request claim.
