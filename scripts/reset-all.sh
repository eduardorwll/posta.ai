#!/usr/bin/env bash
# Reset total do setup BYOS (Nuvem + Local): remove containers, volumes, redes, imagens, .env,
# perfis do worker e o vínculo do Supabase CLI. NÃO altera o projeto Supabase na nuvem
# (banco, funções e secrets continuam lá). Depois, rode scripts/up-cloud.sh ou scripts/up-local.sh.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ASSUME_YES=false
KEEP_PROFILES=false
for arg in "$@"; do
  case "$arg" in
  -y | --yes)
    ASSUME_YES=true
    ;;
  --keep-profiles)
    KEEP_PROFILES=true
    ;;
  -h | --help)
    cat <<'EOF'
Uso: bash scripts/reset-all.sh [--yes|-y] [--keep-profiles]

Apaga tudo que os modos Nuvem e Local criaram nesta máquina:
  - containers e rede (rpa-worker, db, auth, rest, storage, functions, kong)
  - volumes do banco e do storage locais (dados do Supabase local)
  - imagens (build do rpa-worker e imagens do Supabase local)
  - o arquivo .env
  - os perfis/sessões do worker (services/rpa-worker/profiles)
  - o vínculo do Supabase CLI (supabase/.temp)

Não mexe no projeto Supabase da nuvem.

Opções:
  -y, --yes          Não pede confirmação
      --keep-profiles Mantém os perfis/sessões do worker
  -h, --help         Mostra esta ajuda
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

command -v docker >/dev/null 2>&1 || {
  echo "ERRO: Docker não encontrado." >&2
  exit 1
}

echo "Isto vai APAGAR nesta máquina:"
echo "  - containers, rede, volumes (dados do Supabase local) e imagens do posta.ai"
echo "  - o arquivo .env"
[[ "$KEEP_PROFILES" == true ]] || echo "  - perfis/sessões do worker (services/rpa-worker/profiles)"
echo "  - o vínculo do Supabase CLI (supabase/.temp)"
echo "O projeto Supabase na nuvem NÃO é alterado."
if [[ "$ASSUME_YES" != true ]]; then
  read -r -p "Digite 'resetar' para confirmar: " ans
  [[ "$ans" == "resetar" ]] || {
    echo "Abortado."
    exit 1
  }
fi

CREATED_TMP_ENV=false
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
else
  # O compose exige o env_file; cria um vazio só para conseguir derrubar tudo.
  : >.env
  CREATED_TMP_ENV=true
fi
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-reset-placeholder}"
export JWT_SECRET="${JWT_SECRET:-reset-placeholder}"

echo
echo "Removendo containers, volumes e imagens (modo local, inclui o worker do modo nuvem)..."
docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml \
  down --remove-orphans --volumes --rmi all 2>&1 || true
echo "Removendo stack do modo nuvem (se sobrou algo)..."
docker compose -f docker-compose.yml down --remove-orphans --volumes --rmi all 2>&1 || true

# Fallback por nome, caso o compose tenha falhado ou o projeto tenha outro nome.
CONTAINERS=(posta-ai-rpa-worker posta-ai-db posta-ai-auth posta-ai-rest posta-ai-storage posta-ai-functions posta-ai-kong)
for c in "${CONTAINERS[@]}"; do
  docker rm -f "$c" >/dev/null 2>&1 || true
done
for v in $(docker volume ls -q 2>/dev/null | grep -E '(^|_)posta-(db|storage)-data$' || true); do
  docker volume rm -f "$v" >/dev/null 2>&1 || true
done
for n in $(docker network ls --format '{{.Name}}' 2>/dev/null | grep -E '^posta' || true); do
  docker network rm "$n" >/dev/null 2>&1 || true
done
IMAGES=(
  supabase/postgres:15.8.1.060
  supabase/gotrue:v2.174.0
  postgrest/postgrest:v12.2.12
  supabase/storage-api:v1.25.7
  supabase/edge-runtime:v1.67.4
  kong:2.8.1
)
for img in "${IMAGES[@]}"; do
  docker rmi -f "$img" >/dev/null 2>&1 || true
done
for img in $(docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -E '(^|/)[^/]*rpa-worker[^/]*:' || true); do
  docker rmi -f "$img" >/dev/null 2>&1 || true
done

if [[ "$KEEP_PROFILES" != true && -d services/rpa-worker/profiles ]]; then
  echo "Apagando perfis do worker..."
  if ! rm -rf services/rpa-worker/profiles 2>/dev/null; then
    # Arquivos criados pelo container podem pertencer a outro UID.
    if command -v sudo >/dev/null 2>&1; then
      sudo rm -rf services/rpa-worker/profiles || echo "Aviso: não consegui apagar services/rpa-worker/profiles; remova manualmente com sudo." >&2
    else
      echo "Aviso: não consegui apagar services/rpa-worker/profiles (permissão); remova manualmente com sudo." >&2
    fi
  fi
fi

rm -rf supabase/.temp
rm -f .env
[[ "$CREATED_TMP_ENV" == true ]] || echo ".env removido."

echo
echo "Reset concluído. Para recomeçar:"
echo "  Nuvem: supabase login && bash scripts/up-cloud.sh"
echo "  Local: bash scripts/up-local.sh"
