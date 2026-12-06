#!/usr/bin/env bash
# Post-create command for the Lovelace card dev container.
# Home Assistant runs in the "homeassistant" compose service (see ha-test/README.md).
set -e

echo "=== ABC Emergency Map Card - Dev Container Setup ==="

if [ -f "package.json" ]; then
    echo "Installing Node.js dependencies with pnpm..."
    pnpm install
    echo "Building the card (dist/ is served to Home Assistant at /local/)..."
    pnpm run build || echo "Build failed; run 'pnpm run build' after fixing."
fi

# Install Claude CLI globally
echo "Installing Claude CLI..."
curl -fsSL https://raw.githubusercontent.com/troykelly/claude-skills/main/install.sh | bash

echo ""
echo "=== Verifying installed tools ==="
echo "Node: $(node --version 2>&1 || echo 'not found')"
echo "pnpm: $(pnpm --version 2>&1 || echo 'not found')"
echo "TypeScript: $(pnpm exec tsc --version 2>&1 || echo 'not found')"
echo "claude: $(claude --version 2>&1 || echo 'not found')"

echo ""
echo "=== Setup Complete ==="
echo "Home Assistant: http://localhost:8123 (dashboard: /abc-emergency-test)"
echo "  build - Build the card (dist/ is mounted read-only into HA)"
echo "  dev   - Build with watch mode, then hard-refresh the browser"
echo "  lint  - Lint the card"
