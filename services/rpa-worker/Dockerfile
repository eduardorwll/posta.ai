FROM mcr.microsoft.com/playwright:v1.51.0-noble

# Display virtual leve (Xvfb) para Patchright rodar `headless: false` com máximo stealth
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV DISPLAY=:99 \
    PROFILES_DIR=/data/profiles \
    WORKER_HOST=0.0.0.0 \
    WORKER_PORT=3333 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
    && npx patchright install chromium \
    && chmod -R go-w,a+rX /ms-playwright

COPY src ./src
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && chmod -R a+rX /app \
    && mkdir -p /data/profiles \
    && chmod 700 /data/profiles

# Apenas a porta 3333 (loopback + Tailscale Serve) é exposta para importação/verificação de sessões in-app
EXPOSE 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:3333/health || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
