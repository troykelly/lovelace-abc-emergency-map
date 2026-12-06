# AGENTS.md

Guidance for AI agents working in this repo. Read `CLAUDE.md` for project rules.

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
