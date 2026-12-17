#!/usr/bin/env bash
# BYOS Local: detecta rede/Tailscale/usuário, pergunta por escolha/texto, sobe Supabase enxuto + worker,
# imprime dados manuais + QR Code e abre http://127.0.0.1:3333/pair quando possível.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v docker >/dev/null 2>&1 || {
  echo "ERRO: Docker não encontrado." >&2
  exit 1
}
command -v openssl >/dev/null 2>&1 || {
  echo "ERRO: openssl não encontrado." >&2
  exit 1
}

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

make_jwt() { # $1=role $2=secret
  local h p s
  h=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
  p=$(printf '{"role":"%s","iss":"supabase-local","iat":1700000000,"exp":4852000000}' "$1" | b64url)
  s=$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$2" -binary | b64url)
  printf '%s.%s.%s' "$h" "$p" "$s"
}

detect_tailscale_ip() {
  if ! command -v tailscale >/dev/null 2>&1; then
    return 0
  fi
  local ip
  ip=$(tailscale ip -4 2>/dev/null | head -n1 | tr -d '[:space:]' || true)
  if [[ -n "$ip" ]]; then
    printf '%s' "$ip"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    tailscale status --json 2>/dev/null | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    ips = (data.get("Self") or {}).get("TailscaleIPs") or []
    for x in ips:
        if "." in x:
            print(x)
            break
except Exception:
    pass
' 2>/dev/null || true
  fi
}

detect_tailscale_dns() {
  if ! command -v tailscale >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1; then
    return 0
  fi
  tailscale status --json 2>/dev/null | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    dns = ((data.get("Self") or {}).get("DNSName") or "").rstrip(".")
    if dns:
        print(dns)
except Exception:
    pass
' 2>/dev/null || true
}

detect_lan_ip() {
  local ip=""
  if command -v ip >/dev/null 2>&1; then
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || true)
  fi
  if [[ -z "$ip" ]]; then
    ip=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' | head -n1 || true)
  fi
  printf '%s' "$ip"
}

is_rfc1918_ip() {
  local host="$1"
  [[ "$host" =~ ^10\.([0-9]{1,3}\.){2}[0-9]{1,3}$ || "$host" =~ ^192\.168\.[0-9]{1,3}\.[0-9]{1,3}$ || "$host" =~ ^172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}$ ]]
}

prompt_choice() { # $1=prompt_text $2=default_idx $3=max_idx
  local prompt_text="$1" default_idx="$2" max_idx="$3" ans
  while true; do
    read -r -p "$prompt_text [$default_idx]: " ans
    ans="${ans:-$default_idx}"
    if [[ "$ans" =~ ^[1-9][0-9]*$ ]] && ((ans >= 1 && ans <= max_idx)); then
      printf '%s' "$ans"
      return 0
    fi
    echo "Digite um número entre 1 e ${max_idx}." >&2
  done
}

