# Setup do backend

Guia detalhado para subir o servidor do posta.ai. [← Voltar ao README](../README.md)

## Sumário

1. [Pré-requisitos](#1-pré-requisitos)
2. [Modo nuvem](#2-modo-nuvem)
3. [Modo local](#3-modo-local)
4. [Acesso do celular ao servidor](#4-acesso-do-celular-ao-servidor)
5. [Parear o app](#5-parear-o-app)
6. [Variáveis de ambiente](#6-variáveis-de-ambiente)
7. [Solução de problemas](#7-solução-de-problemas)

## 1. Pré-requisitos

Os scripts são em Bash e foram escritos para Linux.

| Ferramenta | Nuvem | Local |
| :--- | :---: | :---: |
| Git | ✅ | ✅ |
| Docker e Docker Compose v2 | ✅ | ✅ |
| [Supabase CLI](https://supabase.com/docs/guides/cli), disponível como `supabase` no `PATH` | ✅ | — |
| OpenSSL | — | ✅ |
| [Chave da API Gemini](https://aistudio.google.com/apikey) | ✅ | opcional |
| [Chave do Resend](https://resend.com), para e-mails | opcional | — |
| [Tailscale](https://tailscale.com/download) no PC e no celular | recomendado | recomendado |

```bash
git clone https://github.com/eduardorwll/posta.ai.git
cd posta.ai
```

## 2. Modo nuvem

Banco, autenticação, arquivos e Edge Functions ficam no Supabase. Seu computador roda apenas o Worker RPA.

### 2.1 Criar o projeto

Crie um projeto no [Supabase](https://supabase.com/dashboard) e anote:

- o **project ref** (o trecho antes de `.supabase.co`);
- a chave **anon/publicável**;
- a chave **service_role**, que fica somente no servidor.

### 2.2 Rodar o script

```bash
supabase login
bash scripts/up-cloud.sh
```

O script pede as chaves, vincula o projeto, aplica as migrações, publica as funções `enriquecer-produto` e `send-email`, salva os segredos, gera o `.env`, sobe o `rpa-worker` no Docker e abre `http://127.0.0.1:3333/pair` com o QR Code. Se o `.env` já existir, ele é reaproveitado (rodar de novo é seguro).

Para desligar o worker (o projeto Supabase não é afetado):

```bash
bash scripts/down-cloud.sh
```

Quando pedir o **UUID do usuário dono**:

- se você já tem uma conta, copie o UUID em **Authentication → Users**;
- se já existirem contas no projeto, o script as lista para você escolher; se ainda não tem, deixe pendente (`00000000-0000-4000-8000-000000000000`). O worker adota o primeiro usuário cadastrado no projeto. Depois, grave o UUID real em `POSTA_AI_OWNER_USER_ID` no `.env`.

### 2.3 Configurar o Auth Hook (e-mails)

Necessário para os e-mails do app enviados pelo Resend.

1. No painel, abra **Authentication → Auth Hooks → Send Email** e escolha **HTTPS**.
2. Use a URL `https://<project-ref>.supabase.co/functions/v1/send-email`.
3. Gere o segredo e registre:

```bash
supabase secrets set \
  SEND_EMAIL_HOOK_SECRET="v1,whsec_..." \
  RESEND_API_KEY="re_..." \
  RESEND_FROM_EMAIL="posta.ai <auth@seudominio.com>"
```

Sem `RESEND_FROM_EMAIL`, a função usa o remetente de testes do Resend, que tem restrições de destinatário.

### 2.4 Subir o worker

```bash
docker compose up -d --build
docker compose ps
```

### 2.5 Conferir o isolamento de dados (recomendado)

Execute o conteúdo de [`supabase/verify_isolation.sql`](../supabase/verify_isolation.sql) no **SQL Editor**. O script desfaz as próprias alterações ao terminar.

## 3. Modo local

Tudo roda no seu computador: PostgreSQL, GoTrue, PostgREST, Storage, Edge Runtime, gateway Kong e Worker RPA.

```bash
bash scripts/up-local.sh
```

Na primeira execução, o script:

1. pergunta como o celular vai acessar o servidor (veja a [seção 4](#4-acesso-do-celular-ao-servidor));
2. pergunta pela chave Gemini (pode pular);
3. gera senhas e chaves e grava o `.env`;
4. sobe os containers e aplica as migrações;
5. mostra os dados para pareamento.

**Dono do worker:** crie sua conta pelo app. O worker adota o primeiro usuário cadastrado. Para gravar o UUID no `.env`, rode o script de novo.

**E-mails:** o cadastro é confirmado automaticamente. A recuperação de senha por e-mail exige `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `SMTP_ADMIN_EMAIL` no `.env`.

**Alterar o `.env` depois:** o script não sobrescreve um `.env` existente. Edite o arquivo e rode o script novamente.

**Desligar:**

```bash
bash scripts/down-local.sh            # mantém os dados
bash scripts/down-local.sh --volumes  # apaga banco e fotos
```

## 4. Acesso do celular ao servidor

O app exige HTTPS, com uma exceção: `http://` é aceito para IPs privados (`10.x`, `172.16–31.x` e `192.168.x`) no worker e no Supabase local.

### Tailscale (recomendado, funciona fora de casa)

**Modo nuvem:** publique o worker e coloque a URL em `WORKER_PUBLIC_URL`.

```bash
tailscale serve --bg --https=443 http://127.0.0.1:3333
tailscale serve status
```

**Modo local:** são dois serviços, então use duas portas.

```bash
tailscale serve --bg --https=443  http://127.0.0.1:8000   # Supabase
tailscale serve --bg --https=8443 http://127.0.0.1:3333   # Worker
```

No script, escolha a opção Tailscale HTTPS e informe `https://sua-maquina.tailnet.ts.net:8443` como URL do worker.

### Rede local (mesmo Wi-Fi)

**Modo local:** escolha a opção de rede local no script.

**Modo nuvem:** ajuste o `.env` e rode `docker compose up -d`.

```env
WORKER_BIND_HOST=0.0.0.0
WORKER_PUBLIC_URL=http://192.168.0.10:3333
```

> [!WARNING]
> Em HTTP, o tráfego (incluindo os cookies dos marketplaces) não é criptografado. Use apenas em uma rede de confiança e não exponha as portas à internet.

## 5. Parear o app

- **Navegador:** abra `http://127.0.0.1:3333/pair` no computador que roda o worker.
- **Terminal:** rode `docker compose logs rpa-worker`.

No app, toque em **Escanear QR Code** ou use **Inserção Manual**. Para trocar de servidor, vá em **Configurações → Conexão do Servidor**.

O QR contém o modo, a URL do Supabase, a chave pública e a URL do worker. Ele nunca inclui a `service_role` nem a chave Gemini.

## 6. Variáveis de ambiente

Modelo completo em [`.env.example`](../.env.example).

| Variável | Descrição |
| :--- | :--- |
| `POSTA_AI_SERVER_MODE` | `supabase_cloud` ou `supabase_local` |
| `SUPABASE_URL` | URL usada pelo worker (`http://kong:8000` no modo local) |
| `SUPABASE_PUBLIC_URL` | URL que o celular acessa |
| `SUPABASE_ANON_KEY` | Chave pública, incluída no QR |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave privada, **somente no servidor** |
| `POSTA_AI_OWNER_USER_ID` | UUID do dono do worker |
| `WORKER_PUBLIC_URL` | URL do worker vista pelo celular |
| `WORKER_BIND_HOST` | `127.0.0.1` (padrão) ou `0.0.0.0` para a rede local |
| `ENABLE_OLX` | Liga o canal OLX |
| `ENABLE_JOB_POLLING` | Consulta a fila de publicação (padrão `false`) |

Nunca versione o `.env`.

## 7. Solução de problemas

| Sintoma | O que fazer |
| :--- | :--- |
| Worker não inicia | Veja `docker compose logs rpa-worker` e confira `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `POSTA_AI_OWNER_USER_ID`. |
| Verificar se o worker responde | `curl -fsS http://127.0.0.1:3333/health` |
| App recusa a URL | Use HTTPS. No modo nuvem, a URL do Supabase precisa ser `https://`. |
| “Este worker pertence a outro vendedor” | Corrija `POSTA_AI_OWNER_USER_ID` e rode `docker compose up -d`. |
| E-mail não chega | Confira o Auth Hook ([2.3](#23-configurar-o-auth-hook-e-mails)) e os logs da função no painel. |
| QR não aparece | Confira se `SUPABASE_ANON_KEY` está preenchida com a chave pública. |

No modo local, acrescente os dois arquivos aos comandos do Compose:

```bash
docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml ps
docker compose -f docker-compose.yml -f docker-compose.local-supabase.yml logs -f
```
