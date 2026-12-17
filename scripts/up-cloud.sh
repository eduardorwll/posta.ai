#!/usr/bin/env bash
# BYOS Nuvem: pergunta por escolha/texto, aplica migrations, publica Edge Functions, configura secrets,
# grava o .env do worker, sobe o rpa-worker no Docker, imprime dados manuais + QR Code e abre
# http://127.0.0.1:3333/pair quando possível. Idempotente: se já existe .env, reaproveita.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v docker >/dev/null 2>&1 || {
  echo "ERRO: Docker não encontrado." >&2
  exit 1
}
command -v supabase >/dev/null 2>&1 || {
  echo "ERRO: instale o Supabase CLI (https://supabase.com/docs/guides/cli) e rode 'supabase login'." >&2
  exit 1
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

# Lista (best effort) até 5 contas do projeto via Admin API: imprime "id|email" por linha.
list_cloud_users() { # $1=url $2=service_role
  command -v curl >/dev/null 2>&1 || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  local -a hdr=(-H "apikey: $2")
  [[ "$2" == sb_secret_* ]] || hdr+=(-H "Authorization: Bearer $2")
  curl -fsS --max-time 15 "${hdr[@]}" "${1%/}/auth/v1/admin/users?page=1&per_page=5" 2>/dev/null | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    for u in data.get("users", []):
        print("%s|%s" % (u.get("id", ""), u.get("email") or ""))
except Exception:
    pass
' 2>/dev/null || true
}

TS_IP=$(detect_tailscale_ip)
TS_DNS=$(detect_tailscale_dns)
LAN_IP=$(detect_lan_ip)
WORKER_PORT_DEFAULT="${WORKER_PORT:-3333}"
PLACEHOLDER_OWNER="00000000-0000-4000-8000-000000000000"
GEM=""
RESEND=""

if [[ ! -f .env ]]; then
  echo
  read -r -p "Project ref do Supabase (ex.: abcdefghijklmnop): " REF
  [[ "$REF" =~ ^[a-z0-9]{10,30}$ ]] || {
    echo "ERRO: project ref inválido." >&2
    exit 1
  }
  read -r -p "Chave ANON/publicável (Dashboard > Project Settings > API): " ANON
  read -r -s -p "SERVICE_ROLE (somente para o .env do worker, nunca vai ao app): " SRV
  echo
  [[ -n "$ANON" && -n "$SRV" ]] || {
    echo "ERRO: anon e service_role são obrigatórias." >&2
    exit 1
  }

  while [[ -z "$GEM" ]]; do
    read -r -s -p "GEMINI_API_KEY (obrigatória no modo nuvem): " GEM
    echo
    [[ -n "$GEM" ]] || echo "A chave Gemini não pode ficar vazia." >&2
  done
  read -r -s -p "RESEND_API_KEY (opcional, Enter para pular): " RESEND
  echo

  echo
  echo "Como o celular vai acessar o worker (RPA) deste computador?"
  opts=()
  values=()
  bind_hosts=()

  if [[ -n "$TS_DNS" ]]; then
    opts+=("Tailscale HTTPS (detectado): https://${TS_DNS}")
    values+=("https://${TS_DNS}")
    bind_hosts+=("127.0.0.1")
  elif [[ -n "$TS_IP" ]]; then
    opts+=("Tailscale IP detectado (${TS_IP}) — informar URL HTTPS do Tailscale Serve")
    values+=("TS_MANUAL:")
    bind_hosts+=("127.0.0.1")
  else
    opts+=("Tailscale (não detectado automaticamente — informar URL HTTPS)")
    values+=("TS_MANUAL:")
    bind_hosts+=("127.0.0.1")
  fi

  if [[ -n "$LAN_IP" ]]; then
    opts+=("Rede local / Wi-Fi (LAN detectada): http://${LAN_IP}:${WORKER_PORT_DEFAULT}")
    values+=("http://${LAN_IP}:${WORKER_PORT_DEFAULT}")
    bind_hosts+=("0.0.0.0")
  else
    opts+=("Rede local / Wi-Fi (LAN — informar IP privado)")
    values+=("LAN_MANUAL:")
    bind_hosts+=("0.0.0.0")
  fi

  opts+=("Cabo USB / mesmo aparelho (localhost / 127.0.0.1 — requer adb reverse)")
  values+=("http://127.0.0.1:${WORKER_PORT_DEFAULT}")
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
  WURL=""

  case "$sel_val" in
  TS_MANUAL:*)
    while [[ -z "$WURL" ]]; do
      read -r -p "URL HTTPS do worker via Tailscale Serve (https://seu-host.ts.net): " raw_w
      [[ -n "$raw_w" ]] || {
        echo "Entrada obrigatória para Tailscale quando não detectado." >&2
        continue
      }
      [[ "$raw_w" == *"://"* ]] && WURL="${raw_w%/}" || WURL="https://${raw_w%/}"
    done
    ;;
  LAN_MANUAL:)
    while [[ -z "$WURL" ]]; do
      read -r -p "Digite o IPv4 privado da rede local (ex.: 192.168.0.10): " raw_lan
      if is_rfc1918_ip "$raw_lan"; then
        WURL="http://${raw_lan}:${WORKER_PORT_DEFAULT}"
      else
        echo "Informe um IPv4 privado válido (10.x, 172.16-31.x ou 192.168.x)." >&2
      fi
    done
    ;;
  *)
    WURL="$sel_val"
    ;;
  esac

  umask 077
  cat >.env <<EOF
