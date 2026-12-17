#!/usr/bin/env bash
# Desativa toda a stack local (Supabase enxuto + rpa-worker), preservando volumes por padrão.
# Use --volumes (-v) para remover também os volumes de banco e storage.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v docker >/dev/null 2>&1 || {
  echo "ERRO: Docker não encontrado." >&2
  exit 1
}

REMOVE_VOLUMES=false
for arg in "$@"; do
  case "$arg" in
  -v | --volumes)
    REMOVE_VOLUMES=true
    ;;
  -h | --help)
    cat <<'EOF'
Uso: bash scripts/down-local.sh [--volumes|-v]

Para e remove os containers e a rede da stack local (Supabase + rpa-worker).
Por padrão preserva os volumes (banco e storage).

Opções:
  -v, --volumes   Remove também os volumes locais (apaga dados do banco e storage)
  -h, --help      Mostra esta ajuda
EOF
    exit 0
    ;;
  *)
    echo "ERRO: opção desconhecida: $arg" >&2
    echo "Use --help para ver as opções." >&2
    exit 1
    ;;
  esac
done

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
else
  # Fallback para permitir `docker compose down` mesmo sem .env.
  export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-down-placeholder}"
  export JWT_SECRET="${JWT_SECRET:-down-placeholder}"
fi

DC=(docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml)

echo "Desativando backend local (Supabase + rpa-worker)..."
if [[ "$REMOVE_VOLUMES" == true ]]; then
  "${DC[@]}" down --remove-orphans --volumes
  echo "Stack local parada e volumes removidos."
else
  "${DC[@]}" down --remove-orphans
  echo "Stack local parada (volumes preservados; use --volumes para apagar dados)."
fi
