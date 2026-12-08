# Marketplace ZIP and legacy single-file release

Issue #137 tracks the Marketplace ZIP. Each `v*` release publishes two layouts. Both use the same public resource name, `abc-emergency-map-card`.

## Release assets

| Asset | Purpose |
| --- | --- |
| `abc-emergency-map-card.zip` | Marketplace layout. The archive root holds the JS entry `abc-emergency-map-card.js`, its lazy chunks, source maps, `README.md` and `LICENSE`. The entry imports its chunks by relative path. |
| `abc-emergency-map-card.js` | Legacy layout. One self-contained file with Leaflet and its stylesheet bundled in. |
| `abc-emergency-map-card.js.map` | Source map for the legacy file. |

The ZIP loads the card editor only when the editor opens. The legacy file contains the editor in its single bundle.

## Measured sizes (release v1.2.32, current run)

Sizes are bytes. Gzip uses level 9.

| File | Raw | Gzip (level 9) |
| --- | ---: | ---: |
| Legacy `abc-emergency-map-card.js` | 313,543 | 88,090 |
| ZIP entry `abc-emergency-map-card.js` | 127 | 142 |
| ZIP main chunk `abc-emergency-map-card-CWyQFNIs.js` | 291,987 | 83,667 |
| ZIP editor chunk `editor-D7eWGOtc.js` (not loaded at first paint) | 21,745 | 5,359 |

First paint of the ZIP layout loads the entry and the main chunk: 292,114 raw bytes and about 83,809 gzip bytes. The editor chunk loads only when the editor opens.

## Legacy compatibility

- The legacy single-file resource stays available at its current name. Existing dashboards that reference it keep working.
- Do not drop the legacy file without a new migration note and an updated Marketplace minimum version.

## Migration notes

- To use the ZIP layout, install from the Marketplace or HACS ZIP asset. Keep the public resource name.
- Old dashboards that reference the legacy file need no change.
- Tested: `test/browser/install-layouts.browser.test.ts` loads both layouts at non-root URLs, opens the editor in each, and loads a copy of the ZIP with new chunk names.
- Not changed: the legacy file stays, so the Marketplace minimum version needs no change.
- Open item outside #137: lazy local map assets (#126).
