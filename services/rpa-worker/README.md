# `posta-ai-rpa-worker` — Automação Multicanal & Coleta Dinâmica de Sessão

Worker dedicado rodando na máquina Linux local via **Docker (`Node 22/26` + `Patchright` + `Xvfb` + `noVNC`)** para **Enjoei** e **Facebook Marketplace** (principais) + **OLX** (opcional), publicado de forma privada dentro da tailnet via **`tailscale serve`**.

## Segurança por Design
- **Zero portas abertas para a internet:** `docker-compose.yml` faz bind estritamente em `127.0.0.1:3333`. A porta interna `6080` (noVNC) **não é publicada** — todo tráfego `/vnc/*` (HTTP e WebSocket) passa pelo proxy autenticado do `worker.ts`.
- **Zero cookies crus na nuvem:** os perfis persistentes (`launchPersistentContext`) ficam apenas no disco do host em `./profiles/<user_id>/<canal>/` (`chmod 700`). O Supabase armazena somente metadados de status em `canal_sessoes`.
- **Tokens efêmeros de uso único + Cookie `HttpOnly`:** o app mobile autentica com JWT Supabase (validado contra `POSTA_AI_OWNER_USER_ID`), recebe `/vnc/auth?ticket=...` (TTL 5 min, uso único), que troca o ticket por um cookie `HttpOnly; SameSite=Strict; Secure` e redireciona removendo o ticket da URL.
- **Concorrência segura:** trava single-flight (`1` Chromium ativo no display `:99`), limpeza de `SingletonLock`, timeouts explícitos e limites de memória (`2g`) e PIDs (`256`).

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
```

2. Suba o container Docker:
```bash
cd services/rpa-worker
docker compose up -d --build
```

3. Exponha privadamente na sua tailnet com HTTPS automático (um único comando):
```bash
tailscale serve --bg --https=443 http://127.0.0.1:3333
```

4. Verifique o healthcheck:
```bash
curl -s http://127.0.0.1:3333/health
```