open_pair_page_best_effort() {
  local port="$1"
  local url="http://127.0.0.1:${port}/pair"
  local opener=""
  for cmd in xdg-open sensible-browser open wslview; do
    if command -v "$cmd" >/dev/null 2>&1; then
      opener="$cmd"
      break
    fi
  done
  if [[ -n "$opener" ]] && { [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" || "$opener" == "open" || "$opener" == "wslview" ]]; }; then
    "$opener" "$url" >/dev/null 2>&1 &
    echo "Tentando abrir ${url} via ${opener}..."
  fi
}

TS_IP=$(detect_tailscale_ip)
TS_DNS=$(detect_tailscale_dns)
LAN_IP=$(detect_lan_ip)
KONG_PORT_DEFAULT="${KONG_HTTP_PORT:-8000}"
WORKER_PORT_DEFAULT="${WORKER_PORT:-3333}"
PLACEHOLDER_OWNER="00000000-0000-4000-8000-000000000000"

if [[ ! -f .env ]]; then
  PG=$(openssl rand -hex 24)
  JWT=$(openssl rand -hex 32)
  ANON=$(make_jwt anon "$JWT")
  SRV=$(make_jwt service_role "$JWT")

  echo
  echo "Como o celular vai acessar este servidor local?"
  opts=()
  values=()
  bind_hosts=()

  if [[ -n "$TS_DNS" ]]; then
    opts+=("Tailscale HTTPS (detectado): https://${TS_DNS}")
    values+=("https://${TS_DNS}")
    bind_hosts+=("127.0.0.1")
  elif [[ -n "$TS_IP" ]]; then
    opts+=("Tailscale IP detectado (${TS_IP}) — informe URL/domínio ou use LAN")
    values+=("TS_MANUAL:${TS_IP}")
    bind_hosts+=("127.0.0.1")
  else
    opts+=("Tailscale (não detectado automaticamente — informar IP/domínio)")
    values+=("TS_MANUAL:")
    bind_hosts+=("127.0.0.1")
  fi

  if [[ -n "$LAN_IP" ]]; then
    opts+=("Rede local / Wi-Fi (LAN detectada): http://${LAN_IP}:${KONG_PORT_DEFAULT}")
    values+=("http://${LAN_IP}:${KONG_PORT_DEFAULT}")
    bind_hosts+=("0.0.0.0")
  else
    opts+=("Rede local / Wi-Fi (LAN — informar IP privado)")
    values+=("LAN_MANUAL:")
    bind_hosts+=("0.0.0.0")
  fi

  opts+=("Cabo USB / mesmo aparelho (localhost / 127.0.0.1 — requer adb reverse)")
  values+=("http://127.0.0.1:${KONG_PORT_DEFAULT}")
  bind_hosts+=("127.0.0.1")

  default_choice=1
  if [[ -z "$TS_DNS" && -z "$TS_IP" && -n "$LAN_IP" ]]; then
    default_choice=2
  elif [[ -z "$TS_DNS" && -z "$TS_IP" && -z "$LAN_IP" ]]; then
    default_choice=3
  fi

  for i in "${!opts[@]}"; do
    printf '  [%d] %s\n' "$((i + 1))" "${opts[$i]}"
  done

  choice=$(prompt_choice "Escolha uma opção" "$default_choice" "${#opts[@]}")
  sel_val="${values[$((choice - 1))]}"
  WORKER_BIND_HOST="${bind_hosts[$((choice - 1))]}"
  PUB=""
  WURL=""

  case "$sel_val" in
  TS_MANUAL:*)
    hint_ip="${sel_val#TS_MANUAL:}"
    while [[ -z "$PUB" ]]; do
      if [[ -n "$hint_ip" ]]; then
        echo "IP Tailscale detectado: ${hint_ip}. Se usar Tailscale Serve, informe https://seu-host.ts.net (ou deixe vazio para usar http://${hint_ip}:${KONG_PORT_DEFAULT} apenas se o app aceitar):"
        read -r -p "URL/host Tailscale para o Supabase: " raw_ts
        if [[ -z "$raw_ts" ]]; then
          PUB="http://${hint_ip}:${KONG_PORT_DEFAULT}"
        else
          [[ "$raw_ts" == *"://"* ]] && PUB="${raw_ts%/}" || PUB="https://${raw_ts%/}"
        fi
      else
        read -r -p "Digite o IP Tailscale (100.x.y.z) ou domínio (https://...ts.net): " raw_ts
        [[ -n "$raw_ts" ]] || {
          echo "Entrada obrigatória para Tailscale quando não detectado."
          continue
        }
        [[ "$raw_ts" == *"://"* ]] && PUB="${raw_ts%/}" || PUB="https://${raw_ts%/}"
      fi
    done
    read -r -p "URL HTTPS do worker via Tailscale Serve (opcional, Enter para pular): " raw_w
    if [[ -n "$raw_w" ]]; then
      [[ "$raw_w" == *"://"* ]] && WURL="${raw_w%/}" || WURL="https://${raw_w%/}"
    fi
    ;;
  LAN_MANUAL:)
    while [[ -z "$PUB" ]]; do
      read -r -p "Digite o IPv4 privado da rede local (ex.: 192.168.0.10): " raw_lan
      if is_rfc1918_ip "$raw_lan"; then
        PUB="http://${raw_lan}:${KONG_PORT_DEFAULT}"
        WURL="http://${raw_lan}:${WORKER_PORT_DEFAULT}"
      else
        echo "Informe um IPv4 privado válido (10.x, 172.16-31.x ou 192.168.x)." >&2
      fi
    done
    ;;
  http://127.0.0.1:*)
    PUB="$sel_val"
    WURL="http://127.0.0.1:${WORKER_PORT_DEFAULT}"
    ;;
  http://*)
    PUB="$sel_val"
    lan_host="${PUB#http://}"
    lan_host="${lan_host%%:*}"
    WURL="http://${lan_host}:${WORKER_PORT_DEFAULT}"
    ;;
  https://*)
    PUB="$sel_val"
    read -r -p "URL HTTPS do worker via Tailscale Serve (opcional, Enter para pular): " raw_w
    if [[ -n "$raw_w" ]]; then
      [[ "$raw_w" == *"://"* ]] && WURL="${raw_w%/}" || WURL="https://${raw_w%/}"
    fi
    ;;
  esac

  echo
  echo "Deseja configurar GEMINI_API_KEY agora para enriquecimento com IA?"
  echo "  [1] Sim, digitar chave"
  echo "  [2] Não, pular por enquanto"
  gem_choice=$(prompt_choice "Escolha uma opção" "2" "2")
  GEM=""
  if [[ "$gem_choice" == "1" ]]; then
    while [[ -z "$GEM" ]]; do
      read -r -s -p "Digite a GEMINI_API_KEY: " GEM
      echo
      [[ -n "$GEM" ]] || echo "Chave vazia; digite a chave ou escolha [2] na próxima execução." >&2
    done
  fi

  umask 077
  cat >.env <<EOF
