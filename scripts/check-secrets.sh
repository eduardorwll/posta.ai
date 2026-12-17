#!/usr/bin/env bash
set -euo pipefail

# Verifica arquivos rastreados ou em stage para evitar vazamento de segredos e artefatos locais.
mapfile -t FILES < <(git ls-files --cached --others --exclude-standard)

BAD_TRACKED=$(git ls-files '.env' '.env.*' 'services/rpa-worker/.env' 'services/rpa-worker/profiles/*' | grep -vE '^\.env\.example$|^services/rpa-worker/\.env\.example$' || true)
if [[ -n "$BAD_TRACKED" ]]; then
  echo "[check:secrets] ERRO: Arquivo sensível rastreado no Git:" >&2
  echo "$BAD_TRACKED" >&2
  exit 1
fi

PATTERN='(sk_live_[A-Za-z0-9]{16,}|re_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|SERVICE_ROLE_KEY=eyJ|sb_secret_[A-Za-z0-9_-]{16,}|-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----)'

MATCHES=""
for f in "${FILES[@]}"; do
  [[ -f "$f" ]] || continue
  case "$f" in
    .env|.env.*|services/rpa-worker/.env|services/rpa-worker/profiles/*)
      continue
      ;;
    .env.example|services/rpa-worker/.env.example|CONSTRAINTS.md|docs/*|tests/*|services/rpa-worker/tests/*|scripts/check-secrets.sh)
      continue
      ;;
  esac
  if hit=$(grep -nE "$PATTERN" "$f" 2>/dev/null || true); then
    if [[ -n "$hit" ]]; then
      MATCHES+="${f}:${hit}"$'\n'
    fi
  fi
done

if [[ -n "$MATCHES" ]]; then
  echo "[check:secrets] ERRO: Padrão de segredo detectado no código:" >&2
  echo "$MATCHES" >&2
  exit 1
fi

# app.json não pode embutir credenciais de backend/IA (APK genérico — ADR-0006).
if [[ -f app.json ]] && grep -nEi '(SUPABASE_(URL|ANON_KEY)|SERVICE_ROLE|GEMINI_API_KEY|RESEND_API_KEY|sb_secret_|sb_publishable_|[a-z0-9]{20}\.supabase\.co|eyJ[A-Za-z0-9_-]{20,}\.)' app.json >/dev/null; then
  echo "[check:secrets] ERRO: app.json expõe credencial/URL de backend ou IA (APK deve ser genérico)." >&2
  exit 1
fi

echo "[check:secrets] OK — nenhum segredo ou arquivo sensível exposto."
