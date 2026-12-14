# Cast compatibility assessment: Leaflet loader (issue #126)

Status (2026-12-14): **Cast is unverified.** The card has not been run on a
Cast receiver, a Cast emulator or Home Assistant's Cast frontend. The offline
cold start in an ordinary browser is verified (section 1). Sections 2 to 4 are
a static and desktop-browser check, not a Cast test.

## 1. Offline cold start: verified in a private Home Assistant

A private Home Assistant 2026.2.3 instance on loopback served the card from
`/local/`. Headless Chrome 158 ran with a fresh page, the cache off, no route to
any other host, and a local PNG tile. The YAML dashboard held two cards with two
`geo_location` fixture entities each. Neither `window.L` nor `ha-map` existed
when the page started.

| Build | Date | Result |
| --- | --- | --- |
| This branch at `c03c752`, built bundle | 2026-12-12 | pass |
| Published v1.2.43 single file | 2026-12-12 | pass |
| Published v1.2.43 ZIP (main file and chunk) | 2026-12-12 | pass |
| Published v1.2.49 single file (`sha256` `3c064f87…`), identical to the build of this branch merged with `main` at `3bf41f2` | 2026-12-14 | pass |
| Published v1.2.49 ZIP, identical to the same build | 2026-12-14 | pass |

In each pass, each card had one `style[data-leaflet-css]`, computed
`overflow: hidden` on the map container, `position: absolute` on pane and tile,
two markers and six decoded local tiles. No request left the instance.

`ha-map` stayed unregistered for the whole run. The result therefore does not
depend on Home Assistant's map component. Home Assistant's static Leaflet files
were available from the instance itself.

The page logged one unhandled rejection. On 2026-12-14 it was traced to a
`recorder/info` WebSocket call that returned `unknown_command`; the private
instance does not load the recorder. The card does not make that call.

The hermetic test `test/browser/local-tiles.browser.test.ts` covers the same
start without Home Assistant. It returns 404 for Home Assistant's Leaflet
assets, so it also covers the stylesheet bundled in the card. It checks the
computed layout, not only the presence of a style element. A negative control on
2026-12-08 renamed the `.leaflet-pane` selectors in the local build output; both
tests then failed although the style element and markers were present.

## 2. Where Leaflet comes from

- **Script.** The bundled Leaflet 1.9.4 module sets `window.L` when the card
  module is evaluated. The loader then finds `window.L` and logs
  `Using existing Leaflet 1.9.4 from window.L`. This replaces a `window.L` that
  was set earlier by another script. The later steps in the loader (`ha-map`,
  `unpkg.com`, `cdn.jsdelivr.net`) run only if something removes `window.L`.
  Changed later by #314: the loader now selects the bundled copy without reading
  `window.L`, leaves an earlier `window.L` in place, and no longer logs
  `Using existing Leaflet` in this case.
- **Stylesheet in each card.** The loader fetches
  `/static/images/leaflet/leaflet.css` from Home Assistant, then falls back to
  the copy bundled in the card, then to the two CDNs.
- **Marker images.** The image path is `/static/images/leaflet/images/`.

## 3. Cast code path

`isCastEnvironment()` (`src/cast-compat.ts`) returns true when `cast.framework`
or `__onGCastApiAvailable` exists, the user agent contains `CrKey` or
`Chromecast`, `hc-main` is registered, the host is `cast.home-assistant.io`, or
the path contains `/cast`. In that case the loader adds Cast log messages,
omits `integrity` on external tags, and the card shows Cast-specific error
text. The sources in section 2 do not change.

On 2026-12-14 the published v1.2.49 single file also passed the section 1 run
with `CrKey/1.56` appended to the desktop Chrome 158 user agent. The console
showed the Cast detection and success messages. This exercises the detection
branch only. It does not emulate a receiver's engine, memory, network, origin or
frontend.

## 4. Static compatibility limits

Checked on the published v1.2.49 files with the acorn 8.15.0 parser.

- **JavaScript.** The single file and the ZIP chunks parse as ES2022 and fail as
  ES2021. The single file contains class static initialization blocks, which
  need Chrome 94 or later
  ([browser compatibility data](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Classes/Static_initialization_blocks)).
  An older engine cannot parse the card at all, so no card error text appears.
  There is no legacy build.
- **CSS.** The card styles use `color-mix()`, `:has()` and container queries.
  Older engines ignore such rules. The effect on layout was not tested.
- **Engine of real receivers.** The browser engine version of each Cast device
  model was not established here.

## 5. Release size (v1.2.49)

| Asset | Bytes |
| --- | --- |
| `abc-emergency-map-card.js` | 365,497 (103,017 with `gzip -9 -n`) |
| `abc-emergency-map-card.zip` | 497,197 |

The single file includes Leaflet's script and stylesheet. The ZIP also contains
source maps.

## 6. Not verified

- **Cast.** Card load, rendering and error text on a receiver; Home Assistant's
  Cast frontend (resource loading, `/static/` and `/local/` access from the
  receiver); tile access from the receiver. A real Cast device or a receiver
  session is necessary.
- **One earlier request on the shared test dashboard.** On 2026-12-08 a
  `script` request to `https://unpkg.com/leaflet@1.9.4/dist/leaflet.js`
  appeared in 7 of 8 headless runs, about 9 s after navigation. Its initiator
  was not identified. The private runs in section 1 made no external request,
  but their dashboard held only this card.

## 7. To complete the Cast check

1. Cast a dashboard that holds the card to a receiver.
2. Record the device model, the user agent, the console log with any
   `[Cast Environment]` lines, and whether markers and tiles appear.
3. Add the result here with its date and the card version.
