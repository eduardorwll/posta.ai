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

## 3. Worker RPA HTTP/WebSocket (`services/rpa-worker/src/httpServer.ts`)

- **Transporte:** escuta localmente em `127.0.0.1:3333` e é publicado via `tailscale serve` HTTPS (`https://<host>.ts.net`).
- **Headers de Autenticação (APIs de controle):** `Authorization: Bearer <supabase_user_jwt>` validado contra `POSTA_AI_OWNER_USER_ID`.

| Rota | Auth | Comportamento & Respostas |
|---|---|---|
| `GET /health` | Pública na tailnet | `200 { ok, worker_id, active_channels, browser_phase, interactive_session, active_tickets, active_vnc_grants }` |
| `POST /sessions/start` | Bearer JWT (owner) | Body `{ canal }`. `200 { status: "already_authenticated" }` ou `200 { status: "interactive_required", session_url, expires_at }` (ticket único TTL 5 min). `400` canal desabilitado, `401`/`403` auth/tenant, `409` outra sessão ativa, `502` falha sanitizada ao abrir navegador, `503` sem `TAILSCALE_SERVE_URL` ou em shutdown. |
| `POST /sessions/cancel` | Bearer JWT (owner) | Body `{ canal? }`. `200 { ok: true, cancelled?: boolean, already_authenticated?: boolean }`. `409` se outro canal está em andamento. |
| `GET /vnc/auth?ticket=<t>` | Ticket único (uso único) | Troca ticket por cookie `posta_vnc_grant` (`HttpOnly; SameSite=Lax; Path=/vnc; Max-Age=600; Secure`) + `200 text/html` com CSP nonce redirecionando para `/vnc/session`. `403` se inválido/expirado/replay. |
| `GET /vnc/session` | Cookie `posta_vnc_grant` | `200 text/html` (CSP nonce, `X-Content-Type-Options: nosniff`) embutindo `/vnc/vnc.html` + polling de status. |
| `GET /vnc/session-status` | Cookie `posta_vnc_grant` | `200 { phase, canal, authenticated }`. |
| `GET/WS /vnc/*` | Cookie `posta_vnc_grant` | Proxy HTTP/WebSocket para noVNC interno (`127.0.0.1:6080`). `403` sem grant válido; `400` em cabeçalho inválido (sem crash). |

---

## 4. RPCs SQL (PostgreSQL / Supabase)

- **`public.consumir_quota_ia(max_por_minuto INT DEFAULT 5) -> BOOLEAN`**: execução restrita a `service_role`; controle atômico global em janela fixa de 1 minuto.
- **`public.claim_next_publication_job(p_worker_id TEXT, p_user_id UUID, p_lease_seconds INT DEFAULT 300, p_allowed_channels canal_venda[] DEFAULT NULL) -> SETOF publicacao_jobs`**: execução restrita a `service_role`; aplica dead-letter após 5 tentativas expiradas, exige `canal_sessoes.status = 'conectado'`, garante exclusividade por `(user_id, canal)` e usa `FOR UPDATE SKIP LOCKED`.