POSTA_AI_SERVER_MODE=supabase_cloud
SUPABASE_URL=https://${REF}.supabase.co
SUPABASE_PUBLIC_URL=https://${REF}.supabase.co
SUPABASE_ANON_KEY=${ANON}
SUPABASE_SERVICE_ROLE_KEY=${SRV}
WORKER_BIND_HOST=${WORKER_BIND_HOST}
WORKER_PUBLIC_URL=${WURL}
POSTA_AI_OWNER_USER_ID=${PLACEHOLDER_OWNER}
ENABLE_OLX=true
ENABLE_JOB_POLLING=false
EOF
  echo ".env da nuvem gerado (chmod 600)."
else
  echo ".env existente encontrado; reaproveitando (apague-o para reconfigurar)."
fi

set -a
. ./.env
set +a

[[ "${POSTA_AI_SERVER_MODE:-}" == "supabase_cloud" ]] || {
  echo "ERRO: .env está em modo '${POSTA_AI_SERVER_MODE:-?}'. Rode scripts/down-local.sh e remova o .env para usar a nuvem." >&2
  exit 1
}
REF="${REF:-}"
if [[ -z "$REF" ]]; then
  REF="${SUPABASE_URL#https://}"
  REF="${REF%%.*}"
fi
[[ "$REF" =~ ^[a-z0-9]{10,30}$ ]] || {
  echo "ERRO: não foi possível obter o project ref a partir de SUPABASE_URL." >&2
  exit 1
}

echo
echo "Vinculando projeto Supabase (${REF})..."
supabase link --project-ref "$REF"
echo "Aplicando migrations..."
supabase db push
echo "Publicando Edge Functions..."
supabase functions deploy enriquecer-produto
supabase functions deploy send-email --no-verify-jwt

if [[ -n "$GEM" ]]; then
  supabase secrets set "GEMINI_API_KEY=$GEM"
fi
if [[ -n "$RESEND" ]]; then
  supabase secrets set "RESEND_API_KEY=$RESEND"
fi

# Busca automaticamente contas já cadastradas no projeto para preencher o dono do worker.
EXISTING_USERS=$(list_cloud_users "$SUPABASE_URL" "$SUPABASE_SERVICE_ROLE_KEY")
CURRENT_OWNER="${POSTA_AI_OWNER_USER_ID:-$PLACEHOLDER_OWNER}"
if [[ -n "${EXISTING_USERS//[[:space:]]/}" && ("$CURRENT_OWNER" == "$PLACEHOLDER_OWNER" || -z "$CURRENT_OWNER") ]]; then
  echo
  echo "Contas encontradas no Supabase (nuvem):"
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

DC=(docker compose -f docker-compose.yml)
echo
echo "Subindo rpa-worker (Docker)..."
"${DC[@]}" up -d --build

active_worker_port="${WORKER_PORT:-3333}"
echo "Aguardando o worker ficar saudável..."
healthy=""
for _ in $(seq 1 40); do
  if curl -fsS --max-time 3 "http://127.0.0.1:${active_worker_port}/health" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 2
done
[[ -n "$healthy" ]] || echo "Aviso: o worker ainda não respondeu em /health; confira: docker compose logs rpa-worker | tail -n 45" >&2

echo
echo "=== DADOS PARA INSERÇÃO MANUAL NO APP (ABA MANUAL -> NUVEM) ==="
echo "  Modo:            supabase_cloud (Nuvem)"
echo "  URL Supabase:    ${SUPABASE_PUBLIC_URL}"
echo "  Chave pública:  ${SUPABASE_ANON_KEY}"
echo "  URL Worker:      ${WORKER_PUBLIC_URL:-não definida}"
echo "=============================================================="
echo
echo "Para ver o QR Code no terminal: docker compose logs rpa-worker | tail -n 45"
echo "Página local com QR Code:      http://127.0.0.1:${active_worker_port}/pair (somente nesta máquina)"
echo "Para desligar o worker:        bash scripts/down-cloud.sh"
if [[ "${POSTA_AI_OWNER_USER_ID:-$PLACEHOLDER_OWNER}" == "$PLACEHOLDER_OWNER" ]]; then
  echo "Aviso: POSTA_AI_OWNER_USER_ID ainda está pendente (o worker adota o primeiro usuário cadastrado). Crie a conta no app, rode este script novamente ou atualize o .env e rode: docker compose up -d rpa-worker"
fi

open_pair_page_best_effort "$active_worker_port"
