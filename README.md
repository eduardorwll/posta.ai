# 📱 posta.ai (v2.0)

Hub mobile C2C **offline-first** para vendedores pessoa física e brechós catalogarem peças com fotos, enriquecerem anúncios e precificação com IA (Gemini 3.5 Flash-Lite) e prepararem publicação multicanal.

## 🗺️ Roadmap de Evolução

1. **Etapa 1:** Blindagem de Isolamento Local & Verificação RLS — **Concluída**
2. **Etapa 2:** Pipeline de IA Multimodal de Custo Zero (Gemini 3.5 Flash-Lite) — **Concluída**
3. **Etapa 3:** Motor de Precificação C2C & `MarketPriceGauge` — **Concluída**
4. **Etapa 4:** Human-in-the-Loop, Revisão & Aprovação (`aguardando_aprovacao -> pronto`) — **Concluída**
5. **Etapa 5:** Worker RPA Docker/Tailscale + Coleta Dinâmica de Sessão — **Infra & Hardening Concluídos** *(próximo passo: publicadores RPA Enjoei + Facebook Marketplace e OLX opcional na Task R23)*

---

## ⚡ Principais Recursos (v2.0)

- **Offline-First Real com SQLite WAL + Controle de Rede (Wi-Fi / 4G):**
  - Cadastro, edição e exclusão instantâneos no SQLite local (`expo-sqlite` em modo WAL) com fila persistente de fotos em `Paths.document/media_queue/{media_uuid}.jpg` (imune à limpeza do `cacheDir` no Android).
  - **4 políticas de rede configuráveis** em Configurações: **Híbrido** *(padrão: metadados no Wi-Fi/4G, fotos aguardam Wi-Fi não-medido com trava de IA até 100% das fotos enviadas)*, **Somente Wi-Fi**, **Wi-Fi e Dados Móveis** e **Manual**.
  - **Painel de Diagnóstico da Fila (`SyncQueueSheet`):** exibe cada item/foto pendente, erros exatos, *Sincronizar Agora* e override *Forçar Upload no 4G/5G*.
- **Design System Botânico Pastel (WCAG AA/AAA Automatizado):**
  - Stack Expo SDK 58 limpa (sem Gluestack UI v5 e sem NativeWind v5 RC) com **7 primitivos compostos acessíveis** em `src/components/ui/` (`Surface`, `AppButton`, `AppInput`, `Badge`, `Chip`, `ErrorBanner`, `AppSwitch`), alvos $\ge 48\times48\text{dp}$, tema Claro/Escuro/Automático e teste automatizado de contraste (`tests/theme-contrast.test.ts`).
  - Catálogo virtualizado com `@shopify/flash-list` (grade responsiva 1/2/3 colunas), filtros rápidos, press springs Reanimated 4 e suporte a *Reduzir Animações*.
- **IA Multimodal + Inteligência de Mercado (Etapas 2–4):**
  - Edge Function `enriquecer-produto` (Gemini 3.5 Flash-Lite, rate limiter global 5/min, trava `422` sem fotos, allowlist anti-SSRF em streaming e isolamento `systemInstruction` anti-LLM01) gerando título, descrições, faixa de preço C2C e preço sugerido determinístico por condição.
  - Componente `MarketPriceGauge` com zonas de competitividade e botão 1-toque *Adotar Preço Sugerido* + aprovação explícita *Aprovar para Publicação*.
- **Blindagem de Sessão, Rede & Logout Seguro:**
  - Sessão Supabase protegida com `expo-secure-store` via `src/lib/secureAuthStorage.ts` (chunking UTF-8 $\le 1800\text{B}$, migração transparente do `AsyncStorage` legado e guarda SSR Web).
  - `src/lib/defensiveFetch.ts` com timeouts explícitos (`15s`/`45s`) e detecção de **Portal Cativo mesmo em HTTP 200 HTML**.
  - Expiração involuntária de sessão preserva dados offline para re-login; logout explícito alerta sobre pendências e executa purga completa (`AbortController` → `expo-image` cache → `CookieBridge` WebView cookies → `media_queue/` → SQLite `wal_checkpoint(TRUNCATE); VACUUM;` → Zustand).
- **Coleta In-App de Sessões & Worker RPA via Tailscale (`modules/cookie-bridge/` + `services/rpa-worker/`):**
  - Coleta nativa no celular via popup modal `react-native-webview` + módulo local `CookieBridge` (lê `HttpOnly` em Android/iOS via Development Build `com.postaai.app`), com envio direto via Tailscale HTTPS (`POST /sessions/import-cookies`), validação em staging isolado e perfis persistentes isolados por `(user_id, canal)` na máquina Linux (zero cookies crus na nuvem, zero noVNC). FSMs explícitas eliminam estados órfãos ao abrir Configurações.

---

## 📚 Documentação & Governança

