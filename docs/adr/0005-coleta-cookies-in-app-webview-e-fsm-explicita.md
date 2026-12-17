# ADR-0005: Coleta de Cookies In-App via WebView Nativa (`CookieBridge`) & FSMs Explícitas

- **Status:** Aceito
- **Data:** 2026-12-16
- **Substitui parcialmente:** [ADR-0003](0003-rpa-worker-tailscale-sem-cookies-nuvem.md) (mecanismo de captura interativa: remove noVNC/VNC mantendo **Zero Cookies na Nuvem**)
- **Contexto / Escopo:** Coleta de sessões **Enjoei**, **Facebook Marketplace** e **OLX** (`modules/cookie-bridge/`, `src/components/InAppChannelLoginModal.tsx`, `src/domain/channelSessionMachine.ts`, `src/domain/probeMachine.ts`, `services/rpa-worker/`)

## Contexto e Problema
1. O fluxo anterior via `noVNC` + `expo-web-browser` apresentava falhas graves de usabilidade móvel (teclado virtual não abria de forma confiável no canvas VNC).
2. `canal_sessoes` gravava o estado transiente `'aguardando_login'` no Supabase durante a espera; qualquer shutdown, crash ou OOM do worker deixava o Enjoei preso ao abrir Configurações com badge *"Aguardando…"* e botão *"Cancelar"* sem nenhuma ação do usuário.
3. `RpaChannelsCard.tsx` e `configuracao.tsx` gerenciavam estados com múltiplos `useState` soltos em vez de máquinas de estado explícitas.

## Alternativas Consideradas
1. **Popup In-App (`react-native-webview`) + Módulo Nativo Local `CookieBridge` (Kotlin `CookieManager` / Swift `WKHTTPCookieStore`) + Staging no Worker via Tailscale HTTPS (Escolhida):** mantém experiência modal fluida dentro do app (teclado nativo, Safe Area, cadeado HTTPS, `BackHandler`), captura cookies `HttpOnly` reais (`xs`, `remember_user_token`), remove todo stack `noVNC`/`x11vnc`/`websockify`, e preserva **Zero Cookies na Nuvem**. Requer **Expo Development Build** (`com.postaai.app`), degradando com aviso seguro no Expo Go via `requireOptionalNativeModule`.
2. **Chrome Custom Tabs / `SFSafariViewController` (`expo-web-browser`):** bloqueiam leitura de cookies por fronteira de segurança do Android/iOS.
3. **WebView puro (`document.cookie`):** não enxerga cookies `HttpOnly`, falhando no Facebook (`xs`) e sessões protegidas.

## Decisão & Invariantes
- **Zero cookies na nuvem (preservado):** cookies capturados no celular são filtrados por allowlist estrita de sufixo de domínio e enviados exclusivamente via `POST https://<host>.ts.net/sessions/import-cookies` (Bearer JWT do `POSTA_AI_OWNER_USER_ID`, cap 64 KB).
- **Validação em Staging Isolado + RFC 6265bis:** o worker normaliza `expires` em **segundos Unix** (+30 dias padrão), aplica regras `__Host-`/`__Secure-`, valida os cookies em diretório `/tmp/posta-ai-import-*` com Patchright (`Xvfb :99`, `headless: false`) e só grava no perfil persistente `/data/profiles/<user>/<canal>` após confirmação real na `verifyUrl`.
- **Estado Durável vs Transiente:** `canal_sessoes` guarda apenas `'desconectado' | 'conectado' | 'expirado'`. O worker reconcilia linhas legadas `'aguardando_login'` antes de `server.listen()`, e `ChannelPanelMachineState` também reconcilia localmente durante a checagem passiva (`checking_status -> idle`).
- **Máquinas de Estado Explícitas:** `ChannelPanelMachineState`, `DiagnosticProbeState` e `BrowserSessionState` estendida seguem o padrão canônico de `authState.ts` (união discriminada + função pura `transition` + cobertura unitária).
- **Purga de Logout:** `executeExplicitLogoutPurge` limpa também os cookies do WebView (`clearAllWebViewCookies()`).

## Consequências e Rollback
- **Positivas:** elimina 100% do stack noVNC, resolve o teclado móvel, elimina o estado fantasma de `aguardando_login`, e reduz drasticamente a superfície de ataque (sem proxy HTTP/WS para VNC).
- **Requisito Operacional:** a coleta in-app de `HttpOnly` exige rodar o app em **Expo Development Build** (`npx expo run:android` ou `eas build --profile development`).
