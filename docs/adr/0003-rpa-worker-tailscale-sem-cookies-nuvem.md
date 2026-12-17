# ADR-0003: Worker RPA Docker com Perfis Locais & Coleta Dinâmica via Tailscale Serve

- **Status:** Aceito *(mecanismo de coleta substituído pelo [ADR-0005](0005-coleta-cookies-in-app-webview-e-fsm-explicita.md) — removido noVNC; invariante Zero Cookies na Nuvem preservado)*
- **Data:** 2026-12-09 (revisado 2026-12-14)
- **Contexto / Escopo:** Worker RPA (`services/rpa-worker/`), Tailscale & Supabase (`20261201000000_rpa_jobs_queue.sql`)

## Contexto e Problema
Publicar em **Enjoei**, **Facebook Marketplace** e **OLX** exige sessões autenticadas sujeitas a 2FA/captcha/expiração, mas armazenar cookies de terceiros na nuvem cria risco severo de vazamento e invalidação por IP.

## Alternativas Consideradas
1. **Worker Docker Local (Patchright + Xvfb + noVNC) atrás de Tailscale Serve HTTPS (Escolhida):** perfis persistentes isolados em disco local (`chmod 700`), zero cookies no Supabase e coleta interativa sob demanda via `expo-web-browser`.
2. **Cookies salvos no Supabase / Playwright remoto em nuvem:** amplia superfície de ataque, quebra fingerprint residencial e exige expor endpoints públicos.

## Decisão & Invariantes
- **Zero cookies na nuvem:** `canal_sessoes` e `worker_heartbeat` registram apenas status/timestamps/URL Tailscale; perfis vivem em `./profiles/{user_id}/{canal}` no host Linux.
- **Superfície mínima:** apenas `127.0.0.1:3333` é vinculada no host (`docker-compose.yml` com `init: true`, `mem_limit: 2g`, `pids_limit: 256`, `no-new-privileges:true`), publicada privadamente via `tailscale serve`. Porta `6080` (noVNC) é estritamente interna atrás de proxy autenticado `/vnc/*`.
- **Handoff Seguro & CSP:** `POST /sessions/start` exige JWT do `POSTA_AI_OWNER_USER_ID`, faz fast-path (`already_authenticated`) quando cookies já são válidos, ou emite ticket efêmero de uso único (TTL 5 min) trocado em `/vnc/auth` por cookie `HttpOnly; SameSite=Lax; Secure` com `Content-Security-Policy` por nonce e `X-Content-Type-Options: nosniff`.
- **Concorrência & Execução Não-Root:** `InteractiveBrowserManager` aplica trava síncrona via `BrowserSessionState` (`sessionMachine.ts`), e `docker-entrypoint.sh` ajusta `/data/profiles` antes de dropar privilégios para `pwuser`.

## Consequências e Plano de Rollback
- **Positivas:** worker modularizado em 6 arquivos (`config`, `vncTemplates`, `vncProxy`, `interactiveBrowserManager`, `httpServer`, `worker`), tipado com `tsconfig.json` estrito e validado com `node --experimental-strip-types --check`.
- **Rollback:** `bun run backend:down` desativa o worker localmente sem afetar captura/catálogo/IA no app.
