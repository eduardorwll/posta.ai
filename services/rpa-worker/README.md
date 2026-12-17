# `posta-ai-rpa-worker` — Automação Multicanal & Importação Validada de Sessão

Worker dedicado rodando na máquina Linux local via **Docker (`Node 22` + `Patchright` + `Xvfb :99`)** para **Enjoei** e **Facebook Marketplace** (principais) + **OLX** (opcional), publicado de forma privada dentro da tailnet via **`tailscale serve`**.

## Segurança por Design
- **Zero portas abertas para a internet:** `docker-compose.yml` faz bind estritamente em `127.0.0.1:3333`. Todo tráfego remoto passa pelo túnel privado Tailscale Serve HTTPS com JWT do `POSTA_AI_OWNER_USER_ID`.
- **Zero cookies crus na nuvem:** os cookies coletados no celular via WebView nativa (`modules/cookie-bridge`) são enviados diretamente para `POST /sessions/import-cookies` no PC Linux, validados em diretório staging isolado (`/tmp/posta-ai-import-*`) e persistidos apenas em `./profiles/<user_id>/<canal>/` (`chmod 700`). O Supabase armazena somente estados duráveis (`desconectado`, `conectado`, `expirado`) em `canal_sessoes`.
- **Reconciliação de Startup:** antes de abrir a porta HTTP, `worker.ts` reconcilia qualquer linha legada `aguardando_login` em `canal_sessoes`, garantindo que o app nunca abra canais presos em estado transiente.
- **Concorrência segura:** trava single-flight (`BrowserSessionState` em `sessionMachine.ts`), limpeza de `SingletonLock`, timeouts explícitos, sanitização de logs sem cookies (`sanitizeErrorForLog`) e limites de memória (`2g`) e PIDs (`256`).

## Como Subir nesta Máquina Linux

1. Crie `services/rpa-worker/.env`:
```env
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua_service_role_key
POSTA_AI_OWNER_USER_ID=uuid_do_seu_usuario_vendedor
TAILSCALE_SERVE_URL=https://sua-maquina.tailnet.ts.net
# Opcionais:
ENABLE_OLX=true
ENABLE_JOB_POLLING=false
# WORKER_UID=1000
# WORKER_GID=1000
```

2. Suba o container Docker (propagação automática do UID/GID do host via script do repo):
```bash
bun run backend:up
# ou manualmente dentro de services/rpa-worker/:
WORKER_UID="$(id -u)" WORKER_GID="$(id -g)" docker compose up -d --build
```

3. Exponha privadamente na sua tailnet com HTTPS automático (um único comando):
```bash
tailscale serve --bg --https=443 http://127.0.0.1:3333
```

4. Verifique o healthcheck:
```bash
curl -s http://127.0.0.1:3333/health
```
