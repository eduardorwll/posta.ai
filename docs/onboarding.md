# Guia de Onboarding & Runbook Operacional — posta.ai

## 1. Pré-requisitos
- **Bun:** `1.4.4` (`bun --version`)
- **Node.js:** `22+` (`node --version` com `--experimental-strip-types`)
- **Deno:** `2.x` (`deno --version`)
- **Docker + Docker Compose v2** (apenas para o Worker RPA local)
- **Tailscale** autenticado no PC Linux e no celular Android/iOS (para Metro e `tailscale serve`)
- **ADB / `scrcpy`** (opcional, para QA físico Android)

---

## 2. Setup em Máquina Limpa (5 Minutos)

1. **Instalar dependências do app e hooks Git:**
   ```bash
   bun install --frozen-lockfile
   ```
2. **Instalar dependências de checagem do Worker RPA (sem baixar Chromium no host):**
   ```bash
   npm ci --prefix services/rpa-worker --ignore-scripts
   ```
3. **Configurar variáveis de ambiente:**
   ```bash
   cp .env.example .env
   cp services/rpa-worker/.env.example services/rpa-worker/.env
   ```
   Preencha `EXPO_PUBLIC_SUPABASE_URL` e `EXPO_PUBLIC_SUPABASE_ANON_KEY` no `.env` raiz (e as credenciais `service_role` / `OWNER_USER_ID` / `TAILSCALE_SERVE_URL` em `services/rpa-worker/.env`).
   *(Opcional)* Defina `REACT_NATIVE_PACKAGER_HOSTNAME` caso não queira auto-detecção via `tailscale ip -4`.
4. **Rodar toda a bateria de qualidade local:**
   ```bash
   bun run verify:all
   ```
5. **Iniciar desenvolvimento:**
   - **Somente app (Expo Metro via Tailscale):** `bun start`
   - **Stack completa (Worker RPA Docker + Tailscale Serve + Expo Metro):** `bun run dev:all`

---

## 3. Verificação de Contrato & Quality Gates

Leia [`CONSTRAINTS.md`](../CONSTRAINTS.md) antes de modificar código. Os principais comandos são:

- `bun run verify:all`: executa `typecheck`, `lint`, `check:worker`, `check:functions`, `check:secrets` e `bun test`.
- `bun run test:coverage`: exibe cobertura por módulo.
- `bunx expo-doctor`: valida alinhamento das dependências ao Expo SDK 58 (`20/20`).
- `.husky/pre-commit`: roda automaticamente `lint-staged`, `typecheck`, `check:secrets` e `bun test` a cada commit.

---

## 4. Runbook Operacional & Emergência

### Aplicar Migrações e Verificar Isolamento RLS
```bash
bunx supabase db push --remote
```
Para provar isolamento multi-tenant (`produtos`, `canal_sessoes`, `worker_heartbeat`, `publicacao_jobs` e RPCs), execute o conteúdo de [`supabase/verify_isolation.sql`](../supabase/verify_isolation.sql) no **Supabase Dashboard → SQL Editor** (execução transacional com rollback automático ao final).

### Deploy e Rotação de Segredos das Edge Functions
```bash
bunx supabase secrets set \
  GEMINI_API_KEY="nova_chave" \
  RESEND_API_KEY="re_nova_chave" \
  RESEND_FROM_EMAIL="posta.ai <auth@seudominio.com>" \
  SEND_EMAIL_HOOK_SECRET="v1,whsec_..."

bunx supabase functions deploy enriquecer-produto --use-api
bunx supabase functions deploy send-email --no-verify-jwt --use-api
```

### Troubleshooting Rápido (Worker RPA / Tailscale)
1. Confirme que o container está saudável: `docker compose -f services/rpa-worker/docker-compose.yml ps` e `curl -fsS http://127.0.0.1:3333/health`.
2. Verifique o proxy privado Tailscale: `tailscale serve status`. Se ausente, rode:
   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:3333
   ```
3. Se houver erro de permissão em `./profiles` no host (por exemplo, vindo de uma versão antiga que usava `pwuser` `1001:1001`), rode `bun run backend:up` — o `dev-stack.sh` propaga `WORKER_UID`/`WORKER_GID` do usuário atual (padrão `1000:1000`) e migra a propriedade de `./profiles` automaticamente antes do rebuild. Além disso, o [`metro.config.js`](../metro.config.js) bloqueia `services/` e `supabase/` no bundler Metro.

### Rollback Rápido
- **Pré-auditoria/refatoração estrutural:** `git checkout backup/pre-audit-refactor`
- **Pré-Expo SDK 58:** `git checkout backup/pre-sdk58`
- **Pré-Refatoração Offline/Pastel:** `git checkout backup/pre-refactor-expo`

---

## Distribuição BYOS & Pareamento In-App (ADR-0006)

O APK público do `posta.ai` não contém chaves de servidor nem de IA embutidas. Na primeira abertura (ou em **Configurações → Conexão do Servidor**), conecte o app ao seu backend escaneando o QR Code do computador ou inserindo os dados manualmente.

### Modo 1 — Supabase Nuvem (Padrão Recomendado, 0 MB extras no PC)
1. Crie um projeto gratuito no Supabase e gere uma chave da API Gemini no Google AI Studio.
2. Na raiz do repositório, execute:

```bash
bash scripts/up-cloud.sh
```

O script aplica as migrations em `supabase/migrations/`, faz deploy de `enriquecer-produto` e `send-email`, registra `GEMINI_API_KEY` (e opcionalmente `RESEND_API_KEY`) como secrets no seu projeto , grava o `.env` do worker, sobe o RPA Worker em Docker e abre `http://127.0.0.1:3333/pair` com o QR Code.

3. Escaneie o **QR Code** da página aberta (ou do terminal: `docker compose logs rpa-worker`) usando o app.
4. Para desligar o worker: `bash scripts/down-cloud.sh` (o projeto Supabase não é afetado).

### Modo 2 — 100% Local com Docker Enxuto (Sem conta na nuvem)
1. Opcionalmente informe `GEMINI_API_KEY` no `.env` raiz caso queira enriquecimento com IA.
2. Execute:

```bash
bash scripts/up-local.sh
```

O script gera automaticamente `JWT_SECRET`, `ANON_KEY` e `SERVICE_ROLE_KEY` locais no primeiro boot, aplica as migrations e sobe o núcleo enxuto (PostgreSQL 16, GoTrue, PostgREST, Storage, Edge Runtime, Gateway e RPA Worker — sem Studio, Realtime, imgproxy ou Analytics).

3. Conecte o celular na mesma rede Wi-Fi ou Tailscale e escaneie o **QR Code** exibido ao final do startup.