- [`CONSTRAINTS.md`](CONSTRAINTS.md) — Contrato de qualidade, ratchets de cobertura e triagem do `bun audit`
- [`docs/onboarding.md`](docs/onboarding.md) — Setup em máquina limpa, deploy/rotação de segredos e runbook
- [`docs/api-contracts.md`](docs/api-contracts.md) — Contratos HTTP/WS das Edge Functions, Worker RPA e RPCs SQL
- [`docs/adr/`](docs/adr/) — Decisões arquiteturais (ADR-0001 a ADR-0005)

---

## ⚙️ Configuração do Supabase

1. Aplique as migrações versionadas em `supabase/migrations/`:
   ```bash
   bunx supabase db push --remote
   ```
2. Faça o deploy das Edge Functions (`enriquecer-produto` + Auth Hook `send-email` via Resend):
   ```bash
   bunx supabase secrets set GEMINI_API_KEY=sua-chave-do-google-ai-studio RESEND_API_KEY=re_sua_chave
   bunx supabase functions deploy enriquecer-produto --use-api
   bunx supabase functions deploy send-email --no-verify-jwt --use-api
   ```
   *(No Dashboard: **Authentication → Auth Hooks → Send Email → HTTPS**, aponte para `https://<project-ref>.supabase.co/functions/v1/send-email`, gere o segredo e salve com `bunx supabase secrets set SEND_EMAIL_HOOK_SECRET=v1,whsec_...`.)*
3. Execute `supabase/verify_isolation.sql` no SQL Editor para validar os **14 testes adversariais** de RLS (`produtos`, `canal_sessoes`, `worker_heartbeat`, `publicacao_jobs` e RPC `claim_next_publication_job`).
4. Crie `.env` a partir de `.env.example` e `services/rpa-worker/.env` a partir de `services/rpa-worker/.env.example`.

---

## 🚀 Desenvolvimento & Testes (PC Linux + Android)

```bash
bun install --frozen-lockfile
npm ci --prefix services/rpa-worker --ignore-scripts
bun run verify:all    # typecheck + lint (app e worker) + check:worker + check:functions + check:secrets + bun test
bun run test:coverage # relatório de cobertura por arquivo/camada
bunx expo-doctor      # alinhamento Expo SDK 58 (20/20)
bun start             # Expo Metro vinculado ao IP Tailscale (sem fallback hardcoded)
bun run dev:all       # Sobe backend RPA (Docker + Tailscale) e Expo Metro em paralelo
```

### Testes E2E & Simulação de Rede no Android pelo PC
```bash
# Espelhar celular físico em 60/120 FPS
scrcpy

# Simular alternância de rede via ADB (testar política Híbrido / Somente Wi-Fi)
adb shell svc wifi disable && adb shell svc data enable   # Força 4G/5G
adb shell svc wifi enable                                 # Restaura Wi-Fi (dispara upload)
adb shell svc wifi disable && adb shell svc data disable  # Modo 100% offline

# Rodar fluxos E2E declarativos com Maestro
maestro test .maestro/
```

Para subir o Worker RPA Docker + Tailscale nesta máquina, consulte [`services/rpa-worker/README.md`](services/rpa-worker/README.md).

---

## Deploy & Conexão do App (BYOS: Nuvem ou Local Docker)

O APK distribuído do **posta.ai** é genérico e não traz chaves de servidor nem de IA embutidas. Escolha o modo que melhor atende sua máquina:

| Modo | O que roda no seu PC (Docker) | Conta Supabase | Ideal para |
| :--- | :--- | :---: | :--- |
| **Supabase Nuvem (Padrão)** | Apenas `rpa-worker` | Sim (plano grátis) | Menor uso de RAM no PC e sincronização fora de casa |
| **Local Docker Enxuto** | Postgres + GoTrue + PostgREST + Storage + Edge Runtime + `rpa-worker` | Não | Uso 100% self-hosted na rede local / Tailscale |

### Início Rápido em 3 Passos
1. **Configure o backend:**
   - Modo Nuvem: `bash scripts/setup-byos-cloud.sh && docker compose up -d`
   - Modo Local: `bash scripts/up-local.sh` (para desativar depois: `bash scripts/down-local.sh`)
2. **Obtenha o QR Code de pareamento:** visualize no terminal (`docker compose logs rpa-worker`) ou acesse `http://127.0.0.1:3333/pair` no computador.
3. **Conecte o celular:** abra o app `posta.ai` → **Escanear QR Code** (ou preencha na aba **Inserção Manual**) → confirme após o teste de conexão.

Detalhes arquiteturais em [`docs/adr/0006-byos-apk-generico-e-pareamento-qr.md`](docs/adr/0006-byos-apk-generico-e-pareamento-qr.md) e [`docs/onboarding.md`](docs/onboarding.md).
