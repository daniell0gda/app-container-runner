FROM node:24.18.0-bookworm-slim
# Compose teardown uses the Docker CLI against the operator-mounted socket.
# Install clients only: no Docker daemon and no socket access for Hermes.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl openssh-client \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl --fail --location https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && chmod a+r /etc/apt/keyrings/docker.asc \
 && printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable\n' "$(dpkg --print-architecture)" > /etc/apt/sources.list.d/docker.list \
 && apt-get update && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin \
 && docker --version && docker compose version \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --chown=node:node package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY --chown=node:node server.mjs worker-match.mjs worker-dns.mjs worker-network.mjs worker-image.mjs worker-kvm.mjs worker-container.mjs workspace-compose.mjs command-env.mjs profile-store.mjs migrate-profiles.mjs ./
COPY --chown=node:node profiles.json ./

ENV NODE_ENV=production PORT=8080 PROFILES_FILE=/app/profiles.json RUNNER_TIMEOUT_MS=900000 MAX_OUTPUT_BYTES=1048576 ARTIFACT_MAX_BYTES=52428800 ARTIFACT_ROOT=/workspace/workspaces
EXPOSE 8080
USER node
CMD ["node", "server.mjs"]
