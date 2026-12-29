# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.3] - 2026-12-29

### Changed

- Update the GitHub release action to 3.1.1 (#380), ESLint to 10.17.0 (#382) and @eslint/js to 9.39.5 (#383).
- Update Rollup to 5.2.1 and typescript-eslint to 8.77.0 (#381). Refresh the tracked source map to match reproducible builds with Rollup 5.2.1 (#384). Card behaviour is unchanged.

## [1.6.2] - 2026-12-28

### Fixed

- When the card width changes, automatic fit tries to keep the current zoom and moves controls outside the map if needed. A width change no longer refits the map after a manual pan or zoom (#353).
- Keep keyboard focus visible and place marker tooltips clear of nearby warning symbols where space permits. Improve contrast for orange pin symbols and the incident count border (#353).
- Link editor switches and sliders to their help text in supported browsers and show **Always** for a minimum marker zoom of zero (#353).

## [1.6.1] - 2026-12-28

### Fixed

- Prevent a pending map zoom from causing an error after the visual editor closes (#360).
- Match the Home Assistant dropdown arrow, keep the full French automatic theme option visible on narrow screens, and keep the affected editor fields readable when theme colours are invalid (#360).

## [1.6.0] - 2026-12-28

### Added

- See how many incidents are hidden by the minimum marker zoom, and use **Show** to reveal them temporarily without changing your settings (#357).
- Warning areas display the same level symbols as pins. When an area symbol cannot fit on the map, it is available in the warning area list (#362).
- When animations are disabled or reduced motion is requested, pins and warning areas can show static **New** and **Updated** labels (#363).

## [1.5.0] - 2026-12-27

### Added

- Incident pins, grouped warnings, popups and list rows now use distinct symbols for each warning level, including a question mark for unknown levels. Expand **Warning levels** below the map to see the pins and their meanings, or set `show_legend: false` to hide the key (#340, #347, #366).

### Fixed

- Respect reduced-motion preferences for keyboard map movement and pin hover, and make custom colour field focus easier to see (#348, #365).
- Translate remaining card messages in French (#352, #367).
- Treat malformed Unicode in CARTO and Mapbox keys as a missing key. The card keeps incidents visible and does not request tiles with the malformed key (#360, #368).

## [1.4.0]

**Before you update:** if you use `tile_provider: cartodb`, get a [free CARTO key](https://carto.com/basemaps/apikey/) or choose another provider; without a key there is no CARTO basemap.

### Changed

- **CARTO needs a key.** Put it in the new option `carto_api_key`, or in **CARTO API Key** in the visual editor. A key in `api_key` is not sent to CARTO. Without a key the card requests nothing from CARTO, so the usual CARTO "API KEY REQUIRED" tile response is not requested and the card says that a key is needed. A wrong key may still show stamped CARTO tiles if CARTO returns them as successful image responses; the card cannot reliably detect that. With each tile request, CARTO now receives the address of your Home Assistant (scheme, host and port, not the dashboard path), because keys with website restrictions need it (#351).
- **Incidents move out from under the zoom and fit buttons.** Automatic fit and **Fit all** shift the map a little when a marker would be under them, and zoom out one level only when there is no room. Fit uses measured polygon bounds and minimum-zoom safeguards, but cannot guarantee that every incident remains visible in every layout. Incidents spread very widely across a narrow map can still overlap **Fit all** (#336).
- **Overlapping markers stack by warning level:** Emergency Warning on top, then Watch and Act, Advice, Information and unknown. Warnings of Advice level or higher also cover people and devices. The open marker is above all levels, and the marker with keyboard focus above that. Tab order is unchanged (#336).
- **The incident count stands out:** a dark pill in light themes and a light pill in dark themes, with a thin outline over map tiles. Its text keeps a contrast of at least 4.5:1, also with an invalid theme text colour or transparent card backgrounds (#336).
- **The visual editor is fully in French** for French users (#336).
- Incident markers have a thin contrasting edge, and a white or dark symbol, whichever reads better on the fill (dark on the default orange and yellow). Incident markers with a picture are now the same size as those without. The warning colours are unchanged (#336).
- In the editor, "Show Warning Levels" is now "Show Warning Areas" and "Show Badge" is now "Show Incident Count". The YAML keys `show_warning_levels` and `show_badge` are unchanged (#336).
- The "Basemap unavailable" notice is above the map instead of over it. It has an alert icon, is in French for French users, and names CARTO or Mapbox when their key is missing or their tiles fail. In Sections and panel views the map gets smaller to make room (#351).
- The Mapbox key field, like the new CARTO one, saves when you leave it or press Enter, not on each letter. It shows the key as plain text, because anyone who can open the dashboard can see it, and is no longer a password field that invites a password manager to fill it in (#351).

### Fixed

- In the visual editor, the tile provider list, key fields and size threshold look like the Home Assistant fields beside them, with a visible line in light, dark and custom themes. Sliders no longer show their label twice, and the size threshold, colour fields and colour preview have names for screen readers (#336, #351).
- Fitting the map no longer animates when the browser asks for reduced motion (#336).
- With reduced motion, nothing else in the card moves or fades either: keyboard, button, wheel, double-click and pinch zoom, keyboard panning and pans to a focused marker happen at once, a dragged map stops where you let go, pins do not grow on hover, and popups, tiles, hidden markers and the skip link appear without a fade or slide. A change of the setting applies without a reload. Normal motion is unchanged (#348).
- Incident markers keep a visible border in forced-colours mode, such as Windows contrast themes (#336).
- The custom colour fields in the visual editor now look like the other fields: a filled field with a line that stays visible, and a focus ring of at least 3:1. The colour pickers and the help link have the same ring. A theme text colour that is invalid or mostly transparent no longer hides these lines and rings. The hex fields have no spelling marks or autofill (#348).

### Development

- CI and releases use Node.js 26, and building from source needs Node.js 24 or later; the released files need no Node.js (#346).
- Rollup 5.1.0 (#342): the update alone left the built JavaScript byte-for-byte unchanged and made source maps about 4% larger.
- Stricter type checks and lint for browser source, browser tests and Vitest configs (#350, #354).

## [1.3.3] - 2026-12-24

### Fixed

- The map no longer changes to "Map container is already initialized." or stays empty when you leave a dashboard view and return, or when Home Assistant rearranges the cards while the map loads (#337).

### Security

- Pin GitHub Actions to commit SHAs, give CI read-only repository access, and limit release write access to the release job. The HACS validation action still pulls its own `main` container image, which this pin does not fix. No change to card behaviour (#335).

### Changed

- Updated development dependencies (including TypeScript 6) and `home-assistant-js-websocket`, which the card uses for types only.

## [1.3.2] - 2026-12-18

### Changed

- Publish SHA-256 checksums for manual downloads. Normalize Marketplace ZIP metadata, reject linked inputs, and preserve the previous archive if packaging fails (#329).

## [1.3.1] - 2026-12-18

### Security

- Refresh Vitest, TypeScript ESLint and the Rollup minifier to remove vulnerable development dependencies from the lockfile (#327). No dashboard configuration changes are needed.

## [1.3.0] - 2026-12-17

### Added

- An explicit experimental `homeassistant` basemap provider (#132). Uses Home Assistant's internal cached raster tile API over same-origin requests. Shows incidents without a basemap when the API is unavailable. Existing providers and the default `none` are unchanged.

## [1.2.54] - 2026-12-15

### Changed

- Updated the production dependency `home-assistant-js-websocket` and the dev-dependencies group (#321, #320).
- Pinned `@vitest/coverage-v8` to 4.1.11 to match Vitest. The 5.x release failed `test:coverage` and needs Node 22, while CI uses Node 20 (#322, #323).

## [1.2.53] - 2026-12-14

### Changed

- The README screenshots now show the released v1.2.52 card with synthetic data: native and sensor-list source selection, grouped markers, a narrow screen, and the empty and unavailable states. No change to card behaviour (#154).

## [1.2.52] - 2026-12-14

### Added

- Optional `group_markers` setting (default off). Warnings at identical coordinates share a text control with their count and highest known level, people stay separate, overlapping point targets and warning areas open a chooser, and details open under the map without moving it (#134).

## [1.2.51] - 2026-12-14

### Fixed

- Loading the card no longer replaces a value that another part of the page already put in `window.L`, or changes its Leaflet icon defaults. The card draws with its own bundled Leaflet (#314).

## [1.2.50] - 2026-12-14

### Changed

- The offline cold-start browser test now checks the applied Leaflet stylesheet layout and the visible markers. The Cast assessment and the loader and troubleshooting guidance are updated to match. No change to card behaviour. Cast is not verified on a receiver (Refs #126).

### Fixed

- The source status line now separates a source problem from the coverage notice with a full stop, in English and French (#313).

## [1.2.49] - 2026-12-12

### Changed

- The card layout now follows the card width, not the browser window. The default map is 300 px (before: 250, 350 or 400 px by window height). In Sections and panel views the map fills the space that Home Assistant assigns, at least 200 px (#129).
- The card gives Sections view grid options (full width, automatic height) and a masonry size estimate that matches its title and incident list. A long incident popup scrolls inside the map and stays clear of the Fit all control (#129).
- The card now places an open popup with one pan, and Leaflet's automatic popup panning is off. A popup no longer follows the map back after you drag it away (#129).

### Fixed

- A warning popup opened near the top of a wide map no longer ends up below the map (#129).
- Keyboard focus on a map marker no longer moves the map while a popup is open, so the popup and its Close button stay in view (#129).
- A marker always stays at its geographic place. If the popup, a control, the badge or the map edge hides the marker that has keyboard focus, a separate "Keyboard selection: name" button shows it, without a map move. The button opens the same popup as Enter on the marker (#129).
- A popup at the minimum width shows the whole warning level without broken words (#129).

## [1.2.48] - 2026-12-12

### Changed

- Document the Home Assistant versions that the v1.2.47 release files were tested on (2026.2.3 and 2026.12.0), what the test covered and its limits, and the related CI evidence. These are tested points, not a supported range. No change to card behaviour (#125).

## [1.2.47] - 2026-12-12

### Fixed

- Close the popup that an incident-list row opened when you press Escape on that row. Focus, list scroll and camera stay where they are, and Escape on any other row, or for a popup opened from the map, is left alone (#309).
- Do not tie a popup that is already open to a list row whose own popup did not open (#309).

## [1.2.46] - 2026-12-12

### Fixed

- Open person, device and warning popups from the keyboard through named openers, and return focus to the opener that is current after Close, Cancel or Escape, also when one popup replaces another. Warning popups still offer no map handoff (#307, #298, #308).
- Keep a place popup inside the map and above the attribution on its first open at 320×320, without a taller card or hidden attribution (#298, #308).

## [1.2.45] - 2026-12-12

### Fixed

- Use Home Assistant user locale for source-status, popup and editor labels, tracker Home/Away state values, singular counts and French spacing. Agency headlines, warning text and source names stay unchanged, and older Home Assistant without the display-name helper falls back to `friendly_name` (#135).

## [1.2.44] - 2026-12-12

### Fixed

- Report the CI bundle gzip size in bytes and KiB, and state the advisory budget in the troubleshooting guide. This corrects size reporting only; it does not close the wider acceptance of #125 (#125, #304).

## [1.2.43] - 2026-12-12

### Added

- Add a view-only "View in another map" action to person, device tracker and zone popups. It sends only coordinates, after you open it, and never for warning areas (#139, #284).

### Fixed

- Keep a long device title and the Close control inside the map at 320×320 when the map handoff popup is collapsed, on open and after Cancel or the first Escape (#139, #284).

## [1.2.42] - 2026-12-12

### Fixed

- Keep keyboard focus outlines inside incident list rows, with a system-colour pair in forced colors (#296, #303).

## [1.2.41] - 2026-12-12

### Fixed

- Let the incident list scroll inside the card, then hand wheel and touch scrolling to the dashboard at the top or bottom, and show the "More incidents below" cue as a separate line under the list. Long rows stay keyboard reachable (#297).
- Incident list rows now show the authority `updated` time (explicit zone, validated, localized with a correct zone label) and `Unknown` when it is missing or invalid. They no longer fall back to the Home Assistant state time (#122, #301; merge `f4bac4b`).

## [1.2.40] - 2026-12-12

### Fixed

- Close an open incident popup with Escape and return focus to its row or marker. Escape is left alone after the popup closes or when an inner control handled it; a focused opener marker is brought back into view if popup auto-pan moved it offscreen (#299).
- Show a neutral non-live label for a deliberate no-basemap setting (#133, #293; merge `5ae420f0855fb0b883a7fcb694b69eab31412504`). Released here as production for the previously merged #293.

## [1.2.39] - 2026-12-12

### Fixed

- Stop OpenStreetMap returning "Access blocked" tiles. Home Assistant's `Referrer-Policy: no-referrer` stripped the Referer that OSM's tile policy requires; OSM tiles now send only the Home Assistant origin via `referrerpolicy="strict-origin"`. Other providers are unchanged (#294).

## [1.2.38] - 2026-12-11

### Added

- Add opt-in exclusions of exact `event_type` values from local camera fit, so a distant heat advisory need not zoom out the map. Excluded incidents remain on the map and in the incident list while their source is available. Unavailable incidents are omitted from the map, list and current count until recovery; source status warns that coverage may be incomplete. Configure `Heat` explicitly for the current upstream label; use Fit local or Fit all to choose the camera extent (#94, #285; merge `038cf71656422d08d56b202d6582542975d5b1b6`).

### Fixed

- Keep narrow incident popups and badges clear of map controls (#94, #285).
- Use a native tile-provider selector to restore selection across Home Assistant frontend versions (#131, #291). Live Home Assistant save/reopen compatibility remains unverified.

## [1.2.37] - 2026-12-09

### Fixed

- Use the canonical OSM tile host for explicitly selected OSM tiles (#287, #288). This does not prove resolution of the reporter's deployment-specific block.

## [1.2.36] - 2026-12-09

### Fixed

- Avoid blank maps when public tiles are blocked or unavailable by defaulting to a themed background without remote tiles; incident overlays remain visible (#279).

## [1.2.35] - 2026-12-09

### Fixed

- Use Home Assistant display names for tracked entities and source choices, while keeping explicit names and compatibility with older Home Assistant versions (#135, #274).
- Format card-owned labels, numbers, units and dates with Home Assistant language and number/date preferences, including system number formatting and date-field order. Preserve agency-provided warning text unchanged (#135, #274).

### Changed

- Recommend the Home Assistant Marketplace Add from link path and clarify legacy HACS, automatic migration, manual installation and duplicate-resource cleanup (#137, #276).

## [1.2.34] - 2026-12-08

### Fixed

- Preserve pending incident updates when the card moves (#273).

### Changed

- Correct the Marketplace ZIP size baseline (#272).
- Update GitHub Actions checkout from v6 to v7 and setup-node from v6 to v7 (#263, #264).
- Update development dependencies (#265).

## [1.2.33] - 2026-12-08

### Added

- **Document and test the Marketplace ZIP and legacy layouts** - Add migration and size notes (`docs/marketplace-zip.md`) and a browser test that simulates a chunk-name update; existing tests already serve both layouts at non-root URLs (#137, #268). The ZIP and lazy editor shipped in v1.2.30 and v1.2.31.
  - Sizes measured on the v1.2.31 and v1.2.32 releases, not v1.2.33: the ZIP editor chunk is 21.7 KB raw / 5.3 KB gzip; ZIP first-paint transfer grew by 16.4 KB raw / 5.2 KB gzip from v1.2.31 to v1.2.32.
  - Partial: after a chunk-name change, an old tab that has not yet opened its editor may request a chunk the new release may not serve (not reproduced or fixed). An actual Marketplace install, live Home Assistant checks of both layouts and the Marketplace minimum version are unverified; lazy local map assets remain open in #126.

### Changed

- **Upgrade production dependencies** - Update `home-assistant-js-websocket` to 9.9.0 and Lit to 3.3.3 (#266).

## [1.2.32] - 2026-12-08

### Added

- **Show incident source details in map popups** - Display the issuing agency, warning level and source time for point and polygon incidents. Unknown severity uses neutral grey; incident point markers use severity colours. On narrow maps, pan without zooming so polygon lower and side edges stay visible beneath the popup, when the polygon fits (#116, #260).
  - Partial: the popup can cover part of the polygon's top edge, and unknown distance/severity wording needs follow-up (#116).
- **Add an Emergency overview dashboard section** - Show tracked-location containment and map health with diagnostics, safe unknown states and manual-section conversion. Automatic sections require Home Assistant 2026.11+ (#138, #259).
  - Partial: HA 2026.11.x, HA OS/container, screen-reader output, unavailable-list runtime behavior and real source-problem states on incomplete maps remain unverified; one incident-ID mismatch is unexplained. #138 remains open until production.

## [1.2.31] - 2026-12-08

### Added

- **Lazy-load the editor in the Marketplace ZIP layout** - ZIP installs load the editor chunk only when opened, while the legacy single-file resource remains self-contained (#137, #257). The ZIP first load saves about 21 KB raw / 4.3 KB gzip; the editor chunk is 21.7 KB raw / 5.3 KB gzip.
  - Partial: live Home Assistant checks of both layouts, chunk-name update test, lazy local map assets, migration notes and Marketplace minimum version remain open in #137.
- **Cover config deltas on an existing card** - Regression tests verify entity add/remove, warning-layer toggles, camera preservation and unchanged polygon-layer identity without a new Home Assistant state update (#124, #255).
  - Partial: test-only; visible rendering in live Home Assistant is not proved, and #124 remains open.
- **Document Leaflet startup and Cast compatibility** - Add a code-based Cast assessment and live-check evidence (#126, #256).
  - Partial: Cast device testing, offline cold start, and the dashboard's unexplained unpkg request remain unverified; #126 remains open.

## [1.2.30] - 2026-12-07

### Added

- **Marketplace ZIP release asset** - Each release also publishes `abc-emergency-map-card.zip` (card JS, map, README, LICENSE); the legacy single-file assets are unchanged (#137, #251)
  - Partial: lazy assets, two-layout browser test, transfer size comparison and migration notes are still open in #137
- **Dependency-upgrade compatibility gate** - A CI job runs typecheck, lint, unit tests, build and the browser suite on Dependabot pull requests (#246, #250)
  - Partial: the job runs only on Dependabot branches and is not a required check until an owner adds it

### Fixed

- **Leaflet CSS loads from the bundle before public CDNs** - Offline cold start renders markers and tiles with public CDNs blocked; the bundled stylesheet is tried after Home Assistant's local CSS (#126, #252)
  - Partial: Cast verification and a live Home Assistant check are still open in #126
  - Bundle size: about +16 KB raw and +3.6 KB gzip over 1.2.29 for the stylesheet
- **Changed marker zoom threshold applies on setConfig** - A changed `marker_min_zoom` takes effect without a new hass update (#124, #253)
  - Partial: source, warning-layer and camera-preservation items are still open in #124

## [1.2.29] - 2026-12-07

### Added

- **Hermetic browser contract suite** - A headless-browser job runs the popup, entity picture, custom tile and incident-list paths against local fixtures and aborts other origins (#246, #247)
  - Partial: the dependency-upgrade compatibility gate is still open in #246

### Fixed

- **Source health distinguishes empty from failed sources** - A native source with a healthy and an unavailable incident reports partial, not populated (#121, #245)
  - Partial: the release asset check for #121 is still open
- **Leaflet loads from the bundle before any public CDN** - When `window.L` is absent the bundled Leaflet is used, and CSS is fetched once per document (#126, #248)
  - Partial: local tile fixture, two-instance check and Cast verification are still open in #126
  - Bundle size: about +42.7 KB gzip, because Leaflet is now inside the card bundle

## [1.2.28] - 2026-12-06

### Fixed

- **Tile provider changes apply without waiting for a hass update** - setConfig refreshes the tile layer on an existing card; repeating the same provider adds no layer (#124, #243)
  - Partial: warning-layer delta and camera preservation are still open in #124

## [1.2.27] - 2026-12-06

### Fixed

- **marker_min_zoom add and remove take effect without a reload** - the zoom listener follows the config, attached when the threshold is set and detached when it is removed, with no duplicates (#124, #241)
  - Removing the threshold shows markers again
  - Partial: source, tile and warning-layer deltas are still open in #124

## [1.2.26] - 2026-12-06

### Changed

- **Focus-return guard for the incident list** - a test-only change that fails if closing an incident popup stops returning focus to the row that opened it (#122, #239)
  - No runtime behaviour change; the built card is unchanged

## [1.2.25] - 2026-12-06

### Changed

- **Overlap selection guard for the incident list** - a test-only change that fails if selecting one of two overlapping incidents opens the other's popup (#122, #237)
  - No runtime behaviour change; the built card is unchanged

## [1.2.24] - 2026-12-06

### Changed

- **Narrow-card layout guard for the incident list** - a test-only change that fails if the incident list stops fitting its card or stops scrolling (#122, #235)
  - No runtime behaviour change; the built card is unchanged

## [1.2.23] - 2026-12-06

### Fixed

- **Marker and polygon popups clear the fit control at wide widths** - a popup that opens over the top-left fit control is moved clear at every width; clear popups are not moved (#202, #233)
  - Measured at 1440 px, fresh page per marker: 0 of 28 popups overlap the control (was 13 of 28)

## [1.2.22] - 2026-12-06

### Fixed

- **Marker popup fits narrow screens and dark theme** - the marker popup fits a 390 px screen, its close control is a visible x inset inside the popup, and its dark close glyph meets contrast (#202, #231)
  - Verified in a headless browser on a dark page: popup 285 px wide, fits the viewport, close control inside, glyph 12.91:1

## [1.2.21] - 2026-12-06

### Fixed

- **Popups clear the fit control at all widths** - marker and polygon incident popups sit below the top-left fit control at 390, 768 and 1440 px, not under it (#202, #229)
  - Verified in a headless browser: gaps positive at all three widths for both popup types

## [1.2.20] - 2026-12-06

### Fixed

- **Incident popup clears the fit control at narrow width** - at 390 px the popup opens below the top-left fit control instead of under it (#209, #227)
  - Verified in a headless browser: popup 11.5 px below the control after settle

## [1.2.19] - 2026-12-06

### Added

- **Opt-in keyboard-accessible incident list** - a list of incidents below the map, off by default (`show_incident_list`), sorted by severity, with a scroll cue and formatted times (#122, #225)
  - Partial: the narrow-card CI test and a real-overlap map test are still open in #122

## [1.2.18] - 2026-12-06

### Fixed

- **A failed Leaflet script is removed before the fallback runs** - a failed JS load no longer leaves its script element in the document (#126, #223)
  - Partial: local asset packaging is still open in #126

## [1.2.17] - 2026-12-06

### Changed

- **Documented offline and network use** - the troubleshooting guide now states which parts of the card work offline and which need the network (#126, #221)
  - Partial: local asset packaging and the script leak are still open in #126

## [1.2.16] - 2026-12-06

### Fixed

- **A failed Leaflet CSS link is no longer counted as success** - the loader retries the CDN fallback and leaves no failed or duplicate link (#126, #219)
  - Partial: local asset packaging and the script leak are still open in #126

## [1.2.15] - 2026-12-06

### Changed

- **The map skips redundant resize work** - a zero-size or unchanged map container no longer triggers a map size recalculation (#129, #217)
  - Partial: the sizing strategy for the dashboard card is still open in #129

## [1.2.14] - 2026-12-06

### Fixed

- **Incident count badge is restored** - the advertised count badge is drawn; initial incidents are a baseline and are not marked new (#128, #215)
  - Verified in a headless browser: the badge count equals the drawn incident count

## [1.2.13] - 2026-12-06

### Fixed

- **Dark-theme close control meets contrast** - the incident popup close control is light on dark popups (3.70:1 to 12.91:1, WCAG AA) (#202, #213)
  - Verified in a headless browser on the built result, dark theme active

## [1.2.12] - 2026-12-06

### Fixed

- **Entity id wraps in the point-marker popup** - a long entity id no longer overflows the popup and is clipped (#210, #211)
  - Verified in a headless browser: the id no longer overflows at 1280 and 390 px

## [1.2.11] - 2026-12-06

### Fixed

- **Hidden markers leave the keyboard tab order** - zoom-hidden markers are no longer reachable by Tab, and editor switches and sliders have accessible names (#123, #206)
  - The tab order survives the icon reset on each entity update
  - A focused marker that becomes hidden is blurred

## [1.2.10] - 2026-12-06

### Changed

- **The card pauses map redraws while it is not shown** - a hidden card, for example one inside a closed popup, no longer redraws on every Home Assistant update (#93, #204)
  - Its state keeps updating while hidden, and one catch-up redraw runs when the card is shown again

## [1.2.9] - 2026-12-06

### Fixed

- **Live ABC incidents with an unknown distance are drawn** - `geo_location` incidents whose state is `unknown` are now drawn; only `unavailable` is hidden (#197, closes #196)
  - A `geo_location` state is the distance from home, and live ABC Emergency incidents commonly report it as `unknown`, so previously every such incident was dropped from the map
  - Verified in unit tests, including a live-shaped snapshot; the red check against the previous source failed the new tests as expected
  - Verified in a headless browser against a real Home Assistant instance with live ABC Emergency (New South Wales) data: before the fix 0 markers and 0 polygons were drawn; after it, 32 markers and 10 polygon paths for 42 incidents, as recorded in #197 (markers for drawn polygons are hidden by design)

### Changed

- **CI** - Unit tests run on pull requests and `main` (#183); the bundle budget is measured in gzipped units (#184)
- **Dev container** - Runs a pinned Home Assistant test instance as a compose sidecar (#185, #187, #189); the test dashboard names the live ABC Emergency source (#199, test-only)

### Added

- **AGENTS.md** - Instructions for AI coding agents, including live Home Assistant test guidance; replaces `CLAUDE.md` (#191, #193)

## [1.2.8] - 2026-12-05

### Fixed

- **Unknown severity is no longer shown as Information** - A polygon incident with a missing or unrecognised `alert_level` is now labelled "Severity unknown" instead of being mapped to minor and shown as "Information" (#179)
  - The internal level is kept as `unknown` rather than invented as `minor`; unknown layers below minor, and known levels, their colours and their layering order are unchanged
  - Verified in unit tests for the polygon popup; the red check against the previous source failed the two new missing/unrecognised tests as expected
  - Unverified: the rendered map and badge in a real browser. The unknown polygon still uses the minor (blue) colour, which is a visual choice left unchanged by this fix

## [1.2.7] - 2026-12-05

### Fixed

- **Batched trail history and discarded late results** - History is requested in batches of up to 10 entities per `history/history_during_period` call (one request per batch, not one per entity), and unchanged selections are not refetched on unrelated state churn (#119)
  - Each fetch runs under a generation token: disabling history, changing the selected entities, or detaching the card discards late responses so they cannot draw layers or cache positions
  - Removed entities are evicted from both drawn trails and cached positions, so old data does not redraw after removal
  - Verified in unit tests with deferred fake responses (20 trackers, bounded request count, late-result discard); the red check against the previous source failed as expected
  - Unverified: live recorder behaviour and request timing against a real Home Assistant instance, and the rendered map, which is not verified in a real browser; no geometry, colour or markup change is intended

## [1.2.6] - 2026-12-05

### Changed

- **Dependency updates** - `custom-card-helpers` 1.9.0 → 2.2.1 (runtime dependency, #105; already shipped in 1.2.5); `vitest` 4.0.16 → 4.1.11 (#166), `rollup` 4.54.0 → 4.69.3 (#109), `terser` 5.44.1 → 5.51.4 (#160), and the dev-dependencies group (#174: `@rollup/plugin-commonjs` 29.0.3, `@rollup/plugin-typescript` 12.3.1, `@types/leaflet` 1.9.23, `@typescript-eslint/*` 8.74.0, `eslint-config-prettier` 10.1.9, `prettier` 3.10.1; the rest are dev-only or transitive)
  - Dependency bumps only; no user-visible behaviour change is intended

### Fixed

- **One valid incident representation** - When an incident's boundary changes to a point, becomes empty or malformed, or polygons are disabled, its old polygon footprint is removed from the map and from fit bounds (#115)
  - Incidents with valid coordinates stay visible as point markers when polygons are disabled (`show_warning_levels: false`); a polygon's marker is hidden only while that polygon is actually drawn
  - Malformed or empty geometry no longer aborts the update for other incidents; a polygon is drawn only when its coordinates are structurally valid (finite numeric positions, rings of at least four), otherwise the incident keeps its point marker
  - Verified in unit tests against the manager and marker rules; the rendered map (visible outline removal, marker placement) is not verified in a real browser or Home Assistant
- **Safe popup and marker content** - Incident, entity and zone popups, and marker icons are built as DOM nodes; untrusted names, labels and alert text are shown as text (#127)
  - Links are shown only for `http`, `https` and relative Home Assistant paths; other links (for example `javascript:` or `//host` URLs) are omitted and the rest of the popup remains
  - Marker pictures are applied only when their URL is allowed; invalid pictures fall back to the domain icon
  - Battery and GPS accuracy are shown only when they are finite numbers
  - Verified in unit tests against DOM structure and destinations; no visible layout or copy change is intended, and rendered appearance is not verified in a real browser

## [1.2.5] - 2026-12-05

### Changed

- **Dependency updates** - Bumped `custom-card-helpers` 1.9.0 → 2.2.1 (runtime dependency, #105); `happy-dom` 20.1.0 → 21.0.4, `cross-spawn` 7.0.6 → 7.1.2, `source-map-js` 1.2.1 → 1.3.0, `postcss` 8.5.6 → 8.5.34, `vite` 7.3.1 → 7.3.8, `nanoid` 3.3.11 → 3.3.20, `@humanfs/node` 0.16.7 → 0.16.8, `ws` 8.19.0 → 8.23.1, `js-yaml` 4.1.1 → 4.3.2 (dev and transitive, #159–#169)
  - Dependency bumps only; no user-visible behaviour change is intended
  - CI workflow: `pnpm/action-setup` 4 → 6 (#111)

### Fixed

- **Lockfile duplicate entries** - Removed duplicate `source-map-js` lockfile entries (#170)
- **Map stacking under the sensor detail modal** - The map wrapper now isolates its stacking context, so Leaflet's panes and controls no longer render in front of the modal opened from tile card sensors (#97)
  - Verified in unit tests against the authored CSS only; rendered stacking is not verified in a real browser
- **Incident details dialog closing immediately** - Unrelated Home Assistant state updates no longer tear down an unchanged incident polygon, so its details dialog stays open until the user clicks elsewhere (#98)
  - A real change to any incident still rebuilds all incident layers in severity order, and may close an open popup
- **Configured zoom ignored with auto-fit off** - With `auto_fit: false` and `default_zoom` set, the map opens at the configured zoom and centres on the entities instead of auto-fitting to bounds (#99)
  - `default_zoom` is honoured exactly here, including values above `fit_max_zoom`

## [1.2.4] - 2026-12-05

### Added

- **Native Home Assistant Geolocation Sources** - Select exact `geo_location.attributes.source` values with `native_geo_location_sources` (closes #136)
  - The existing `geo_location_sources` sensor-list option is unchanged

### Fixed

- **Stale geo-location markers while unavailable** - `geo_location` entities in `unavailable` or `unknown` state no longer render their retained last coordinates as a current map marker (#153)
  - `device_tracker` and `person` markers are unchanged
- **Unchanged-state viewport refits** - Unrelated Home Assistant state updates no longer move the map (fixes #114, PR #142)
  - Auto-fit compares the complete extent, including polygon bounds, instead of the HA snapshot identity
  - Config changes to fit-affecting options (`auto_fit`, `fit_padding`, `fit_max_zoom`, `default_zoom`) still refit an unchanged extent
  - The programmatic-fit fallback timer is cleared on `destroy()` and cannot end suppression of a newer fit
- **Compact recorder history rows** - Movement trails decode compact Home Assistant recorder rows (`a` attributes and `lu` Unix timestamps) and no longer drop them (closes #118)

## [1.2.3] - 2026-12-05

### Fixed

- **Map Initialisation Race** - Wait for the `#map` container to render before initialising Leaflet, so the card no longer shows "Map container not found in shadow DOM" when the render races the lookup (#155).

## [1.2.2] - 2026-12-04

### Changed

- **Viewport Stability** - Avoid refits for unchanged state and preserve manual map framing.
- **Marker Threshold Documentation** - Clarify that polygon markers appear at or above the bounding-box extent threshold.
- **Tile Provider Defaults** - Preserve Leaflet's default subdomains for Mapbox and custom tile URLs when no subdomains are configured.
- **State Update Performance and Privacy** - Process relevant Home Assistant state events and remove sensitive debug output.

## [1.2.1] - 2026-01-10

### Changed

- **Home Assistant Local Asset Support** - Improved Cast compatibility by preferring HA's local Leaflet assets
  - CSS now loaded from `/static/images/leaflet/leaflet.css` first (no external dependencies)
  - Marker images use HA's local path `/static/images/leaflet/images/`
  - Falls back to CDN (unpkg.com then jsdelivr.net) if local assets unavailable
- **Existing Leaflet Detection** - Checks for `window.L` before loading from CDN
  - Avoids duplicate Leaflet loads if another card has already loaded it
  - Reduces resource usage and potential conflicts
- **HA Leaflet Trigger** - Attempts to use HA's bundled Leaflet via hidden ha-map element
  - If HA's map has been used in session, reuses its Leaflet (no CDN needed)
  - Polls for up to 5 seconds for `window.L` to become available
  - Falls back to CDN gracefully if ha-map not registered
- Enhanced logging to indicate which asset sources are being used

## [1.2.0] - 2026-01-10

### Added

- **Cast Compatibility Improvements** - Enhanced support for Google Cast devices (Chromecast, Nest Hub)
  - Cast environment detection with multiple detection methods
  - Fallback CDN support - automatically tries jsdelivr.net if unpkg.com fails
  - Cast-specific error messages with helpful guidance
  - SRI disabled in Cast environments to avoid compatibility issues
- **New Cast Compatibility Module** (`src/cast-compat.ts`)
  - Error classification (CORS, network, LitElement issues)
  - User-friendly error messages for each error type
  - URL safety checking for CDN resources
- **Unit Tests** - 14 new tests for Cast compatibility (87 total tests)

### Changed

- Improved error handling with Cast-aware messaging
- Loading indicator now shows "(Cast mode)" when running on Cast devices
- Enhanced console logging for debugging Cast issues

### Fixed

- Better resilience when loading Leaflet from CDN on restricted environments

## [1.1.0] - 2026-01-10

### Added

- **Marker Visibility Controls** - New configuration options for controlling entity marker display
  - `hide_markers_for_polygons` - Hide markers for entities that have polygon boundaries (default: `true`)
  - `marker_polygon_threshold` - Minimum bounding-box extent in meters for showing a marker; polygons at or above the threshold show markers
  - `marker_min_zoom` / `marker_max_zoom` - Control marker visibility based on zoom level
- **Screen Reader Announcements** - Announces marker count changes for accessibility
- **Semantic Popup HTML** - Improved popup structure for screen readers with proper headings and landmarks
- **Unit Testing Framework** - Added Vitest with 73 comprehensive tests covering:
  - Configuration validation
  - Geometry utilities
  - Polygon detection
  - Extent caching
- **Performance Optimization** - Polygon extent calculations are now cached with hash-based invalidation

### Changed

- Improved geometry type detection for better Point vs Polygon handling
- Enhanced documentation with marker visibility configuration guide

### Fixed

- Point geometry now correctly renders as markers instead of bare GeoJSON points

## [1.0.0] - 2025-12-30

### Added

- Initial release
- Interactive Leaflet.js map for Home Assistant
- Polygon rendering for emergency incident boundaries
- Australian Warning System color scheme
- Entity tracking (person, device_tracker, geo_location)
- Zone display
- History trails
- Dark/light theme support
- Visual card editor
- WCAG 2.1 AA accessibility compliance
- Keyboard navigation
- Responsive design

[1.2.2]: https://github.com/troykelly/lovelace-abc-emergency-map/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/troykelly/lovelace-abc-emergency-map/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/troykelly/lovelace-abc-emergency-map/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/troykelly/lovelace-abc-emergency-map/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/troykelly/lovelace-abc-emergency-map/releases/tag/v1.0.0
