import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import { mkdir, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { createClient } from '@supabase/supabase-js';

import {
  CHANNEL_LOGIN_SPECS,
  getEnabledChannels,
  isAuthenticatedChannelSession,
} from './channelDetectors.ts';
import {
  INITIAL_BROWSER_SESSION_STATE,
  transitionBrowserSession,
  type BrowserSessionState,
} from './sessionMachine.ts';
import { EphemeralSessionStore, type SupportedRpaChannel } from './sessionTokens.ts';

function normalizeTailscaleServeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:') return '';
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return '';
    if (!trimmed.includes('://') && !host.endsWith('.ts.net')) return '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const OWNER_USER_ID = process.env.POSTA_AI_OWNER_USER_ID ?? '';
const TAILSCALE_PUBLIC_URL = normalizeTailscaleServeUrl(process.env.TAILSCALE_SERVE_URL ?? '');
const PROFILES_DIR = process.env.PROFILES_DIR ?? '/data/profiles';
const WORKER_PORT = Number(process.env.WORKER_PORT ?? 3333);
const NOVNC_PORT = Number(process.env.NOVNC_PORT ?? 6080);
const WORKER_ID = process.env.WORKER_ID ?? `worker-${hostname()}`;
const ENABLE_OLX = (process.env.ENABLE_OLX ?? 'true').toLowerCase() !== 'false';
const ENABLE_JOB_POLLING = (process.env.ENABLE_JOB_POLLING ?? 'false').toLowerCase() === 'true';

const ACTIVE_CHANNELS = getEnabledChannels(ENABLE_OLX);
const MAX_BODY_BYTES = 64 * 1024;
const VNC_COOKIE_NAME = 'posta_vnc_grant';
const INTERACTIVE_SESSION_TIMEOUT_MS = 5 * 60 * 1000;
const AUTH_FLUSH_DELAY_MS = 4_000;
const SUPABASE_TIMEOUT_MS = 15_000;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !OWNER_USER_ID) {
  console.error(
    '[rpa-worker] Defina SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e POSTA_AI_OWNER_USER_ID no .env do worker.'
  );
  process.exit(1);
}

const sessionStore = new EphemeralSessionStore();

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  global: {
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      }),
  },
});

type CloseReason = 'timeout' | 'error' | 'user_cancelled';

let browserState: BrowserSessionState = INITIAL_BROWSER_SESSION_STATE;
let activeCloseHandler: ((errorMessage?: string, reason?: CloseReason) => Promise<void>) | null = null;
let activeRecheckAuth: (() => Promise<boolean>) | null = null;
let inFlightLaunchPromise: Promise<void> | null = null;
let shuttingDown = false;
let heartbeatInFlight = false;
let pollInFlight = false;
const lastAuthenticatedByChannel = new Map<SupportedRpaChannel, number>();

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

class HttpPayloadError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpPayloadError(413, 'Payload excede o limite permitido (64 KB).');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpPayloadError(400, 'Corpo JSON deve ser um objeto.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpPayloadError) throw err;
    throw new HttpPayloadError(400, 'JSON inválido no corpo da requisição.');
  }
}

async function ensureProfileDir(userId: string, canal: SupportedRpaChannel): Promise<string> {
  const safeUser = userId.replace(/[^a-zA-Z0-9-]/g, '');
  const dir = join(PROFILES_DIR, safeUser, canal);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await Promise.all([
    rm(join(dir, 'SingletonLock'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonSocket'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonCookie'), { force: true }).catch(() => {}),
  ]);
  return dir;
}

async function authenticateBearer(req: IncomingMessage): Promise<{ userId: string } | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id };
}

