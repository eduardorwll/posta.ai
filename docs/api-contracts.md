# Contratos de API, IPC & RPCs — posta.ai

> Fonte canônica dos endpoints, cabeçalhos, payloads, códigos de erro e garantias de resiliência.

---

## 1. Edge Function `POST /functions/v1/enriquecer-produto`

- **Arquivo:** [`supabase/functions/enriquecer-produto/index.ts`](../supabase/functions/enriquecer-produto/index.ts)
- **Autenticação:** `Authorization: Bearer <supabase_user_jwt>` (ou `service_role` apenas em `verify_ai` via comparação SHA-256 em tempo constante).
- **CORS:** origem configurável via `ALLOWED_ORIGINS` (com `Vary: Origin`), ou `*` quando não definida.

### Modo A — Diagnóstico Read-Only (`verify_ai`)
- **Request:**
  ```json
  { "action": "verify_ai" }
  ```
- **Response `200 OK` (sucesso):**
  ```json
  {
    "ok": true,
    "valid": true,
    "model": "gemini-3.5-flash-lite",
    "displayName": "Gemini 3.5 Flash-Lite"
  }
  ```
- **Response `200 OK` (chave inválida/indisponível, sem vazar detalhes brutos):**
  ```json
  {
    "ok": false,
    "valid": false,
    "model": "gemini-3.5-flash-lite",
    "status": 403,
    "error": "Chave Gemini rejeitada ou indisponível (PERMISSION_DENIED)."
  }
  ```

### Modo B — Enriquecimento Multimodal + Precificação C2C
- **Request:**
  ```json
  {
    "produto_id": "<uuid>",
    "tom_voz": "Direto" | "Brechó" | "Detalhado"
  }
  ```
- **Pré-condições:** produto ativo (`deleted_at IS NULL`) pertencente ao `user.id` autenticado; ao menos 1 URL válida no bucket `produtos/{user_id}/` (`https:`, sem redirects, $\le 4\text{ MB}$/foto, $\le 12\text{ MB}$ total).
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "produto_id": "<uuid>",
    "resultado": {
      "nome": "string",
      "descricao_curta": "string",
      "descricao_longa": "string",
      "categoria": "roupas_acessorios | eletronicos | livros | instrumentos_musicais | casa_decoracao | diversos",
      "condicao_sugerida": "novo | como_novo | seminovo | usado",
      "tags": ["string"],
      "preco_medio_mercado": 200,
      "preco_minimo_mercado": 160,
      "preco_maximo_mercado": 240,
      "preco_sugerido": 140,
      "justificativa_preco": "string",
      "status": "aguardando_aprovacao"
    }
  }
  ```
- **Erros Canônicos:**
  - `400`: `produto_id` ausente.
  - `401`: JWT ausente/inválido.
  - `404`: produto inexistente ou fora do tenant.
  - `405`: método diferente de `POST`.
  - `422`: `MEDIA_PENDING` (sem fotos no banco) ou `MEDIA_UNREACHABLE` (fotos bloqueadas pela allowlist ou ilegíveis — verificado **antes** de consumir cota).
  - `429`: cota global `consumir_quota_ia(5)` excedida.
  - `500` / `502`: erro interno ou falha Gemini (status do produto revertido para `'pendente'` com filtro `user_id`).

---

## 2. Edge Function Auth Hook `POST /functions/v1/send-email`

- **Arquivo:** [`supabase/functions/send-email/index.ts`](../supabase/functions/send-email/index.ts)
- **Autenticação:** assinatura HMAC **Standard Webhooks** (`SEND_EMAIL_HOOK_SECRET`) verificada com `standardwebhooks` antes de qualquer processamento.
- **Timeout:** `4.000 ms` (abaixo do teto de `5 s` do GoTrue); `Idempotency-Key` por `(webhook-id, index)`.
- **Suporte:** `signup`, `recovery` (OTP 6 dígitos + link), `magiclink`, `invite`, `email_change` (incluindo fluxo duplo com `token_new`/`token_hash_new`), `reauthentication` e eventos `*_notification`.
- **Responses (Contrato GoTrue):**
  - `200 OK`: `{}`
  - `400 | 401 | 405 | 500`: `{ "error": { "http_code": 401, "message": "..." } }`

---

## 3. Worker RPA HTTP (`services/rpa-worker/src/httpServer.ts`)

- **Transporte:** escuta localmente na porta `3333` (`WORKER_BIND_HOST=127.0.0.1` por padrão via `tailscale serve` HTTPS `https://<host>.ts.net`, ou `WORKER_BIND_HOST=0.0.0.0` em LAN `http://<IP-RFC1918>:3333`).
- **Headers de Autenticação (APIs de controle):** `Authorization: Bearer <supabase_user_jwt>` validado contra `POSTA_AI_OWNER_USER_ID`.

