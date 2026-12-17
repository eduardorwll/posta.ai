#!/usr/bin/env bash
# Desativa o worker (rpa-worker) do modo BYOS Nuvem. O projeto Supabase na nuvem NÃO é alterado.
# Por padrão preserva o .env e os perfis do worker (sessões em services/rpa-worker/profiles).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v docker >/dev/null 2>&1 || {
  echo "ERRO: Docker não encontrado." >&2
  exit 1
}

for arg in "$@"; do
  case "$arg" in
  -h | --help)
    cat <<'EOF'
Uso: bash scripts/down-cloud.sh

Para e remove o container do rpa-worker e a rede da stack em modo nuvem.
O projeto Supabase (banco, funções e secrets) continua intacto, assim como o .env
e os perfis do worker. Para religar: bash scripts/up-cloud.sh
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

echo "Desativando worker (modo nuvem)..."
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  docker compose -f docker-compose.yml down --remove-orphans
else
  # Sem .env o compose não resolve env_file; remove o container diretamente.
  docker rm -f posta-ai-rpa-worker >/dev/null 2>&1 || true
fi
echo "Worker parado (Supabase na nuvem e .env preservados)."
