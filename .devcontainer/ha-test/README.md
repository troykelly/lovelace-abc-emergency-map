# Home Assistant test instance (dev container sidecar)

The dev container is a Docker Compose stack (`../docker-compose.yml`):

- `app`: the dev container you work in.
- `homeassistant`: Home Assistant Core from the official image
  `ghcr.io/home-assistant/home-assistant:2026.2.3` (pinned by tag and digest).

Both start when the dev container starts and stop when it closes
(`shutdownAction: stopCompose`). Docker is not needed inside the dev container.

Home Assistant shares the dev container's network namespace
(`network_mode: service:app`), so it is at http://localhost:8123 inside the dev
container. `forwardPorts: [8123]` in `devcontainer.json` forwards it to
http://localhost:8123 on the host while the editor is attached. If that port is
already taken on the host, the editor picks another one and shows it in the
Ports view.

## How the card reaches Home Assistant

The repo's `dist/` directory is mounted read-only at `/config/www` in the
Home Assistant container (Docker creates an empty, git-ignored `www/` mount
point here). Home Assistant serves `/config/www` at `/local/`, so
`dist/abc-emergency-map-card.js` is `/local/abc-emergency-map-card.js`.
Nothing is copied. After `pnpm run build` or during `pnpm run dev`, hard-refresh
the browser to load the new build.

`configuration.yaml` registers that file as a `module` resource
(`resource_mode: yaml`) and adds the YAML dashboard **ABC Emergency Test**
(`/abc-emergency-test`, from `ui-lovelace.yaml`), which contains
`custom:abc-emergency-map-card`.

## Live data

The ABC Emergency integration (`abcemergency`) is configured through the HA UI
for New South Wales. It polls the live ABC Emergency endpoint, so the map should
show real incidents once the card config names the source:
`native_geo_location_sources: ["ABC Emergency (New South Wales)"]`.

If the map is empty, check the card config and the integration, not the
environment. See `AGENTS.md` for how to verify with a headless browser.

## First run

1. Rebuild/reopen the dev container. Both services start.
2. Open http://localhost:8123 and complete onboarding once. Home Assistant
   writes its state (`.storage/`, database, logs) into this directory, which is
   `/config` in the container; `.gitignore` here ignores everything except the
   tracked config files.
3. Optional, for scripts that call the HA API: create a long-lived token
   (Profile > Security), copy `ha.env.example` to `ha.env`, set `HA_TOKEN`,
   then rebuild the dev container so `app` picks it up. `ha.env` is
   git-ignored.

Changes to `configuration.yaml` need a Home Assistant restart
(Settings > System > Restart). Dashboard and card changes need only a browser
refresh.

To reset the test instance, stop the dev container and delete the untracked
files here: `git clean -fdX .devcontainer/ha-test` (this also deletes `ha.env`).
