# Marketplace ZIP and legacy single-file release

Issue #137 tracks the Marketplace ZIP. Each `v*` release publishes two layouts under the same public resource name, `abc-emergency-map-card`.

## Release assets

| Asset | Contents |
| --- | --- |
| `abc-emergency-map-card.zip` | Archive root: `abc-emergency-map-card.js` (entry), its lazy chunks (`abc-emergency-map-card-<hash>.js`, `editor-<hash>.js`), their `.js.map` files, `README.md` and `LICENSE`. The entry imports its chunks by relative path. |
| `abc-emergency-map-card.js` | Legacy layout: one file with Leaflet, its stylesheet and the editor bundled in. |
| `abc-emergency-map-card.js.map` | Source map for the legacy file. |

The editor chunk loads only when Home Assistant opens the editor (`getConfigElement`). The legacy file has no separate chunk.

## Sizes

Bytes. Raw is `wc -c`. Gzip is `gzip -9 -n` on stdin, which excludes the file name from the header.

Reproduce (run in an empty directory):

```bash
V=1.2.32   # or 1.2.31
B=https://github.com/troykelly/lovelace-abc-emergency-map/releases/download/v$V
curl -sSfL -o legacy.js "$B/abc-emergency-map-card.js"
curl -sSfL -o card.zip "$B/abc-emergency-map-card.zip"
unzip -oq card.zip -d zip
for f in legacy.js zip/abc-emergency-map-card.js zip/abc-emergency-map-card-*.js zip/editor-*.js; do
  printf '%s raw=%s gzip9=%s\n' "$f" "$(wc -c < "$f")" "$(gzip -9 -n -c < "$f" | wc -c)"
done
```

| Asset in release | v1.2.31 raw / gzip9 | v1.2.32 raw / gzip9 |
| --- | ---: | ---: |
| Legacy `abc-emergency-map-card.js` | 297,175 / 82,946 | 313,543 / 88,080 |
| ZIP entry `abc-emergency-map-card.js` | 127 / 116 | 127 / 116 |
| ZIP main chunk `abc-emergency-map-card-<hash>.js` | 275,619 / 78,393 | 291,987 / 83,632 |
| ZIP editor chunk `editor-<hash>.js` (lazy) | 21,745 / 5,340 | 21,745 / 5,340 |

ZIP first paint is the entry plus the main chunk, without the editor:

| Release | Raw | Gzip9 (sum of parts) |
| --- | ---: | ---: |
| v1.2.31 | 275,746 | 78,509 |
| v1.2.32 | 292,114 | 83,748 |

Effect of the lazy editor in v1.2.32 (same release, same code): the editor chunk is 21,745 raw bytes and 5,340 gzip bytes. It is not loaded on first paint in the ZIP layout. The legacy file still carries it.

Effect of the v1.2.32 release on first paint: the ZIP main chunk grew by 16,368 raw bytes and 5,239 gzip bytes over v1.2.31. Both ZIPs hold the same file set (entry, main chunk, editor chunk, maps, README, LICENSE). This issue does not attribute the main chunk growth to a specific change.

## Browser tests

`test/browser/install-layouts.browser.test.ts` serves both layouts under non-root URL prefixes in headless Chrome:

- Renders the card and opens the editor from the legacy layout.
- Renders the card and opens the editor from the ZIP layout, and checks that the editor chunk is fetched only after the editor opens.
- Upgrade: an old tab with the v1 ZIP opens its editor. The server then serves a copy with new chunk names (`-v2chunk.js`) and references rewritten. A new tab opens the editor and fetches only the new editor chunk name. The old tab still has its editor and card in the DOM.

Run: `CHROME_PATH=<chrome> pnpm run test:browser`.

## Legacy compatibility and migration

- The legacy single-file resource keeps its public name and stays in each release.
- Dashboards that reference the legacy file need no change.
- The ZIP layout uses the same public resource name.
- `hacs.json` is unchanged in this issue. The Marketplace minimum version (`homeassistant: 2024.1.0`) was not re-assessed here.

## Open items (not done in this issue)

- Lazy local map assets: tracked in #126, not in #137.
- Marketplace minimum version: not assessed in this issue.