| Rota | Auth | Comportamento & Respostas |
|---|---|---|
| `GET /health` | Pública | `200 { ok, worker_id, mode, capabilities: ["cookie_import_v1"], active_channels, browser_phase, active_canal }` |
| `GET /pair` | Loopback only (`127.0.0.1` / `::1`) | Renderiza HTML (`Cache-Control: no-store`) com QR `postaaiapp://pair?v=1` e campos manuais; retorna `403` com cabeçalhos de proxy (`X-Forwarded-*`/`Forwarded`), `Host` inválido ou pairing indisponível. |
| `GET /sessions/status` | Bearer JWT (owner) | Read-only (não abre Chromium). `200 { ok: true, browser_phase, active_canal, channels: { [canal]: { status, ultima_validacao_at, ultimo_erro, has_local_profile } } }`. |
| `POST /sessions/import-cookies` | Bearer JWT (owner) | Body `{ canal, cookies[] }` (cap `64 KB`, allowlist estrita por sufixo de domínio + RFC 6265bis). Valida em staging `/tmp/posta-ai-import-*` e persiste somente se autenticado: `200 { status: "connected" }` ou `200 { status: "verification_failed", error }`. `400` canal/cookies inválidos, `401`/`403` auth/tenant, `409` worker ocupado, `413` payload > 64 KB, `502` erro sanitizado, `503` em shutdown. |
| `POST /sessions/verify` | Bearer JWT (owner) | Body `{ canal }`. Revalida perfil já salvo no disco na `verifyUrl` e atualiza `canal_sessoes`: `200 { status: "conectado" \| "desconectado" \| "expirado", authenticated: boolean }`. |

---

## 4. RPCs SQL (PostgreSQL / Supabase)

- **`public.consumir_quota_ia(max_por_minuto INT DEFAULT 5) -> BOOLEAN`**: execução restrita a `service_role`; controle atômico global em janela fixa de 1 minuto.
- **`public.claim_next_publication_job(p_worker_id TEXT, p_user_id UUID, p_lease_seconds INT DEFAULT 300, p_allowed_channels canal_venda[] DEFAULT NULL) -> SETOF publicacao_jobs`**: execução restrita a `service_role`; aplica dead-letter após 5 tentativas expiradas, exige `canal_sessoes.status = 'conectado'`, garante exclusividade por `(user_id, canal)` e usa `FOR UPDATE SKIP LOCKED`.

---

## Contrato de Pareamento In-App (`postaaiapp://pair`, ADR-0006)

### URI Canônica (v1)
`postaaiapp://pair?v=1&m=<mode>&b=<base64url(supabaseUrl)>&k=<supabaseAnonKey>&w=<base64url(workerUrl)>`

| Parâmetro | Obrigatório | Regra de Validação |
| :--- | :---: | :--- |
| `v` | Sim | Versão do contrato (`1`) |
| `m` | Sim | `supabase_cloud` ou `supabase_local` |
| `b` | Sim | URL do Supabase em Base64URL sem padding. Em `supabase_cloud`, exige `https:`; em `supabase_local`, aceita `https:` (livre/Tailscale) ou `http:` estritamente em faixas privadas RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` — Tailscale `100.64/10` exige `https:`) |
| `k` | Sim | Chave pública `anon` (JWT) ou `sb_publishable_*` do projeto Supabase do usuário. O parser **rejeita** chaves `sb_secret_*` e qualquer JWT com `role === "service_role"` |
| `w` | Não | URL do RPA Worker em Base64URL (`https://<host>.ts.net` ou `http:` estritamente em IP privado RFC1918) |

### Endpoints do RPA Worker para Pareamento e Probe

#### `GET /health`
Retorna metadados mínimos para o probe de pareamento do app (sem dados sensíveis):

```json
{
  "ok": true,
  "mode": "supabase_cloud",
  "capabilities": ["cookie_import_v1"]
}
```

#### `GET /pair` (Loopback Only)
- Aceita exclusivamente conexões locais (`127.0.0.1` ou `::1`), sem cabeçalhos de proxy (`X-Forwarded-*`, `Forwarded`) e com `Host` validado para loopback contra DNS rebinding.
- Requisições vindas de qualquer outra interface ou com `Host`/proxy inválido recebem `403 Forbidden`.
- Renderiza HTML minimalista com o QR Code de `postaaiapp://pair?v=1&...` e os campos legíveis para preenchimento manual no app.

### Invariantes de Segurança do Pareamento
- O payload do QR **nunca** inclui `SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `RESEND_API_KEY` nem cookies de marketplace.
- Abertura via deep link `postaaiapp://pair?...` apenas pré-preenche `ServerPairingForm`; a persistência exige probe bem-sucedido e confirmação explícita do usuário.
