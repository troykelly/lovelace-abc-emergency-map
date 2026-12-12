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

Bytes. Raw is `wc -c`. Gzip is `gzip -9 -n` on stdin, which excludes the file name from the header. The v1.2.29 legacy measurement below uses the same method, but it covers only the legacy asset. The reproduce script downloads the ZIP and applies to v1.2.31 and v1.2.32 only.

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

Effect of the lazy editor in v1.2.32 (same release, same code): the editor chunk is 21,745 raw bytes and 5,340 gzip bytes. It is not loaded on first paint in the ZIP layout. The legacy file still carries it. Compared with the v1.2.32 legacy file, the ZIP first-paint entry plus main chunk is 21,429 raw bytes (6.8%) and 4,332 gzip bytes (4.9%) smaller. These are deterministic asset-size and gzip measurements, not browser-network measurements. The editor chunk adds a further 21,745 raw / 5,340 gzip bytes when opened.

Feature and baseline: `ca18804` (#251) added ZIP release assets; `ba98bd7` (#257) made the editor lazy in the ZIP layout. v1.2.29 predates the ZIP feature and its downloaded legacy asset measures 280,173 raw bytes / 79,166 gzip9 bytes. v1.2.30 is not a pre-feature baseline: it already includes ZIP assets. Correction to the earlier #137 comment, which labelled v1.2.30 as before the ZIP feature: v1.2.30 already includes ZIP assets. The v1.2.29 legacy asset and v1.2.32 ZIP first-paint entry plus main chunk differ by 11,941 raw bytes (4.3%) and 4,582 gzip bytes (5.8%). This cross-release comparison includes intervening changes and does not isolate the feature's causal size effect. The same-release v1.2.32 layout comparison above is the direct measured comparison.

## Browser tests

`test/browser/install-layouts.browser.test.ts` serves both layouts under non-root URL prefixes in headless Chrome:

- Renders the card and opens the editor from the legacy layout.
- Renders the card and opens the editor from the ZIP layout, and checks that the editor chunk is fetched only after the editor opens.
- Chunk-name update simulation: Tab A loads the current ZIP entry and opens its editor before the server switches to a copied ZIP whose chunk names and references have changed (`-v2chunk.js`). Tab B loads that copy, opens its editor, and the test observes a request for the new editor chunk and no request for the old editor chunk. The test then checks that Tab A's card custom element remains registered and its editor element remains in the DOM. It does not test later editor opening in Tab A, nor does it establish that the old card or editor remains interactive.

Run: `CHROME_PATH=<chrome> pnpm run test:browser`.

## Legacy compatibility and migration

- The legacy single-file resource keeps its public name and stays in each release.
- Dashboards that reference the legacy file need no change.
- The ZIP layout uses the same public resource name.
- This release workflow publishes both ZIP and legacy assets on each production `v*` release; it does not publish a ZIP on every push.
- `hacs.json` sets `"filename": "abc-emergency-map-card.js"` and `"homeassistant": "2024.1.0"`. The official [Home Assistant ZIP release guidance](https://contributors.home-assistant.io/blog/2026/11/24/dashboard-cards-zip-files/) says Marketplace uses the matching `.zip` from 2026.12 onward and the single `.js` on earlier versions; both install the same resource name. This release publishes both assets. This work did not test an actual Marketplace install or confirm which asset it selects in practice.
- The browser tests serve the ZIP and legacy layouts directly. They do not test HACS or Marketplace install behavior.
- The legacy floor was not independently assessed: `2024.1.0` is the repository's configured HACS minimum in `hacs.json`, not a validated minimum for the legacy resource. Commit `ca18804` (#251) added ZIP release assets; commit `ba98bd7` (#257) made the editor lazy in the ZIP layout. The two [tested versions](getting-started.md#tested-versions) do not establish the oldest Home Assistant version on which the legacy bundle works. Keep `2024.1.0` described as metadata, not as a verified support claim; no minimum version was changed.

## Known limitation: old tab after a chunk-name update

- In the ZIP layout, the entry imports the editor chunk by its hashed name. After a release changes that name, an old tab that has not opened its editor yet may request the old chunk name, which the new release may not serve. Editor opening in that old tab is an open limitation; this case is not covered by the browser test.
- Review reported this risk at commit `55c71b0`. This task did not reproduce it or verify a fix.
- The browser test only confirms that an old tab that opened its editor before the server switch still has its card custom element registered and editor element in the DOM after the switch. It does not verify editor opening in that tab after the switch, nor continued card/editor interactivity.

## Open items (not done in this issue)

- Live Home Assistant check of both layouts: not done in this issue.
- Lazy local map assets: tracked in #126, not in #137.
- Marketplace minimum version: not assessed in this issue.
