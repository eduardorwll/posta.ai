FROM mcr.microsoft.com/playwright:v1.51.0-noble

# Utilitários leves de display virtual e sessão remota interativa (human-in-the-loop)
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV DISPLAY=:99 \
    PROFILES_DIR=/data/profiles \
    WORKER_HOST=0.0.0.0 \
    WORKER_PORT=3333 \
    NOVNC_PORT=6080 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
    && npx patchright install chromium \
    && chown -R pwuser:pwuser /ms-playwright

COPY src ./src
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /data/profiles \
    && chown -R pwuser:pwuser /app /data/profiles \
    && chmod 700 /data/profiles

# Apenas a porta 3333 é exposta; a porta 6080 (noVNC) permanece estritamente interna e protegida pelo proxy autenticado do worker
EXPOSE 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:3333/health || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
