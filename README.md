# 📱 posta.ai (v2.0)

Hub mobile C2C **offline-first** para vendedores pessoa física e brechós catalogarem peças com fotos, enriquecerem anúncios e precificação com IA (Gemini 3.5 Flash-Lite) e prepararem publicação multicanal.

## 🗺️ Roadmap de Evolução

1. **Etapa 1:** Blindagem de Isolamento Local & Verificação RLS — **Concluída**
2. **Etapa 2:** Pipeline de IA Multimodal de Custo Zero (Gemini 3.5 Flash-Lite) — **Concluída**
3. **Etapa 3:** Motor de Precificação C2C & `MarketPriceGauge` — **Concluída**
4. **Etapa 4:** Human-in-the-Loop, Revisão & Aprovação (`aguardando_aprovacao -> pronto`) — **Concluída**
5. **Etapa 5:** Worker RPA Docker/Tailscale + Coleta Dinâmica de Sessão — **Infra Concluída** *(próximo passo: publicadores RPA Enjoei + Facebook Marketplace e OLX opcional na Task R23)*

---

## ⚡ Principais Recursos (v2.0)

- **Offline-First Real com SQLite WAL + Controle de Rede (Wi-Fi / 4G):**
  - Cadastro, edição e exclusão instantâneos no SQLite local (`expo-sqlite` em modo WAL) com fila persistente de fotos em `Paths.document/media_queue/{media_uuid}.jpg` (imune à limpeza do `cacheDir` no Android).
  - **4 políticas de rede configuráveis** em Configurações: **Híbrido** *(padrão: metadados no Wi-Fi/4G, fotos aguardam Wi-Fi não-medido com trava de IA até 100% das fotos enviadas)*, **Somente Wi-Fi**, **Wi-Fi e Dados Móveis** e **Manual**.
  - **Painel de Diagnóstico da Fila (`SyncQueueSheet`):** exibe cada item/foto pendente, erros exatos, *Sincronizar Agora* e override *Forçar Upload no 4G/5G*.
- **Design System Botânico Pastel (WCAG AA/AAA Automatizado):**
  - Stack Expo limpa (sem Gluestack UI v5 e sem NativeWind v5 RC) com 5 primitivos compostos acessíveis (`Surface`, `AppButton`, `AppInput`, `Badge`, `Chip`), alvos $\ge 48\times48\text{dp}$, tema Claro/Escuro/Automático e teste automatizado de contraste (`tests/theme-contrast.test.ts`).
  - Catálogo virtualizado com `@shopify/flash-list` (grade responsiva 1/2/3 colunas), filtros rápidos, press springs Reanimated 4 e suporte a *Reduzir Animações*.
- **IA Multimodal + Inteligência de Mercado (Etapas 2–4):**
  - Edge Function `enriquecer-produto` (Gemini 3.5 Flash-Lite, rate limiter global 5/min, trava `422` sem fotos) gerando título, descrições, faixa de preço C2C e preço sugerido determinístico por condição.
  - Componente `MarketPriceGauge` com zonas de competitividade e botão 1-toque *Adotar Preço Sugerido* + aprovação explícita *Aprovar para Publicação*.
- **Blindagem de Rede & Logout Seguro:**
  - `src/lib/defensiveFetch.ts` com timeouts explícitos (`15s`/`45s`) e detecção de **Portal Cativo mesmo em HTTP 200 HTML**.
  - Expiração involuntária de sessão preserva dados offline para re-login; logout explícito alerta sobre pendências e executa purga completa (`AbortController` → `expo-image` cache → `media_queue/` → SQLite `wal_checkpoint(TRUNCATE); VACUUM;` → Zustand).
- **Worker RPA Docker + Coleta Dinâmica de Sessão via Tailscale (`services/rpa-worker/`):**
  - Perfis persistentes (`launchPersistentContext`) isolados por `(user_id, canal)` na sua máquina Linux (zero cookies crus na nuvem) + sessão interativa com token efêmero de uso único (TTL 5 min) exposta apenas via `tailscale serve`.

---

## ⚙️ Configuração do Supabase

1. Aplique as migrações versionadas em `supabase/migrations/`:
   ```bash
   supabase db push
   ```
2. Faça o deploy da Edge Function atualizada:
   ```bash
   supabase secrets set GEMINI_API_KEY=sua-chave-do-google-ai-studio
   supabase functions deploy enriquecer-produto
   ```
3. *(Opcional)* Execute `supabase/verify_isolation.sql` no SQL Editor para validar os 9 testes adversariais de RLS, tombstones e `sync_rev`.
4. Crie `.env` a partir de `.env.example`:
   ```env
   EXPO_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=sua-anon-key-aqui
   ```

---

## 🚀 Desenvolvimento & Testes (PC Linux + Android)

```bash
bun install
bun test            # 35 testes (domínio, SQLite WAL real, sync híbrido, WCAG, RPA tokens)
bun run typecheck   # tsc --noEmit (0 erros)
bun run lint        # expo lint (0 erros, 0 warnings)
bun start           # Expo Metro vinculado ao IP Tailscale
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
