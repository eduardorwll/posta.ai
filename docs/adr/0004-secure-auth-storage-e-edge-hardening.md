# ADR-0004: Storage Seguro de Sessão (`expo-secure-store`) & Hardening das Edge Functions

- **Status:** Aceito
- **Data:** 2026-12-14
- **Contexto / Escopo:** Autenticação Mobile (`src/lib/`), `enriquecer-produto` & `send-email` (`supabase/functions/`)

## Contexto e Problema
A auditoria de segurança identificou três riscos principais: (1) tokens de sessão do Supabase armazenados em `AsyncStorage` em texto plano; (2) download de fotos em `enriquecer-produto` sem allowlist de origem/redirecionamento ou limite em streaming (SSRF/OOM) e com dados do usuário concatenados no mesmo bloco de instruções do Gemini (LLM01); e (3) bugs latentes de `.catch()` sobre `PostgrestFilterBuilder` (que é apenas `PromiseLike`).

## Alternativas Consideradas
1. **Adaptador Chunked UTF-8 em `expo-secure-store` com migração lossless + Hardening modular das Edge Functions (Escolhida):** protege tokens em Keychain/Keystore sem deslogar usuários existentes e isola fronteiras SSRF/LLM01/Web-SSR.
2. **Manter `AsyncStorage` ou exigir novo login forçado:** viola boas práticas de proteção de credenciais ou causa perda de acesso/atrito em usuários já autenticados.

## Decisão & Invariantes
- **Storage Cifrado (`src/lib/secureChunkedStorage.ts` + `secureAuthStorage.ts`):**
  - Divide sessões acima de 1800 bytes UTF-8 sem quebrar surrogate pairs, usa chaves estritas `/^[\w.-]+$/`, grava `__meta` por último (commit atômico), limpa chunks excedentes quando o payload encolhe, usa `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` no iOS e apaga ambos backends no `removeItem`.
  - Na leitura inicial sem `__meta`, migra do `AsyncStorage` legado mantendo fallback caso a gravação no Keychain falhe.
  - Em Web SSR (`typeof window === 'undefined'`), `createSafeAsyncStorage()` e `useThemeStore` evitam `ReferenceError: window is not defined`.
- **Hardening `enriquecer-produto`:**
  - Allowlist estrita (`https:`, mesma origem `SUPABASE_URL`, path `/storage/v1/object/public/produtos/${user.id}/`, bloqueio de `..`, `%2e`, `\`, credenciais e `redirect: 'error'`), cap em streaming (`4 MB`/foto, `12 MB` total), separação `systemInstruction` vs `<dados_vendedor>`, comparação SHA-256 em tempo constante, rollback com `.eq('user_id', ...)` em `try/catch` e mensagens de erro sanitizadas ao cliente.
- **Auth Hook `send-email`:** verificação `standardwebhooks` + Resend HTTP (`4s` timeout, `Idempotency-Key`, OTP de 6 dígitos) com warning explícito quando `RESEND_FROM_EMAIL` usa fallback sandbox.

## Consequências e Plano de Rollback
- **Positivas:** mitigação direta de SSRF, OOM, Prompt Injection (LLM01), vazamento de stack/erro de provedor e tokens em plaintext; `deno check` 0 erros.
- **Rollback:** tag `backup/pre-audit-refactor` preserva o estado imediatamente anterior ao hardening.
