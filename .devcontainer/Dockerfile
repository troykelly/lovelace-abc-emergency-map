# Lovelace Card Development Container
# Node.js LTS + Python/Home Assistant for testing

FROM mcr.microsoft.com/devcontainers/python:3.14

# Set environment variables
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    SHELL=/usr/bin/zsh

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    # Build essentials
    build-essential \
    cmake \
    autoconf \
    pkg-config \
    # Media processing (required for HA media components)
    ffmpeg \
    libturbojpeg0 \
    libturbojpeg0-dev \
    # FFmpeg development libraries
    libavformat-dev \
    libavcodec-dev \
    libavdevice-dev \
    libavutil-dev \
    libavfilter-dev \
    libswscale-dev \
    libswresample-dev \
    # Network capture
    libpcap-dev \
    # Bluetooth support
    libbluetooth-dev \
    # Additional tools
    curl \
    wget \
    jq \
    # Shell enhancements
    zsh \
    fzf \
    # Clean up
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Create directories
RUN mkdir -p /workspaces/lovelace-abc-emergency-map/config/www

# Switch to vscode user
USER vscode

# Python tooling for the card's test helpers. Home Assistant itself runs from the
# pinned official image in .devcontainer/ha-test (see its README), not from a venv.
RUN python -m venv /home/vscode/.local/ha-venv && \
    /home/vscode/.local/ha-venv/bin/pip install --upgrade pip && \
    /home/vscode/.local/ha-venv/bin/pip install pytest ruff

# Set up Oh My Zsh
RUN sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)" "" --unattended || true

# Add useful aliases and PATH configuration
RUN echo '\n# Home Assistant Development\n\
alias ha="docker compose -f /workspaces/lovelace-abc-emergency-map/.devcontainer/ha-test/compose.yaml up -d"\n\
alias halog="docker compose -f /workspaces/lovelace-abc-emergency-map/.devcontainer/ha-test/compose.yaml logs -f"\n\
\n# Lovelace Card Development\n\
alias build="pnpm run build"\n\
alias dev="pnpm run dev"\n\
alias lint="pnpm run lint"\n\
alias deploy="pnpm run build && cp dist/abc-emergency-map-card.js config/www/"\n\
\n# >>> github-token-setup >>>\n\
# Export GITHUB_TOKEN from gh CLI for MCP servers and other tools\n\
if command -v gh &>/dev/null && gh auth status &>/dev/null; then\n\
    export GITHUB_TOKEN="$(gh auth token 2>/dev/null)"\n\
fi\n\
# <<< github-token-setup <<<\n\
' >> /home/vscode/.zshrc

# Add to bashrc as fallback
RUN echo '\n# Home Assistant Development\n\
alias ha="docker compose -f /workspaces/lovelace-abc-emergency-map/.devcontainer/ha-test/compose.yaml up -d"\n\
alias halog="docker compose -f /workspaces/lovelace-abc-emergency-map/.devcontainer/ha-test/compose.yaml logs -f"\n\
alias build="pnpm run build"\n\
alias dev="pnpm run dev"\n\
alias deploy="pnpm run build && cp dist/abc-emergency-map-card.js config/www/"\n\
\n# >>> github-token-setup >>>\n\
# Export GITHUB_TOKEN from gh CLI for MCP servers and other tools\n\
if command -v gh &>/dev/null && gh auth status &>/dev/null; then\n\
    export GITHUB_TOKEN="$(gh auth token 2>/dev/null)"\n\
fi\n\
# <<< github-token-setup <<<\n\
' >> /home/vscode/.bashrc

WORKDIR /workspaces

CMD ["sleep", "infinity"]
