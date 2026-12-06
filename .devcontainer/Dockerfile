# Lovelace card dev container (the "app" service in docker-compose.yml).
# Node.js and pnpm come from devcontainer features. Home Assistant runs in the
# separate "homeassistant" service from the pinned official image, not here.
FROM mcr.microsoft.com/devcontainers/python:3.14

ENV SHELL=/usr/bin/zsh

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl jq zsh fzf \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

USER vscode

RUN for rc in /home/vscode/.zshrc /home/vscode/.bashrc; do \
        printf '\n# Lovelace card development\nalias build="pnpm run build"\nalias dev="pnpm run dev"\nalias lint="pnpm run lint"\n' >> "$rc"; \
    done

WORKDIR /workspaces

CMD ["sleep", "infinity"]
