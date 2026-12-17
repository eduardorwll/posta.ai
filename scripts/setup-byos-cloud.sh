#!/usr/bin/env bash
# BYOS Nuvem: aplica migrations, publica Edge Functions, configura secrets e grava .env do worker.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v supabase >/dev/null 2>&1 || { echo "ERRO: instale o Supabase CLI (https://supabase.com/docs/guides/cli)." >&2; exit 1; }

if [[ -f .env ]]; then
  read -r -p ".env já existe. Sobrescrever? [s/N] " ow
  [[ "${ow,,}" == "s" ]] || { echo "Abortado."; exit 1; }
fi

read -r -p "Project ref do Supabase (ex.: abcdefghijklmnop): " REF
[[ "$REF" =~ ^[a-z0-9]{10,30}$ ]] || { echo "ERRO: project ref inválido." >&2; exit 1; }
read -r -s -p "GEMINI_API_KEY: " GEMINI; echo
[[ -n "$GEMINI" ]] || { echo "ERRO: GEMINI_API_KEY obrigatória." >&2; exit 1; }
read -r -s -p "RESEND_API_KEY (opcional, Enter para pular): " RESEND; echo
read -r -p "Chave ANON/publicável (Dashboard > Project Settings > API): " ANON
read -r -s -p "SERVICE_ROLE (somente para o .env do worker, nunca vai ao app): " SRV; echo
read -r -p "UUID do usuário dono (POSTA_AI_OWNER_USER_ID): " OWNER
read -r -p "URL HTTPS do worker (Tailscale Serve, opcional): " WURL
[[ -n "$ANON" && -n "$SRV" && -n "$OWNER" ]] || { echo "ERRO: anon, service_role e owner são obrigatórios." >&2; exit 1; }

supabase link --project-ref "$REF"
supabase db push
supabase functions deploy enriquecer-produto
supabase functions deploy send-email --no-verify-jwt
supabase secrets set "GEMINI_API_KEY=$GEMINI"
[[ -z "$RESEND" ]] || supabase secrets set "RESEND_API_KEY=$RESEND"

umask 077
cat > .env <<EOF
POSTA_AI_SERVER_MODE=supabase_cloud
SUPABASE_URL=https://${REF}.supabase.co
SUPABASE_PUBLIC_URL=https://${REF}.supabase.co
SUPABASE_ANON_KEY=${ANON}
SUPABASE_SERVICE_ROLE_KEY=${SRV}
POSTA_AI_OWNER_USER_ID=${OWNER}
WORKER_PUBLIC_URL=${WURL}
ENABLE_OLX=true
ENABLE_JOB_POLLING=false
EOF
echo "OK. Suba o worker: docker compose up -d && docker compose logs -f rpa-worker (QR de pareamento no boot)."
