#!/usr/bin/env bash
set -euo pipefail

# Valida UID/GID não-root de forma estrita (rejeita zeros à esquerda/octal, overflow 64-bit e nobody 65534).
parse_non_root_id() {
  local raw="${1:-}"
  local min_id="${2:-1000}"
  local fallback_id="${3:-1000}"
  local var_name="${4:-ID}"

  if [[ ! "$raw" =~ ^[1-9][0-9]{0,9}$ ]]; then
    echo "[entrypoint] Aviso: ${var_name}='${raw}' inválido; usando padrão ${fallback_id}." >&2
    printf '%s\n' "$fallback_id"
    return 0
  fi

  local parsed=$((10#$raw))
  if (( parsed < min_id || parsed == 65534 || parsed > 4294967294 )); then
    echo "[entrypoint] Aviso: ${var_name}='${raw}' fora do intervalo seguro; usando padrão ${fallback_id}." >&2
    printf '%s\n' "$fallback_id"
    return 0
  fi

  printf '%s\n' "$parsed"
}

TARGET_UID="$(parse_non_root_id "${WORKER_UID:-1000}" 1000 1000 "WORKER_UID")"
TARGET_GID="$(parse_non_root_id "${WORKER_GID:-1000}" 1 1000 "WORKER_GID")"

# Limpa locks/sockets X11 remanescentes de reinicializações e prepara diretórios privados.
mkdir -p /data/profiles /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99

PASSWD_HOME="$(getent passwd "$TARGET_UID" | cut -d: -f6 || true)"
if [[ -n "$PASSWD_HOME" && "$PASSWD_HOME" != "/" && "$PASSWD_HOME" != "/nonexistent" && "$PASSWD_HOME" != "/root" ]]; then
  TARGET_HOME="$PASSWD_HOME"
else
  TARGET_HOME="/tmp/worker-home"
fi

mkdir -p "$TARGET_HOME" "$TARGET_HOME/.config" "$TARGET_HOME/.cache" "$TARGET_HOME/.local/share"
chown -Rh "${TARGET_UID}:${TARGET_GID}" "$TARGET_HOME"
chmod 700 "$TARGET_HOME"

export HOME="$TARGET_HOME"
export XDG_CONFIG_HOME="$TARGET_HOME/.config"
export XDG_CACHE_HOME="$TARGET_HOME/.cache"
export XDG_DATA_HOME="$TARGET_HOME/.local/share"

if [[ -n "$(find /data/profiles \( ! -uid "$TARGET_UID" -o ! -gid "$TARGET_GID" \) -print -quit)" ]]; then
  chown -Rh "${TARGET_UID}:${TARGET_GID}" /data/profiles
fi
chmod 700 /data/profiles

exec setpriv --reuid="${TARGET_UID}" --regid="${TARGET_GID}" --clear-groups -- bash -c '
  set -euo pipefail
  Xvfb :99 -screen 0 430x900x24 -nolisten tcp &
  XVFB_PID=$!
  X11_READY=false
  for _ in $(seq 1 100); do
    if [[ -S /tmp/.X11-unix/X99 ]]; then
      X11_READY=true
      break
    fi
    if ! kill -0 "$XVFB_PID" 2>/dev/null; then
      echo "[entrypoint] Erro: Xvfb encerrou prematuramente antes de abrir :99." >&2
      exit 1
    fi
    sleep 0.1
  done
  if [[ "$X11_READY" != true ]]; then
    echo "[entrypoint] Erro: timeout aguardando socket /tmp/.X11-unix/X99 do Xvfb." >&2
    exit 1
  fi
  exec node --experimental-strip-types src/worker.ts
'