function buildVncAuthHandoffHtml(): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>Conectando canal — posta.ai</title>
  <style>
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #111A18; color: #EDF5F1; font-family: system-ui, -apple-system, sans-serif; padding: 24px; text-align: center; }
    a { color: #9BDAC1; font-weight: 700; }
  </style>
</head>
<body>
  <div>
    <p>Abrindo tela de login do canal…</p>
    <p><a href="/vnc/session">Toque aqui se não abrir automaticamente</a></p>
  </div>
  <script>window.location.replace('/vnc/session');</script>
</body>
</html>`;
}

function buildVncSessionWrapperHtml(canal: SupportedRpaChannel): string {
  const safeChannelLabel =
    canal === 'facebook_marketplace' ? 'Facebook Marketplace' : canal === 'olx' ? 'OLX' : 'Enjoei';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>Conectar ${safeChannelLabel} — posta.ai</title>
  <style>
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
  <script>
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
        if (frameWrap) frameWrap.style.display = 'none';
        if (card) card.className = 'card ' + kind;
        if (badge) badge.textContent = badgeText;
        if (title) title.textContent = heading;
        if (msg) msg.textContent = detail;
        if (screen) screen.style.display = 'flex';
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

/**
 * Abre o perfil persistente `(userId, canal)` em viewport mobile (`430x900`)
 * governado pela máquina explícita `BrowserSessionState`:
 * `idle -> launching (síncrono!) -> awaiting_login <-> verifying -> authenticated_flushing -> closing -> idle`.
 */
async function launchInteractiveLoginSession(
  userId: string,
  canal: SupportedRpaChannel
): Promise<'already_authenticated' | 'awaiting_login'> {
  if (shuttingDown) {
    throw new HttpPayloadError(503, 'Worker em encerramento.');
  }

  // Trava síncrona ANTES do primeiro `await` — elimina corrida de SingletonLock
  const begin = transitionBrowserSession(browserState, {
    type: 'BEGIN_LAUNCH',
    userId,
    canal,
    nowMs: Date.now(),
  });
  if (!begin.accepted) {
    const busyCanal = browserState.phase !== 'idle' ? browserState.canal : canal;
    throw new HttpPayloadError(
      409,
      `Já existe uma sessão interativa em andamento (${busyCanal}). Conclua ou aguarde o encerramento.`
    );
  }
  browserState = begin.state;

  let context: {
    pages: () => unknown[];
    newPage: () => Promise<unknown>;
    cookies: () => Promise<{ name: string; value: string; domain?: string }[]>;
    close: () => Promise<void>;
    on: (event: string, listener: () => void) => void;
  } | null = null;
  let sessionTimeoutId: ReturnType<typeof setTimeout> | null = null;
  let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;

  const closeSession = async (errorMessage?: string, reason?: CloseReason) => {
    const closing = transitionBrowserSession(browserState, { type: 'BEGIN_CLOSE' });
    if (!closing.accepted || closing.state.phase !== 'closing') {
      return;
    }
    browserState = closing.state;
    const wasAuthenticated = closing.state.authenticated;

    if (sessionTimeoutId) {
      clearTimeout(sessionTimeoutId);
      sessionTimeoutId = null;
    }
    if (flushTimeoutId) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
    }

    activeRecheckAuth = null;
    sessionStore.revokeAllForUserChannel(userId, canal);

    if (context) {
      const ctxToClose = context;
      context = null;
      await ctxToClose.close().catch(() => {});
    }

    if (!wasAuthenticated) {
      if (reason === 'user_cancelled') {
        await supabaseAdmin
          .from('canal_sessoes')
          .upsert(
            {
              user_id: userId,
              canal,
              status: 'desconectado',
              ultimo_erro: null,
            },
            { onConflict: 'user_id,canal' }
          )
          .catch(() => {});
      } else if (errorMessage) {
        await supabaseAdmin
          .from('canal_sessoes')
          .upsert(
            {
              user_id: userId,
              canal,
              status: 'expirado',
              ultimo_erro: errorMessage,
            },
            { onConflict: 'user_id,canal' }
          )
          .catch(() => {});
      }
    }

    activeCloseHandler = null;
    browserState = transitionBrowserSession(browserState, { type: 'FINISH_CLOSE' }).state;
  };

  activeCloseHandler = closeSession;

  const persistAuthenticatedSession = async () => {
    if (sessionTimeoutId) {
      clearTimeout(sessionTimeoutId);
      sessionTimeoutId = null;
    }
    lastAuthenticatedByChannel.set(canal, Date.now());

    await supabaseAdmin.from('canal_sessoes').upsert(
      {
        user_id: userId,
        canal,
        status: 'conectado',
        ultima_validacao_at: new Date().toISOString(),
        ultimo_erro: null,
      },
      { onConflict: 'user_id,canal' }
    );

    await supabaseAdmin
      .from('publicacao_jobs')
      .update({ status: 'queued' })
      .eq('user_id', userId)
      .eq('canal', canal)
      .eq('status', 'aguardando_reauth');
  };

  const verifyAuthState = async (candidateUrl: string) => {
    const nav = transitionBrowserSession(browserState, {
      type: 'NAVIGATION_DETECTED',
      url: candidateUrl,
    });
    browserState = nav.state;
    if (!nav.accepted || !context) return;

    let urlToCheck: string | null = candidateUrl;
    while (urlToCheck && context && browserState.phase === 'verifying') {
      try {
        const cookies = await context.cookies();
        if (browserState.phase !== 'verifying') {
          return;
        }

        if (isAuthenticatedChannelSession(canal, urlToCheck, cookies)) {
          const authDone = transitionBrowserSession(browserState, {
            type: 'VERIFY_AUTHENTICATED',
          });
          browserState = authDone.state;
          if (!authDone.accepted) return;

          await persistAuthenticatedSession();

          flushTimeoutId = setTimeout(() => {
            void closeSession();
          }, AUTH_FLUSH_DELAY_MS);
          return;
        }

        const unauth = transitionBrowserSession(browserState, {
          type: 'VERIFY_UNAUTHENTICATED',
        });
        browserState = unauth.state;

        if (unauth.recheckUrl) {
          const nextCheck = transitionBrowserSession(browserState, {
            type: 'NAVIGATION_DETECTED',
            url: unauth.recheckUrl,
          });
          browserState = nextCheck.state;
          urlToCheck = nextCheck.accepted ? unauth.recheckUrl : null;
        } else {
          urlToCheck = null;
        }
      } catch (err) {
        console.error('[rpa-worker] Erro ao verificar conclusão de login:', err);
        const fallback = transitionBrowserSession(browserState, {
          type: 'VERIFY_UNAUTHENTICATED',
        });
        browserState = fallback.state;
        urlToCheck = null;
      }
    }
  };

  const launchTask = (async (): Promise<'already_authenticated' | 'awaiting_login'> => {
    try {
      const spec = CHANNEL_LOGIN_SPECS[canal];
      const { chromium } = await import('patchright');
      if (shuttingDown) throw new Error('Worker encerrado durante inicialização.');

      const profileDir = await ensureProfileDir(userId, canal);
      if (shuttingDown) throw new Error('Worker encerrado durante preparação do perfil.');

      await supabaseAdmin.from('canal_sessoes').upsert(
        {
          user_id: userId,
          canal,
          status: 'aguardando_login',
          ultimo_erro: null,
        },
        { onConflict: 'user_id,canal' }
      );
      if (shuttingDown) throw new Error('Worker encerrado antes de abrir o navegador.');

      const launchedContext = await chromium.launchPersistentContext(profileDir, {
        headless: false,
        viewport: { width: 430, height: 900 },
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--kiosk',
          '--window-position=0,0',
          '--window-size=430,900',
        ],
      });
      context = launchedContext as unknown as typeof context;

      if (shuttingDown) {
        throw new Error('Worker encerrado logo após abrir o navegador.');
      }

      const page = launchedContext.pages()[0] ?? (await launchedContext.newPage());

      // Conecta o listener antes do goto para não perder redirecionamentos imediatos
      page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame()) return;
        void verifyAuthState(frame.url());
      });

      await page.goto(spec.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});

      if (shuttingDown) {
        throw new Error('Worker encerrado após carregamento da página de login.');
      }

      const initialCookies = await launchedContext.cookies();
      if (isAuthenticatedChannelSession(canal, page.url(), initialCookies)) {
        const readyFast = transitionBrowserSession(browserState, { type: 'LAUNCH_READY' });
        if (readyFast.accepted) browserState = readyFast.state;
        const navFast = transitionBrowserSession(browserState, {
          type: 'NAVIGATION_DETECTED',
          url: page.url(),
        });
        if (navFast.accepted) browserState = navFast.state;
        const authFast = transitionBrowserSession(browserState, {
          type: 'VERIFY_AUTHENTICATED',
        });
        if (authFast.accepted) browserState = authFast.state;

        await persistAuthenticatedSession();
        await closeSession();
        return 'already_authenticated';
      }

      const ready = transitionBrowserSession(browserState, { type: 'LAUNCH_READY' });
      if (!ready.accepted) {
        throw new Error('Sessão foi cancelada antes de ficar pronta.');
      }
      browserState = ready.state;

      sessionTimeoutId = setTimeout(() => {
        void closeSession('Tempo limite de 5 minutos esgotado antes de concluir o login.', 'timeout');
      }, INTERACTIVE_SESSION_TIMEOUT_MS);

      activeRecheckAuth = async () => {
        if (browserState.phase === 'authenticated_flushing') return true;
        if (browserState.phase !== 'awaiting_login' && browserState.phase !== 'verifying') {
          return false;
        }
        await verifyAuthState(page.url());
        return browserState.phase === 'authenticated_flushing';
      };

      launchedContext.on('close', () => {
        void closeSession('Navegador encerrado antes de confirmar o login.', 'error');
      });

      return 'awaiting_login';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao abrir página de login do canal.';
      await closeSession(msg, 'error');
      throw new HttpPayloadError(502, `Não foi possível abrir o navegador para ${canal}: ${msg}`);
    } finally {
      inFlightLaunchPromise = null;
    }
  })();

  inFlightLaunchPromise = launchTask.then(
    () => undefined,
    () => undefined
  );
  return await launchTask;
}

function proxyVncHttp(req: IncomingMessage, res: ServerResponse, pathnameAndQuery: string) {
  const targetPath = pathnameAndQuery.replace(/^\/vnc/, '') || '/';
  const upstreamReq = httpRequest(
    {
      hostname: '127.0.0.1',
      port: NOVNC_PORT,
      path: targetPath,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${NOVNC_PORT}`,
      },
      timeout: 30_000,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('error', () => {
    sendJson(res, 502, { error: 'Serviço noVNC interno indisponível.' });
  });

  req.pipe(upstreamReq);
}

function handleVncUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  if (!url.pathname.startsWith('/vnc')) {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const grant = sessionStore.validateVncGrant(cookies[VNC_COOKIE_NAME] ?? '');
  if (!grant) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const upstreamSocket: Socket = netConnect(NOVNC_PORT, '127.0.0.1', () => {
    const upstreamPath = (url.pathname.replace(/^\/vnc/, '') || '/websockify') + url.search;
    const headerLines = [`GET ${upstreamPath} HTTP/1.1`];
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (key.toLowerCase() === 'host') {
        headerLines.push(`host: 127.0.0.1:${NOVNC_PORT}`);
      } else if (Array.isArray(value)) {
        for (const v of value) headerLines.push(`${key}: ${v}`);
      } else {
        headerLines.push(`${key}: ${value}`);
      }
    }
    upstreamSocket.write(`${headerLines.join('\r\n')}\r\n\r\n`);
    if (head.length > 0) {
      upstreamSocket.write(head);
    }
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });

  upstreamSocket.on('error', () => {
    socket.destroy();
  });
  socket.on('error', () => {
    upstreamSocket.destroy();
  });
}

async function publishHeartbeat() {
  if (heartbeatInFlight || shuttingDown) return;
  heartbeatInFlight = true;
  try {
    const { error } = await supabaseAdmin.from('worker_heartbeat').upsert(
      {
        user_id: OWNER_USER_ID,
        worker_id: WORKER_ID,
        hostname: hostname(),
        tailscale_url: TAILSCALE_PUBLIC_URL || null,
        last_seen_at: new Date().toISOString(),
        active_channels: ACTIVE_CHANNELS,
      },
      { onConflict: 'user_id,worker_id' }
    );
    if (error) {
      console.warn('[rpa-worker] Falha ao atualizar heartbeat:', error.message);
    }
  } catch (err) {
    console.warn('[rpa-worker] Exceção ao publicar heartbeat:', err);
  } finally {
    heartbeatInFlight = false;
  }
}

