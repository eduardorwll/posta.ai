# `posta-ai-rpa-worker` — Automação Multicanal & Coleta Dinâmica de Sessão

Worker dedicado rodando na máquina Linux local via **Docker (`Node 22/26` + `Patchright` + `Xvfb` + `noVNC`)** e publicado de forma privada dentro da tailnet via **`tailscale serve`**.

## Segurança por Design
- **Zero portas abertas para a internet:** `docker-compose.yml` faz bind estritamente em `127.0.0.1:3333` e `127.0.0.1:6080`.
- **Zero cookies crus na nuvem:** os perfis persistentes (`launchPersistentContext`) ficam em `./profiles/<user_id>/<canal>/` (`chmod 700`). O Supabase armazena apenas o status em `canal_sessoes`.
- **Tokens efêmeros de uso único (TTL 5 min):** o app mobile autentica com JWT do Supabase e recebe uma URL temporária de sessão para o próprio vendedor concluir login/2FA/verificação humana em viewport mobile (`390×844`).

## Como Subir nesta Máquina Linux

1. Crie `services/rpa-worker/.env`:
```env
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua_service_role_key
POSTA_AI_OWNER_USER_ID=uuid_do_seu_usuario_vendedor
TAILSCALE_SERVE_URL=https://sua-maquina.tailnet.ts.net
```

2. Suba o container Docker:
```bash
cd services/rpa-worker
docker compose up -d --build
```

3. Exponha privadamente na sua tailnet com HTTPS automático (TLS do Tailscale):
```bash
tailscale serve --bg --https=443 http://127.0.0.1:3333
tailscale serve --bg --https=443 --set-path=/vnc http://127.0.0.1:6080
```

4. Verifique o healthcheck:
```bash
curl -s http://127.0.0.1:3333/health
```
