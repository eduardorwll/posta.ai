<div align="center">

<img src="docs/assets/icon.png" alt="Ícone do posta.ai" width="128" height="128">

# posta.ai

**Fotografe, descreva com IA e organize seus anúncios de brechó, mesmo sem internet.**

Hub mobile C2C *offline-first* para quem vende como pessoa física e para brechós.

[![CI](https://github.com/eduardorwll/posta.ai/actions/workflows/ci.yml/badge.svg)](https://github.com/eduardorwll/posta.ai/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/eduardorwll/posta.ai?label=release&color=1F6F5B)](https://github.com/eduardorwll/posta.ai/releases/latest)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-1F6F5B)](LICENSE)

![Expo](https://img.shields.io/badge/Expo-SDK_58-000020?logo=expo&logoColor=white)
![React Native](https://img.shields.io/badge/React_Native-0.88-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-WAL-003B57?logo=sqlite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_Edge-3FCF8E?logo=supabase&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini-3.5_Flash--Lite-8E75B2?logo=googlegemini&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Tailscale](https://img.shields.io/badge/Tailscale-VPN-242424?logo=tailscale&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-1.4.4-14151A?logo=bun&logoColor=white)

<br>

[![Baixar APK para Android](https://img.shields.io/badge/Baixar_APK-Android-1F6F5B?style=for-the-badge&logo=android&logoColor=white)](https://github.com/eduardorwll/posta.ai/releases/latest/download/posta-ai.apk)
[![Ver todas as versões](https://img.shields.io/badge/Todas_as_vers%C3%B5es-GitHub-24292F?style=for-the-badge&logo=github&logoColor=white)](https://github.com/eduardorwll/posta.ai/releases)

[Instalação](#-instalação) · [Recursos](#-recursos) · [Backend](#-backend) · [Desenvolvimento](#-desenvolvimento) · [Documentação](#-documentação)

</div>

---

## 📲 Instalação

1. Baixe o [`posta-ai.apk`](https://github.com/eduardorwll/posta.ai/releases/latest/download/posta-ai.apk) no celular Android.
2. Abra o arquivo e, se o Android pedir, permita a instalação de apps dessa fonte.
3. [Suba o seu backend](#-backend) e escaneie o QR Code de pareamento.

> [!IMPORTANT]
> O app usa o **seu próprio servidor** (BYOS). O APK não traz chaves de servidor nem de IA, então ele precisa de um backend para ser conectado.

Não há build pronto para iOS. Para iPhone, é preciso compilar a partir do código.

## ✨ Recursos

| | Recurso | O que faz |
| :---: | :--- | :--- |
| 📴 | **Offline-first** | Cadastro e edição imediatos no SQLite local, com fila persistente de fotos. |
| 📶 | **Controle de rede** | Quatro políticas de sincronização: Híbrido, Somente Wi-Fi, Wi-Fi e dados móveis ou Manual. |
| 🤖 | **IA multimodal** | Gera título e descrição a partir das fotos, com Gemini. |
| 💰 | **Precificação C2C** | Faixa de mercado, preço sugerido por condição e medidor de competitividade. |
| ✅ | **Revisão humana** | Nada fica pronto para publicar sem a sua aprovação. |
| 🔐 | **Sessão protegida** | Tokens no SecureStore e limpeza dos dados locais ao sair. |
| 🔗 | **Canais de venda** | Login no próprio app em Enjoei, Facebook Marketplace e OLX (opcional). |
| 🌗 | **Acessibilidade** | Temas claro, escuro e automático, contraste testado e opção de reduzir animações. |

> [!NOTE]
> A **publicação automática** nos marketplaces ainda está em desenvolvimento. Hoje o app conecta as sessões dos canais e prepara os anúncios.

## 🧩 Como funciona

```mermaid
flowchart LR
    App["📱 App<br>SQLite + fila de fotos"]
    Supa["☁️ Supabase<br>nuvem ou Docker local"]
    IA["🤖 Gemini"]
    Worker["🐳 Worker RPA<br>no seu computador"]
    Canais["🛍️ Marketplaces"]

    App <-->|sincronização| Supa
    Supa -->|enriquecimento| IA
    App -->|sessões dos canais| Worker
    Worker <--> Supa
    Worker --> Canais
```

Os cookies dos marketplaces vão do celular direto para o seu computador. O Supabase guarda apenas o estado de cada conexão.

## 🚀 Backend

Escolha um modo:

| | ☁️ Nuvem (recomendado) | 🏠 Local |
| :--- | :--- | :--- |
| **Roda no seu PC** | Só o Worker RPA | Supabase enxuto + Worker RPA |
| **Conta Supabase** | Sim | Não |
| **Precisa de** | Docker, Supabase CLI, chave Gemini | Docker, OpenSSL (Gemini opcional) |

```bash
git clone https://github.com/eduardorwll/posta.ai.git
cd posta.ai
```

**Nuvem**

```bash
supabase login
bash scripts/up-cloud.sh      # sobe o worker e abre a página do QR
bash scripts/down-cloud.sh    # desliga o worker
```

**Local**

```bash
bash scripts/up-local.sh
```

**Parear:** abra `http://127.0.0.1:3333/pair` no computador e, no app, toque em **Escanear QR Code**.

📘 **[Guia detalhado do backend →](docs/setup-backend.md)**: [pré-requisitos](docs/setup-backend.md#1-pré-requisitos) · [modo nuvem](docs/setup-backend.md#2-modo-nuvem) · [modo local](docs/setup-backend.md#3-modo-local) · [acesso pelo celular](docs/setup-backend.md#4-acesso-do-celular-ao-servidor) · [solução de problemas](docs/setup-backend.md#7-solução-de-problemas)

## 🛠 Desenvolvimento

Requer Bun 1.4.4, Node.js 22+, Deno 2.x e um dispositivo com *development build* (o módulo nativo `CookieBridge` não funciona no Expo Go).

```bash
bun install --frozen-lockfile
npm ci --prefix services/rpa-worker --ignore-scripts
bun start             # Expo Metro
bun run verify:all    # tipos, lint, checagens e testes
```

<details>
<summary><b>Mais comandos: cobertura, E2E e simulação de rede</b></summary>

<br>

```bash
bun run test:coverage   # cobertura por arquivo
bunx expo-doctor        # alinhamento com o Expo SDK
bun run dev:all         # Worker RPA + Metro (usa services/rpa-worker/.env)
maestro test .maestro/  # fluxos E2E

scrcpy                  # espelha o celular no PC
adb shell svc wifi disable && adb shell svc data enable    # só dados móveis
adb shell svc wifi enable                                  # restaura o Wi-Fi
adb shell svc wifi disable && adb shell svc data disable   # offline
```

</details>

## 📚 Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [Setup do backend](docs/setup-backend.md) | Instalação, configuração e solução de problemas |
| [Onboarding e runbook](docs/onboarding.md) | Ambiente de desenvolvimento, segredos e rollback |
| [Contratos de API](docs/api-contracts.md) | Edge Functions, Worker RPA e RPCs SQL |
| [Decisões de arquitetura](docs/adr/) | ADRs do projeto |
| [Worker RPA](services/rpa-worker/README.md) | Segurança e operação do worker |
| [Padrões de qualidade](CONSTRAINTS.md) | Regras, cobertura e auditoria |

## 🗺️ Roadmap

- [x] Isolamento local e verificação de RLS
- [x] Enriquecimento com IA multimodal
- [x] Motor de precificação C2C
- [x] Revisão e aprovação humana
- [x] Infraestrutura e *hardening* do Worker RPA
- [ ] Publicadores para Enjoei e Facebook Marketplace (OLX opcional)

## 📄 Licença

Distribuído sob a licença MIT. Veja [`LICENSE`](LICENSE).