async function pollPublicationQueue() {
  if (!ENABLE_JOB_POLLING || pollInFlight || shuttingDown || browserState.phase !== 'idle') return;
  pollInFlight = true;
  try {
    const { data: claimed, error } = await supabaseAdmin.rpc('claim_next_publication_job', {
      p_worker_id: WORKER_ID,
      p_user_id: OWNER_USER_ID,
      p_lease_seconds: 300,
      p_allowed_channels: ACTIVE_CHANNELS,
    });

    if (error) {
      console.warn('[rpa-worker] Erro ao consultar fila de publicação:', error.message);
      return;
    }
    if (!Array.isArray(claimed) || claimed.length === 0) {
      return;
    }

    const job = claimed[0] as { id: string; canal: SupportedRpaChannel; produto_id: string };
    console.log(`[rpa-worker] Job reivindicado: ${job.id} (${job.canal} / produto ${job.produto_id})`);
    // Os publicadores Enjoei, Facebook Marketplace e OLX opcional serão acoplados na Task R23.
  } catch (err) {
    console.warn('[rpa-worker] Exceção no polling da fila:', err);
  } finally {
    pollInFlight = false;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: !shuttingDown,
        worker_id: WORKER_ID,
        active_channels: ACTIVE_CHANNELS,
        browser_phase: browserState.phase,
        interactive_session: browserState.phase !== 'idle' ? browserState.canal : null,
        active_tickets: sessionStore.size(),
        active_vnc_grants: sessionStore.activeGrantsCount(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/sessions/start') {
      const auth = await authenticateBearer(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Token Supabase inválido ou ausente.' });
      }
      if (auth.userId !== OWNER_USER_ID) {
        return sendJson(res, 403, { error: 'Este worker pertence a outro vendedor.' });
      }
      if (!TAILSCALE_PUBLIC_URL || !TAILSCALE_PUBLIC_URL.startsWith('https://')) {
        return sendJson(res, 503, {
          error: 'TAILSCALE_SERVE_URL (HTTPS) não configurada no worker.',
        });
      }

      const body = await readJsonBody(req);
      const canal = String(body.canal ?? '') as SupportedRpaChannel;
      if (!ACTIVE_CHANNELS.includes(canal)) {
        return sendJson(res, 400, {
          error: `Canal "${canal}" indisponível ou desabilitado neste worker.`,
        });
      }

      // Reabertura idempotente caso já exista janela aguardando login no mesmo (userId, canal)
      if (
        (browserState.phase === 'awaiting_login' ||
          browserState.phase === 'verifying' ||
          browserState.phase === 'authenticated_flushing') &&
        browserState.userId === auth.userId &&
        browserState.canal === canal
      ) {
        if (activeRecheckAuth) {
          const already = await activeRecheckAuth();
          if (already) {
            return sendJson(res, 200, { status: 'already_authenticated' });
          }
        }
        if (browserState.phase === 'authenticated_flushing') {
          return sendJson(res, 200, { status: 'already_authenticated' });
        }
        if (
          browserState.phase === 'awaiting_login' &&
          browserState.userId === auth.userId &&
          browserState.canal === canal
        ) {
          const reopenedTicket = sessionStore.issue(auth.userId, canal);
          return sendJson(res, 200, {
            status: 'interactive_required',
            session_url: `${TAILSCALE_PUBLIC_URL}/vnc/auth?ticket=${reopenedTicket.token}`,
            expires_at: new Date(reopenedTicket.expiresAtMs).toISOString(),
          });
        }
      }

      const outcome = await launchInteractiveLoginSession(auth.userId, canal);
      if (outcome === 'already_authenticated') {
        return sendJson(res, 200, { status: 'already_authenticated' });
      }

      // Garante que a sessão permaneceu ativa após o launch antes de emitir o ticket
      if (
        browserState.phase !== 'awaiting_login' ||
        browserState.userId !== auth.userId ||
        browserState.canal !== canal
      ) {
        return sendJson(res, 409, {
          error: 'A sessão interativa foi encerrada antes de liberar o acesso. Tente novamente.',
        });
      }

      const ticket = sessionStore.issue(auth.userId, canal);

      return sendJson(res, 200, {
        status: 'interactive_required',
        session_url: `${TAILSCALE_PUBLIC_URL}/vnc/auth?ticket=${ticket.token}`,
        expires_at: new Date(ticket.expiresAtMs).toISOString(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/sessions/cancel') {
      const auth = await authenticateBearer(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Token Supabase inválido ou ausente.' });
      }
      if (auth.userId !== OWNER_USER_ID) {
        return sendJson(res, 403, { error: 'Este worker pertence a outro vendedor.' });
      }

      const body = await readJsonBody(req);
      const requestedCanal = typeof body.canal === 'string' ? body.canal : '';

      if (browserState.phase === 'authenticated_flushing') {
        return sendJson(res, 200, { ok: true, already_authenticated: true });
      }
      if (browserState.phase === 'idle') {
        return sendJson(res, 200, { ok: true, cancelled: false });
      }
      if (requestedCanal && browserState.canal !== requestedCanal) {
        return sendJson(res, 409, {
          error: `Outro canal (${browserState.canal}) está em andamento no momento.`,
        });
      }

      if (activeCloseHandler) {
        await activeCloseHandler(undefined, 'user_cancelled');
      }
      return sendJson(res, 200, { ok: true, cancelled: true });
    }

    if (req.method === 'GET' && url.pathname === '/vnc/auth') {
      const candidateTicket = url.searchParams.get('ticket') ?? '';
      const exchanged = sessionStore.exchangeForVncGrant(candidateTicket, OWNER_USER_ID);
      if (!exchanged.valid) {
        return sendJson(res, 403, {
          error: 'Link de sessão expirado ou já utilizado. Solicite uma nova conexão no app.',
          reason: exchanged.reason,
        });
      }

      const isHttps = TAILSCALE_PUBLIC_URL.startsWith('https://');
      const cookieParts = [
        `${VNC_COOKIE_NAME}=${exchanged.grant.sessionId}`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/vnc',
        'Max-Age=600',
      ];
      if (isHttps) cookieParts.push('Secure');

      res.writeHead(200, {
        'Set-Cookie': cookieParts.join('; '),
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(buildVncAuthHandoffHtml());
      return;
    }

    if (url.pathname.startsWith('/vnc')) {
      const cookies = parseCookies(req.headers.cookie);
      const grant = sessionStore.validateVncGrant(cookies[VNC_COOKIE_NAME] ?? '');
      if (!grant) {
        return sendJson(res, 403, { error: 'Sessão noVNC não autorizada ou expirada.' });
      }

      if (req.method === 'GET' && url.pathname === '/vnc/session-status') {
        const recentAuthMs = lastAuthenticatedByChannel.get(grant.canal) ?? 0;
        const authenticated =
          (browserState.phase === 'authenticated_flushing' && browserState.canal === grant.canal) ||
          (browserState.phase === 'closing' &&
            browserState.authenticated &&
            browserState.canal === grant.canal) ||
          Date.now() - recentAuthMs < 60_000;

        return sendJson(res, 200, {
          phase: browserState.phase,
          canal: grant.canal,
          authenticated,
        });
      }

      if (req.method === 'GET' && url.pathname === '/vnc/session') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        res.end(buildVncSessionWrapperHtml(grant.canal));
        return;
      }

      proxyVncHttp(req, res, `${url.pathname}${url.search}`);
      return;
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    if (err instanceof HttpPayloadError) {
      return sendJson(res, err.statusCode, { error: err.message });
    }
    const msg = err instanceof Error ? err.message : 'Erro interno no worker.';
    return sendJson(res, 500, { error: msg });
  }
});

server.requestTimeout = 45_000;
server.headersTimeout = 15_000;
server.on('upgrade', handleVncUpgrade);

const heartbeatTimer = setInterval(() => {
  void publishHeartbeat();
}, 60_000);

const pollTimer = setInterval(() => {
  void pollPublicationQueue();
}, 15_000);

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[rpa-worker] Recebido ${signal}. Encerrando sessões com segurança...`);
  clearInterval(heartbeatTimer);
  clearInterval(pollTimer);

  // Aguarda um eventual launch em curso abortar/fechar seu Chromium antes de encerrar
  if (inFlightLaunchPromise) {
    await inFlightLaunchPromise.catch(() => {});
  }
  if (activeCloseHandler) {
    await activeCloseHandler().catch(() => {});
  }

  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

server.listen(WORKER_PORT, '0.0.0.0', () => {
  console.log(
    `[rpa-worker] Escutando em 0.0.0.0:${WORKER_PORT} (worker_id=${WORKER_ID}, canais=${ACTIVE_CHANNELS.join(',')}, polling=${ENABLE_JOB_POLLING})`
  );
  void publishHeartbeat();
});