POSTA_AI_SERVER_MODE=supabase_local
POSTGRES_PASSWORD=${PG}
JWT_SECRET=${JWT}
SUPABASE_ANON_KEY=${ANON}
SUPABASE_SERVICE_ROLE_KEY=${SRV}
SUPABASE_URL=http://kong:8000
SUPABASE_PUBLIC_URL=${PUB}
WORKER_BIND_HOST=${WORKER_BIND_HOST}
WORKER_PUBLIC_URL=${WURL}
POSTA_AI_OWNER_USER_ID=${PLACEHOLDER_OWNER}
GEMINI_API_KEY=${GEM}
ENABLE_OLX=true
ENABLE_JOB_POLLING=false
EOF
  echo ".env local gerado (chmod 600)."
fi

set -a
. ./.env
set +a
DC=(docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml)

"${DC[@]}" up -d db
echo "Aguardando PostgreSQL local ficar pronto..."
psql_exec() { "${DC[@]}" exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
for _ in $(seq 1 60); do
  if psql_exec -qAc "select 1" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

# Garante senhas dos roles internos mesmo quando o volume do Postgres já existia.
psql_exec \
  -v pgpass="${POSTGRES_PASSWORD}" \
  -f /docker-entrypoint-initdb.d/init-scripts/99-roles.sql >/dev/null

"${DC[@]}" up -d auth rest storage
echo "Aguardando schemas auth/storage (criados pelos serviços no boot)..."
ok=""
for _ in $(seq 1 60); do
  ok=$(psql_exec -tAc "select (to_regclass('auth.users') is not null and to_regprocedure('auth.uid()') is not null and to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null and exists (select 1 from information_schema.columns where table_schema='storage' and table_name='buckets' and column_name='public'))" 2>/dev/null || true)
  [[ "${ok//[[:space:]]/}" == "t" ]] && break
  sleep 3
done
[[ "${ok//[[:space:]]/}" == "t" ]] || {
  echo "ERRO: auth/storage não inicializaram." >&2
  exit 1
}

psql_exec -qc "create table if not exists public._posta_local_migrations (name text primary key, applied_at timestamptz not null default now())"
for f in supabase/migrations/*.sql; do
  name=$(basename "$f")
  done_flag=$(psql_exec -tAc "select 1 from public._posta_local_migrations where name='${name}'")
  if [[ -z "${done_flag//[[:space:]]/}" ]]; then
    echo "Aplicando ${name}"
    psql_exec -1 -q <"$f"
    psql_exec -qc "insert into public._posta_local_migrations(name) values ('${name}')"
  fi
done

# Busca automaticamente usuários já cadastrados no banco local para preencher o dono do worker.
EXISTING_USERS=$(psql_exec -tA -F '|' -c "select id, email from auth.users order by created_at asc limit 5" 2>/dev/null || true)
CURRENT_OWNER="${POSTA_AI_OWNER_USER_ID:-$PLACEHOLDER_OWNER}"
if [[ -n "${EXISTING_USERS//[[:space:]]/}" && ("$CURRENT_OWNER" == "$PLACEHOLDER_OWNER" || -z "$CURRENT_OWNER") ]]; then
  echo
  echo "Contas encontradas no Supabase local:"
  u_ids=()
  u_idx=0
  while IFS='|' read -r uid uemail; do
    [[ -n "$uid" ]] || continue
    u_idx=$((u_idx + 1))
    u_ids+=("$uid")
    printf '  [%d] %s (%s)\n' "$u_idx" "${uemail:-sem e-mail}" "$uid"
  done <<<"$EXISTING_USERS"
  opt_manual=$((u_idx + 1))
  opt_skip=$((u_idx + 2))
  printf '  [%d] Digitar outro UUID manualmente\n' "$opt_manual"
  printf '  [%d] Deixar pendente por enquanto\n' "$opt_skip"

  owner_choice=$(prompt_choice "Quem será o dono do worker (POSTA_AI_OWNER_USER_ID)" "1" "$opt_skip")
  chosen_owner=""
  if ((owner_choice >= 1 && owner_choice <= u_idx)); then
    chosen_owner="${u_ids[$((owner_choice - 1))]}"
  elif ((owner_choice == opt_manual)); then
    read -r -p "Digite o UUID do usuário: " chosen_owner
  fi

  if [[ -n "$chosen_owner" ]]; then
    if grep -q '^POSTA_AI_OWNER_USER_ID=' .env; then
      sed -i "s|^POSTA_AI_OWNER_USER_ID=.*|POSTA_AI_OWNER_USER_ID=${chosen_owner}|" .env
    else
      printf '\nPOSTA_AI_OWNER_USER_ID=%s\n' "$chosen_owner" >>.env
    fi
    POSTA_AI_OWNER_USER_ID="$chosen_owner"
    echo "POSTA_AI_OWNER_USER_ID atualizado no .env."
  fi
fi

"${DC[@]}" up -d --build

active_worker_port="${WORKER_PORT:-3333}"
echo
echo "=== DADOS PARA INSERÇÃO MANUAL NO APP (ABA MANUAL -> LOCAL) ==="
echo "  Modo:            supabase_local (Local)"
echo "  URL Supabase:    ${SUPABASE_PUBLIC_URL}"
echo "  Chave pública:  ${SUPABASE_ANON_KEY}"
echo "  URL Worker:      ${WORKER_PUBLIC_URL:-não definida}"
echo "=============================================================="
echo
echo "Para ver o QR Code no terminal: docker compose logs rpa-worker | tail -n 45"
echo "Página local com QR Code:      http://127.0.0.1:${active_worker_port}/pair (somente nesta máquina)"
echo "Para consultar UUIDs no banco: docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml exec -T db psql -U postgres -d postgres -c \"select id, email from auth.users;\""
if [[ "${POSTA_AI_OWNER_USER_ID:-$PLACEHOLDER_OWNER}" == "$PLACEHOLDER_OWNER" ]]; then
  echo "Aviso: POSTA_AI_OWNER_USER_ID ainda está pendente. Crie a conta no app, rode este script novamente ou atualize o .env e rode: docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml up -d rpa-worker"
fi

open_pair_page_best_effort "$active_worker_port"
