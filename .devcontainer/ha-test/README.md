# Local Home Assistant test instance

Runs Home Assistant Core from the official container image, pinned to
`HA_IMAGE` in `ha.env`. Test data and tokens stay out of git.

1. Copy `ha.env.example` to `ha.env` and set `HA_TOKEN` after onboarding.
2. Build the card: `pnpm run build`, then copy `dist/abc-emergency-map-card.js`
   into `.devcontainer/ha-test/www/`.
3. Start HA from the host (Docker Engine 23+): see `compose.yaml`.
4. Open http://localhost:8123, complete onboarding once, then create a
   long-lived token.
