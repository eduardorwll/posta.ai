import type { SupportedRpaChannel } from './sessionTokens.ts';

export function buildVncHtmlSecurityHeaders(nonce: string): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'nonce-${nonce}'`,
      "frame-src 'self' about:",
      "connect-src 'self'",
      "img-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  };
}

export function buildVncAuthHandoffHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>Conectando canal — posta.ai</title>
  <style nonce="${nonce}">
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #111A18; color: #EDF5F1; font-family: system-ui, -apple-system, sans-serif; padding: 24px; text-align: center; }
    a { color: #9BDAC1; font-weight: 700; }
  </style>
</head>
<body>
  <div>
    <p>Abrindo tela de login do canal…</p>
    <p><a href="/vnc/session">Toque aqui se não abrir automaticamente</a></p>
  </div>
  <script nonce="${nonce}">window.location.replace('/vnc/session');</script>
</body>
</html>`;
}

export function buildVncSessionWrapperHtml(
  canal: SupportedRpaChannel,
  nonce: string
): string {
  const safeChannelLabel =
    canal === 'facebook_marketplace' ? 'Facebook Marketplace' : canal === 'olx' ? 'OLX' : 'Enjoei';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>Conectar ${safeChannelLabel} — posta.ai</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100dvh; overflow: hidden; background: #111A18; color: #EDF5F1; font-family: system-ui, -apple-system, sans-serif; }
    #frame-wrap { width: 100%; height: 100dvh; display: flex; flex-direction: column; }
    iframe { border: 0; width: 100%; flex: 1; background: #111A18; }
    #status-screen { display: none; width: 100%; height: 100dvh; padding: 28px; align-items: center; justify-content: center; text-align: center; }
    .card { max-width: 360px; width: 100%; background: #182421; border: 1px solid #2E433D; border-radius: 18px; padding: 24px; }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-size: 13px; font-weight: 700; margin-bottom: 12px; }
    .ok .badge { background: #16352B; color: #9CE5C9; }
    .ended .badge { background: #3D1D20; color: #F7B2B7; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; color: #A5C0B6; font-size: 14px; line-height: 1.5; }
    .hidden, #frame-wrap.hidden { display: none; }
    .visible-flex, #status-screen.visible-flex { display: flex; }
  </style>
</head>
<body>
  <div id="frame-wrap">
    <iframe id="vnc-frame" src="/vnc/vnc.html?autoconnect=1&resize=scale&path=vnc/websockify" allow="clipboard-read; clipboard-write"></iframe>
  </div>
  <div id="status-screen">
    <div id="status-card" class="card">
      <div id="status-badge" class="badge"></div>
      <h1 id="status-title"></h1>
      <p id="status-msg"></p>
    </div>
  </div>
  <script nonce="${nonce}">
    (function () {
      var frameWrap = document.getElementById('frame-wrap');
      var vncFrame = document.getElementById('vnc-frame');
      var screen = document.getElementById('status-screen');
      var card = document.getElementById('status-card');
      var badge = document.getElementById('status-badge');
      var title = document.getElementById('status-title');
      var msg = document.getElementById('status-msg');
      var startedAt = Date.now();
      var failures = 0;
      var timer = null;

      function showTerminal(kind, badgeText, heading, detail) {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
        if (vncFrame) vncFrame.src = 'about:blank';
        if (frameWrap) frameWrap.className = 'hidden';
        if (card) card.className = 'card ' + kind;
        if (badge) badge.textContent = badgeText;
        if (title) title.textContent = heading;
        if (msg) msg.textContent = detail;
        if (screen) screen.className = 'visible-flex';
      }

      async function pollStatus() {
        if (Date.now() - startedAt > 315000) {
          showTerminal('ended', 'Tempo esgotado', 'Sessão expirada', 'Feche esta janela (✕) e toque novamente no canal no app.');
          return;
        }
        try {
          var res = await fetch('/vnc/session-status', { credentials: 'same-origin', cache: 'no-store' });
          if (res.status === 401 || res.status === 403) {
            showTerminal('ended', 'Encerrada', 'Sessão encerrada ou expirada', 'Feche esta janela (✕) e toque novamente no canal no app.');
            return;
          }
          if (!res.ok) {
            failures += 1;
            if (failures >= 3) {
              showTerminal('ended', 'Sem resposta', 'Conexão interrompida', 'Feche esta janela (✕) para voltar ao posta.ai e verificar o status.');
            }
            return;
          }
          failures = 0;
          var data = await res.json();
          if (data && data.authenticated === true) {
            showTerminal('ok', 'Conectado', 'Login confirmado!', 'Feche esta janela (✕) para voltar ao posta.ai.');
            return;
          }
          if (data && (data.phase === 'idle' || data.phase === 'closing')) {
            showTerminal('ended', 'Encerrada', 'Sessão encerrada', 'Feche esta janela (✕) e toque novamente no canal no app.');
          }
        } catch (err) {
          failures += 1;
          if (failures >= 3) {
            showTerminal('ended', 'Sem resposta', 'Conexão interrompida', 'Feche esta janela (✕) para voltar ao posta.ai.');
          }
        }
      }

      timer = setInterval(pollStatus, 1500);
    })();
  </script>
</body>
</html>`;
}
