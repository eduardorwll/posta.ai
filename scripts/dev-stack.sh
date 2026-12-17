#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKER_DIR="$ROOT_DIR/services/rpa-worker"
COMPOSE_FILE="$WORKER_DIR/docker-compose.yml"
WORKER_ENV="$WORKER_DIR/.env"
HEALTH_URL="http://127.0.0.1:3333/health"

CLEAN_METRO=false
BUILD_DOCKER=true
STOP_ON_EXIT=false
SHOW_LOGS=false
BACKEND_ONLY=false
LOGS_PID=""

for arg in "$@"; do
  case "$arg" in
    --clean)
      CLEAN_METRO=true
      ;;
    --no-build)
      BUILD_DOCKER=false
      ;;
    --stop-on-exit)
      STOP_ON_EXIT=true
      ;;
    --logs)
      SHOW_LOGS=true
      ;;
    --backend-only)
      BACKEND_ONLY=true
      ;;
    -h|--help)
      cat <<'EOF'
Uso: bash scripts/dev-stack.sh [opções]

Opções:
  --clean          Limpa o cache do Expo Metro (-c)
  --no-build       Sobe o container RPA sem --build
  --stop-on-exit   Derruba o container RPA ao encerrar (Ctrl+C)
  --logs           Exibe logs do backend RPA no mesmo terminal
  --backend-only   Sobe apenas o backend RPA e encerra após ficar saudável
EOF
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $arg (use --help para ajuda)" >&2
      exit 1
      ;;
  esac
done

