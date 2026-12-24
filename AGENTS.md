# AGENTS.md

Instructions for AI coding agents working in this repository. This is the only agent instruction file; there is no `CLAUDE.md`.

## Project

A custom Home Assistant **Lovelace card** (frontend, TypeScript + Lit), not a backend integration. It draws incidents from the [ABC Emergency integration](https://github.com/troykelly/homeassistant-abcemergency) on a Leaflet map, including polygon boundaries (fire perimeters, flood zones). Home Assistant's built-in map card only draws point markers.

Stack: TypeScript, Lit (web components), Leaflet.js, Rollup, Vitest, pnpm.

## The Iron Law

```
NO CODE CHANGES WITHOUT A LINKED GITHUB ISSUE
```

- All work, including docs, is tracked in GitHub Issues on `troykelly/lovelace-abc-emergency-map`, project board https://github.com/users/troykelly/projects/7.
- Create or find the issue first. Link it from the PR (for example `Closes #123`).

## Commands

Run from the repo root. pnpm 9 is used in CI (`.github/workflows/ci.yml`, Node 26). `package.json` declares Node 24 or later.

```bash
pnpm install                    # Install dependencies (CI: pnpm install --frozen-lockfile)
pnpm run dev                    # Build with watch
pnpm run build                  # Production build, writes dist/abc-emergency-map-card.js
pnpm run lint                   # ESLint (src/, test/, vitest*.config.ts)
pnpm run lint:fix               # ESLint with --fix
pnpm run format                 # Prettier on src/**/*.ts
pnpm run typecheck              # tsc --noEmit: browser source, then tests and Vitest configs
pnpm run test                   # Vitest, single run
pnpm run test:watch             # Vitest, watch mode
pnpm run test:coverage          # Vitest with coverage
pnpm run test:all               # typecheck + lint + test + build
```

If `pnpm` is not on the PATH, use `npx -y pnpm@9.15.9 <command>`.

## Before you open a PR

1. `pnpm install --frozen-lockfile`, then `pnpm run typecheck`, `pnpm run lint`, `pnpm run test`, `pnpm run build`. All must exit 0. CI runs the same steps.
2. Add or update tests next to the code you change (`src/<module>.test.ts`).
3. For a change that affects rendering, check it in the live Home Assistant instance (below), not just in unit tests.
4. Conventional commits: `type(scope): description`, with `feat`, `fix`, `docs`, `style`, `refactor`, `test` or `chore`. Branch names: `feature/…`, `fix/…`, `docs/…`, `refactor/…` (see `CONTRIBUTING.md`).
5. Update user docs (`README.md`, `docs/`) for user-facing changes.

## Code layout

```
src/
├── abc-emergency-map-card.ts   # Main card (custom:abc-emergency-map-card)
├── editor.ts                   # Config editor
├── styles.ts                   # CSS
├── types.ts                    # Config types, ALERT_COLORS, getAlertColor
├── incident-polygons.ts        # GeoJSON polygon rendering
├── entity-markers.ts           # Point markers
└── *.test.ts                   # Vitest tests, next to each module
```

Other modules in `src/` cover bounds, history trails, zones, tile providers, Leaflet loading and Home Assistant state subscriptions. `dist/` is the built bundle served to Home Assistant; change it only by running the build.

`tsconfig.browser.json` checks the browser source with no Node.js types; `tsconfig.test.json` checks the unit tests, the browser contract tests in `test/` and the Vitest configs with them (plus the DOM types, for code that puppeteer runs in the page). The test project also checks the source with Node types, so timers in `src/` need `window.setTimeout` or `ReturnType<typeof setTimeout>`. Both extend `tsconfig.base.json`. `tsconfig.json` only references the two so that editors pick the right one; it checks nothing by itself, so use `pnpm run typecheck`, not a bare `tsc`. Do not add `node` to the browser config, or import a package in browser source that pulls in `@types/node`; `src/browser-globals.typecheck.ts` fails the type check if either happens.

## Domain notes

- Incident geometry is read from the entity's `geojson` attribute, falling back to `geometry` (`src/abc-emergency-map-card.ts`). An entity with neither is drawn as a point marker.
- The ABC Emergency integration keeps polygon coordinates internally for containment detection and may not expose them on every entity. If polygons are missing, the options are: (1) add a `geojson` attribute to the integration's `geo_location` entities, (2) add a service that returns GeoJSON for all incidents, (3) query the coordinator over the WebSocket API. Options 1 and 2 are changes to the integration repo, not this one.
- Australian Warning System colours (`ALERT_COLORS` in `src/types.ts`; keep in sync with `src/types.test.ts`):

  ```typescript
  const ALERT_COLORS = {
    extreme: "#cc0000", // Emergency Warning - Red
    severe: "#ff6600", // Watch and Act - Orange
    moderate: "#ffcc00", // Advice - Yellow
    minor: "#3366cc", // Information - Blue
  };
  ```

- Minimal card config:

  ```yaml
  type: custom:abc-emergency-map-card
  title: Emergency Map
  entities:
    - geo_location.abc_emergency
  default_zoom: 10
  ```

  Full options: `docs/configuration.md`.

## Testing against a live Home Assistant

The dev container runs Home Assistant Core as a sidecar (`.devcontainer/docker-compose.yml`), pinned to `ghcr.io/home-assistant/home-assistant:2026.2.3`.

- HA listens on `http://localhost:8123` inside the dev container.
- The built card is served read-only from `dist/` at `/local/abc-emergency-map-card.js`.
- Test dashboard: `/abc-emergency-test/emergency-map`, defined in `.devcontainer/ha-test/ui-lovelace.yaml`.
- Test config: `.devcontainer/ha-test/configuration.yaml`. HA's own state is written to `.devcontainer/ha-test/` and is git-ignored.

### Tokens and credentials

- Local secrets live in git-ignored files only: `.env` (repo root, `*.env` is ignored) and `.devcontainer/ha-test/ha.env` (its own `.gitignore`).
- Store the HA long-lived access token as `HA_TOKEN` in `.devcontainer/ha-test/ha.env`. Never print it, commit it, or copy it into a tracked file.
- Onboarding is a one-time API flow: `POST /api/onboarding/users`, then `core_config`, `analytics`, `integration`, all with the token after the first step. Once `GET /api/onboarding` reports all steps done, do not repeat it.

### Running the checks

1. Build the card: `pnpm run build` (writes `dist/`).
2. Confirm HA is up: `curl -s -o /dev/null -w '%{http_code}' http://localhost:8123/api/` returns `401` without a token, `200` with one.
3. Confirm the card resource: `curl -s -o /dev/null -w '%{http_code}' http://localhost:8123/local/abc-emergency-map-card.js` returns `200`.
4. Real data: the ABC Emergency integration (`abcemergency`) must be configured in HA. The test entry is "ABC Emergency (New South Wales)". Its incidents are `geo_location.*` entities with `attributes.source` set to `ABC Emergency (New South Wales)`.
5. The card draws incidents only when they are named in its config, via `native_geo_location_sources` (exact `source` values) or `entities`. A dashboard without one of these shows an empty map, even with live data.
6. Verify in a headless browser, not by reading config files. A correct YAML file does not prove the card rendered.

### Mistakes to avoid

- **Do not call the test instance "offline" and accept an empty map.** The goal is live data. If the map is empty, the card config or the integration is wrong, not the environment.
- **Do not claim a config is live based on files on disk.** YAML dashboards are read at startup. After editing `ui-lovelace.yaml`, restart Home Assistant (`POST /api/services/homeassistant/restart` with the token) and wait for `/api/` to return `200` again before checking.
- **Do not assume a restart worked.** Check the token still works, then check the entities and the card.
- **Do not save dashboards over the websocket in YAML mode.** `lovelace/config/save` returns `Not supported`. Edit the YAML file and restart.
- **Do not treat `geo_location` state `unknown` as broken.** For these entities the state is distance, and it may be `unknown`. Check `attributes.source`, `latitude` and `longitude`.
- **Do not skip the browser check.** Use headless Chrome (cached at `~/.cache/puppeteer`) with the libraries from `~/.cache/dsh-extras/chromelibs/root` on `LD_LIBRARY_PATH`. Read the card's shadow root for `.leaflet-marker-icon` and `path.leaflet-interactive` counts, and take a screenshot to look at.

### Devcontainer rebuilds

- A rebuild is needed after changes to `.devcontainer/` (Dockerfile, compose file, `devcontainer.json`).
- A reset is not needed for changes to the repo or to `.devcontainer/ha-test/`. Those are bind-mounted.

## References

- [Lit](https://lit.dev/)
- [Leaflet GeoJSON](https://leafletjs.com/examples/geojson/)
- [HA custom cards](https://developers.home-assistant.io/docs/frontend/custom-ui/custom-card/)
