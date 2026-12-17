# ADR-0006: Distribuição BYOS (Supabase Nuvem ou Docker Local Enxuto), APK Genérico e Pareamento In-App

- **Status:** Aceito
- **Data:** 2026-12-16
- **Contexto / Escopo:** Build Mobile (`src/lib/`, `src/domain/`, `src/store/`, `src/app/`, `src/components/`), RPA Worker (`services/rpa-worker/`) e Deploy Docker (raiz)

## Contexto e Problema
1. O APK anterior lia `EXPO_PUBLIC_SUPABASE_URL` e `EXPO_PUBLIC_SUPABASE_ANON_KEY` em tempo de build, impedindo distribuição pública segura sem expor o backend Supabase do mantenedor ou permitir consumo indevido da cota de IA (`enriquecer-produto`).
2. Configurar manualmente URLs de Supabase, chave anônima e endpoint Tailscale/LAN do `rpa-worker` gerava atrito no onboarding.
3. A stack completa padrão do Supabase self-hosted (11+ containers com Studio, Realtime, imgproxy e Analytics) exige memória elevada em máquinas pessoais, enquanto reescrever Auth, RLS, Storage e Edge Functions localmente duplicaria a superfície de ataque e descartaria o endurecimento já validado na ADR-0002 e na ADR-0004.

## Alternativas Consideradas
1. **BYOS (Supabase Cloud gratuito como padrão ou Docker Local Enxuto como opção) + APK Genérico com `ServerProfile` em runtime + Pareamento QR/Manual (Escolhida):** preserva 100% do schema SQL (`supabase/migrations/`), RLS, GoTrue, Storage, `sync_rev` e Edge Functions; elimina credenciais de produção no APK; e entrega setup em 1 comando para ambos os perfis.
2. **Substituir completamente o Supabase por API local customizada (Auth, RLS manual, Storage e IA):** rejeitada por perda de isolamento *default-deny* via RLS no PostgreSQL, regressão em fluxos de autenticação (PKCE, OTP de 6–8 dígitos, Auth Hook `send-email`), duplicação de proteções anti-SSRF/LLM01 e alto custo de manutenção.

## Decisão & Invariantes
- **APK 100% Genérico (Zero Segredos):**
  - Builds de release (`!__DEV__`) não embutem `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SERVICE_ROLE_KEY`, `GEMINI_API_KEY` nem `RESEND_API_KEY`.
  - A chave do Gemini existe exclusivamente nos secrets da Edge Function `enriquecer-produto` (modo Nuvem) ou no `.env` do servidor Docker do próprio usuário (modo Local).
  - Em desenvolvimento (`__DEV__`), `EXPO_PUBLIC_*` pode atuar apenas como seed inicial opcional quando o `SecureStore` estiver vazio.
- **`ServerProfile` Dinâmico e Cifrado:**
  - Persistido via `createExpoSecureAuthStorage()` (`expo-secure-store` chunked da ADR-0004) em `src/store/createServerProfileStore.ts` / `src/store/useServerProfileStore.ts`.
  - `src/lib/supabase.ts` passa a expor `getSupabaseClient()`, `reconfigureSupabaseClient(profile)` e `isSupabaseConfigured()`.
  - Ao reconfigurar o cliente, `useAuthStore` cancela a inscrição anterior de `onAuthStateChange` e reinscreve na nova instância.
- **Isolamento Estrito na Troca de Servidor (Purga Condicional):**
  - Alterar o `ServerProfile` para outra origem de `supabaseUrl` (ou chamar `resetProfile()`) exige confirmação explícita do usuário e executa obrigatoriamente `executeExplicitLogoutPurge()` (SQLite + `media_queue/`) e `clearAllWebViewCookies()` (`CookieBridge`), impedindo mistura de catálogos, fotos ou sessões entre servidores distintos.
  - Atualizar apenas `workerUrl` (ou chave na mesma origem) preserva o SQLite e a sessão ativos.
- **Pareamento In-App via QR Code ou Manual (`src/domain/serverProfile.ts`, `src/domain/serverPairingMachine.ts`, `src/domain/serverPairingRoute.ts`, `src/data/serverProbe.ts`):**
  - URI canônica: `postaaiapp://pair?v=1&m=<supabase_cloud|supabase_local>&b=<base64url(supabaseUrl)>&k=<supabaseAnonKey>&w=<base64url(workerUrl)>`.
  - O parser valida versão, modo, protocolo (`https:` obrigatório em `supabase_cloud`; `https:` livre/Tailscale ou `http:` estritamente em IPs privados RFC1918 em `supabase_local` — Tailscale `100.64/10` exige `https:`), aceita chaves `sb_publishable_*` e JWT `anon`, e rejeita qualquer JWT cujo claim decodificado contenha `role === "service_role"` ou chaves `sb_secret_*`.
  - Deep links `postaaiapp://pair?...` apenas pré-preenchem a tela de pareamento e exigem probe (`GET /health` + teste no backend) e confirmação manual antes de persistir, prevenindo hijacking de servidor por link malicioso.
  - Fluxo governado por FSM pura com `requestSeq` (`unconfigured | scanning | editing_manual | probing | paired | probe_failed`).
- **RPA Worker como Ponto de Pareamento:**
  - Imprime QR Code ASCII e resumo manual no stdout em `services/rpa-worker/src/worker.ts` após `server.listen()` (`services/rpa-worker/src/pairingQr.ts`) e serve página minimalista em `GET /pair` protegida por loopback (`127.0.0.1` / `::1`), ausência de cabeçalhos de proxy e validação de `Host` contra DNS rebinding (`403` para demais origens).
  - `GET /health` expõe `{ ok, mode, capabilities: ['cookie_import_v1'] }`.
- **Docker Local Enxuto (`docker-compose.local-supabase.yml` + `docker-compose.yml` + `scripts/up-local.sh`):**
  - Sobe apenas o núcleo necessário ao `posta.ai` (PostgreSQL 16, GoTrue, PostgREST, Storage, Edge Runtime e Gateway), omitindo Studio, Realtime, imgproxy e Logflare/Analytics.
  - `supabase/functions/enriquecer-produto/mediaFetch.ts` mantém `https:` estrito por padrão; aceita `http:` exclusivamente com `ALLOW_INTERNAL_HTTP_STORAGE=true` na rede interna Docker, aplicando reescrita de origem *split-horizon* via `SUPABASE_PUBLIC_URL` e mantendo intacta a allowlist de origem e prefixo `/storage/v1/object/public/produtos/{userId}/`.

## Consequências e Plano de Rollback
- **Positivas:** distribuição segura de um único APK público sem risco ao backend do mantenedor; onboarding em menos de 2 minutos via QR Code; escolha livre entre Supabase Nuvem (0 MB extras no PC) ou Docker Local enxuto.
- **Limitações aceitas:** no modo Nuvem, cada usuário mantém sua própria conta gratuita no Supabase e chave Gemini; no modo Local, o usuário precisa de Docker no PC e conectividade LAN/Tailscale entre celular e host.
- **Rollback:** manter suporte ao seed `EXPO_PUBLIC_*` em `__DEV__` permite reverter para configuração estática de desenvolvimento sem perda de dados locais.