cleanup() {
  local exit_code=$?
  if [[ -n "$LOGS_PID" ]] && kill -0 "$LOGS_PID" 2>/dev/null; then
    kill "$LOGS_PID" 2>/dev/null || true
    wait "$LOGS_PID" 2>/dev/null || true
  fi
  if [[ "$STOP_ON_EXIT" == true ]]; then
    echo ""
    echo "[dev-stack] Encerrando container rpa-worker..."
    docker compose -f "$COMPOSE_FILE" down >/dev/null 2>&1 || true
  fi
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

if ! command -v docker >/dev/null 2>&1; then
  echo "[dev-stack] Erro: Docker não encontrado no PATH." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "[dev-stack] Erro: daemon do Docker não está acessível. Inicie o serviço Docker e tente novamente." >&2
  exit 1
fi

if [[ ! -f "$WORKER_ENV" ]]; then
  cat >&2 <<'EOF'
[dev-stack] Erro: arquivo services/rpa-worker/.env não encontrado.
Crie services/rpa-worker/.env com base em services/rpa-worker/README.md:

  SUPABASE_URL=https://seu-projeto.supabase.co
  SUPABASE_SERVICE_ROLE_KEY=sua_service_role_key
  POSTA_AI_OWNER_USER_ID=uuid_do_seu_usuario_vendedor
  TAILSCALE_SERVE_URL=https://sua-maquina.tailnet.ts.net
EOF
  exit 1
fi

HOST_UID="$(id -u)"
HOST_GID="$(id -g)"

if [[ -z "${WORKER_UID:-}" ]] && ! grep -Eq '^[[:space:]]*WORKER_UID=' "$WORKER_ENV"; then
  if (( HOST_UID >= 1000 && HOST_UID != 65534 && HOST_UID <= 4294967294 )); then
    export WORKER_UID="$HOST_UID"
  fi
fi

if [[ -z "${WORKER_GID:-}" ]] && ! grep -Eq '^[[:space:]]*WORKER_GID=' "$WORKER_ENV"; then
  if (( HOST_GID >= 1 && HOST_GID != 65534 && HOST_GID <= 4294967294 )); then
    export WORKER_GID="$HOST_GID"
  fi
fi

if [[ -d "$WORKER_DIR/profiles" && ! -r "$WORKER_DIR/profiles" ]]; then
  FIX_UID="${WORKER_UID:-$HOST_UID}"
  FIX_GID="${WORKER_GID:-$HOST_GID}"
  if (( FIX_UID >= 1000 && FIX_UID != 65534 && FIX_UID <= 4294967294 && FIX_GID >= 1 && FIX_GID != 65534 && FIX_GID <= 4294967294 )); then
    echo "[dev-stack] Migrando permissão legada de services/rpa-worker/profiles para ${FIX_UID}:${FIX_GID}..."
    if [[ -n "$(docker ps -q -f name=^posta-ai-rpa-worker$)" ]]; then
      docker exec -u 0 posta-ai-rpa-worker chown -Rh "${FIX_UID}:${FIX_GID}" /data/profiles
    elif docker image inspect rpa-worker-rpa-worker >/dev/null 2>&1; then
      docker run --rm --user 0:0 -v "$WORKER_DIR/profiles:/data/profiles" --entrypoint chown rpa-worker-rpa-worker -Rh "${FIX_UID}:${FIX_GID}" /data/profiles
    fi
  fi
  if [[ ! -r "$WORKER_DIR/profiles" ]]; then
    echo "[dev-stack] Erro: services/rpa-worker/profiles não é legível pelo usuário atual. Execute: sudo chown -R \"\$(id -u):\$(id -g)\" services/rpa-worker/profiles" >&2
    exit 1
  fi
fi

echo "[dev-stack] Subindo backend RPA (services/rpa-worker)..."
if [[ "$BUILD_DOCKER" == true ]]; then
  docker compose -f "$COMPOSE_FILE" up -d --build
else
  docker compose -f "$COMPOSE_FILE" up -d
fi

echo "[dev-stack] Aguardando healthcheck em $HEALTH_URL..."
HEALTH_OK=false
for _ in $(seq 1 30); do
  if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
    HEALTH_OK=true
    break
  fi
  sleep 1
done

if [[ "$HEALTH_OK" != true ]]; then
  echo "[dev-stack] Erro: rpa-worker não respondeu em $HEALTH_URL após 30s. Últimos logs:" >&2
  docker compose -f "$COMPOSE_FILE" logs --tail=30 >&2 || true
  exit 1
fi
echo "[dev-stack] Backend RPA saudável!"

if command -v tailscale >/dev/null 2>&1; then
  SERVE_STATUS="$(tailscale serve status 2>/dev/null || true)"
  if [[ "$SERVE_STATUS" == *"127.0.0.1:3333"* ]]; then
    echo "[dev-stack] tailscale serve já está ativo (HTTPS 443 -> 127.0.0.1:3333)."
  else
    SERVE_CMD=(tailscale serve --bg --https=443 http://127.0.0.1:3333)
    if command -v timeout >/dev/null 2>&1; then
      SERVE_CMD=(timeout 5 "${SERVE_CMD[@]}")
    fi
    if "${SERVE_CMD[@]}" </dev/null >/dev/null 2>&1; then
      echo "[dev-stack] tailscale serve ativo (HTTPS 443 -> 127.0.0.1:3333)."
    else
      echo "[dev-stack] Aviso: tailscale serve não pôde ser configurado automaticamente (se for a 1ª vez, rode 'tailscale serve --bg --https=443 http://127.0.0.1:3333' manualmente)." >&2
    fi
  fi
fi

if [[ "$BACKEND_ONLY" == true ]]; then
  echo "[dev-stack] Backend RPA pronto em segundo plano (logs: 'bun run backend:logs')."
  exit 0
fi

if [[ "$SHOW_LOGS" == true ]]; then
  docker compose -f "$COMPOSE_FILE" logs -f --tail=20 > >(sed -u 's/^/[rpa] /') 2>&1 &
  LOGS_PID=$!
else
  echo "[dev-stack] Backend RPA ativo em segundo plano (use 'bun run backend:logs' em outro terminal para ver os logs)."
fi

cd "$ROOT_DIR"
PACKAGER_HOST="${REACT_NATIVE_PACKAGER_HOSTNAME:-$(tailscale ip -4 2>/dev/null || true)}"
if [[ -n "$PACKAGER_HOST" ]]; then
  export REACT_NATIVE_PACKAGER_HOSTNAME="$PACKAGER_HOST"
  echo "[dev-stack] Iniciando Expo Metro (hostname: $PACKAGER_HOST)..."
else
  echo "[dev-stack] Iniciando Expo Metro (detecção automática de rede)..."
fi

EXPO_BIN="$ROOT_DIR/node_modules/.bin/expo"
EXPO_ARGS=(start)
if [[ "$CLEAN_METRO" == true ]]; then
  EXPO_ARGS+=(-c)
fi

if [[ "$SHOW_LOGS" == true || "$STOP_ON_EXIT" == true ]]; then
  "$EXPO_BIN" "${EXPO_ARGS[@]}"
else
  exec "$EXPO_BIN" "${EXPO_ARGS[@]}"
fi
