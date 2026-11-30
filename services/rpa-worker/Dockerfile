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

COPY package.json ./
RUN npm install --omit=dev && npx patchright install chromium

COPY src ./src

# Diretório isolado de perfis persistentes (1 pasta por user_id/canal) com permissão estrita
RUN mkdir -p /data/profiles && chmod 700 /data/profiles

ENV DISPLAY=:99 \
    PROFILES_DIR=/data/profiles \
    WORKER_HOST=0.0.0.0 \
    WORKER_PORT=3333 \
    NOVNC_PORT=6080

# Apenas a porta 3333 é exposta; a porta 6080 (noVNC) permanece estritamente interna e protegida pelo proxy autenticado do worker
EXPOSE 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:3333/health || exit 1

CMD ["sh", "-c", "Xvfb :99 -screen 0 430x900x24 -nolisten tcp & sleep 1 && x11vnc -display :99 -localhost -nopw -forever -rfbport 5900 >/dev/null 2>&1 & websockify --web=/usr/share/novnc/ 127.0.0.1:6080 127.0.0.1:5900 >/dev/null 2>&1 & exec node --experimental-strip-types src/worker.ts"]
