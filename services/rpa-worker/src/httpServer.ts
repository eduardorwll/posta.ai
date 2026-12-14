import { randomBytes } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';

import type { WorkerConfig } from './config.ts';
import {
  HttpPayloadError,
  type InteractiveBrowserManager,
} from './interactiveBrowserManager.ts';
import type { EphemeralSessionStore, SupportedRpaChannel } from './sessionTokens.ts';
import {
  createVncUpgradeHandler,
  parseCookies,
  proxyVncHttp,
  VNC_COOKIE_NAME,
} from './vncProxy.ts';
import {
  buildVncAuthHandoffHtml,
  buildVncHtmlSecurityHeaders,
  buildVncSessionWrapperHtml,
} from './vncTemplates.ts';

const MAX_BODY_BYTES = 64 * 1024;

export interface WorkerServerDeps {
  config: Pick<
    WorkerConfig,
    'workerId' | 'ownerUserId' | 'tailscalePublicUrl' | 'novncPort' | 'activeChannels'
  >;
  sessionStore: EphemeralSessionStore;
  browserManager: Pick<
    InteractiveBrowserManager,
    | 'getState'
    | 'isShuttingDown'
    | 'isRecentlyAuthenticated'
    | 'recheckActiveSession'
    | 'launchSession'
    | 'cancelSession'
  >;
  authenticateBearer: (req: IncomingMessage) => Promise<{ userId: string } | null>;
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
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

export function createWorkerServer(deps: WorkerServerDeps): Server {
  const { config, sessionStore, browserManager, authenticateBearer } = deps;

  const requireOwnerAuth = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<{ userId: string } | null> => {
    const auth = await authenticateBearer(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Token Supabase inválido ou ausente.' });
      return null;
    }
    if (auth.userId !== config.ownerUserId) {
      sendJson(res, 403, { error: 'Este worker pertence a outro vendedor.' });
      return null;
    }
    return auth;
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const browserState = browserManager.getState();

      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, {
          ok: !browserManager.isShuttingDown(),
          worker_id: config.workerId,
          active_channels: config.activeChannels,
          browser_phase: browserState.phase,
          interactive_session: browserState.phase !== 'idle' ? browserState.canal : null,
          active_tickets: sessionStore.size(),
          active_vnc_grants: sessionStore.activeGrantsCount(),
        });
      }

      if (req.method === 'POST' && url.pathname === '/sessions/start') {
        const auth = await requireOwnerAuth(req, res);
        if (!auth) return;

        if (!config.tailscalePublicUrl || !config.tailscalePublicUrl.startsWith('https://')) {
          return sendJson(res, 503, {
            error: 'TAILSCALE_SERVE_URL (HTTPS) não configurada no worker.',
          });
        }

        const body = await readJsonBody(req);
        const canal = String(body.canal ?? '') as SupportedRpaChannel;
        if (!config.activeChannels.includes(canal)) {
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
          const already = await browserManager.recheckActiveSession(auth.userId, canal);
          if (already || browserManager.getState().phase === 'authenticated_flushing') {
            return sendJson(res, 200, { status: 'already_authenticated' });
          }

          const current = browserManager.getState();
          if (
            current.phase === 'awaiting_login' &&
            current.userId === auth.userId &&
            current.canal === canal
          ) {
            const reopenedTicket = sessionStore.issue(auth.userId, canal);
            return sendJson(res, 200, {
              status: 'interactive_required',
              session_url: `${config.tailscalePublicUrl}/vnc/auth?ticket=${reopenedTicket.token}`,
              expires_at: new Date(reopenedTicket.expiresAtMs).toISOString(),
            });
          }
        }

        const outcome = await browserManager.launchSession(auth.userId, canal);
        if (outcome === 'already_authenticated') {
          return sendJson(res, 200, { status: 'already_authenticated' });
        }

        const afterLaunch = browserManager.getState();
        if (
          afterLaunch.phase !== 'awaiting_login' ||
          afterLaunch.userId !== auth.userId ||
          afterLaunch.canal !== canal
        ) {
          return sendJson(res, 409, {
            error: 'A sessão interativa foi encerrada antes de liberar o acesso. Tente novamente.',
          });
        }

        const ticket = sessionStore.issue(auth.userId, canal);
        return sendJson(res, 200, {
          status: 'interactive_required',
          session_url: `${config.tailscalePublicUrl}/vnc/auth?ticket=${ticket.token}`,
          expires_at: new Date(ticket.expiresAtMs).toISOString(),
        });
      }

      if (req.method === 'POST' && url.pathname === '/sessions/cancel') {
        const auth = await requireOwnerAuth(req, res);
        if (!auth) return;

        const body = await readJsonBody(req);
        const requestedCanal = typeof body.canal === 'string' ? body.canal : '';
        const result = await browserManager.cancelSession(requestedCanal);

        if (result.alreadyAuthenticated) {
          return sendJson(res, 200, { ok: true, already_authenticated: true });
        }
        return sendJson(res, 200, { ok: true, cancelled: result.cancelled });
      }

      if (req.method === 'GET' && url.pathname === '/vnc/auth') {
        const candidateTicket = url.searchParams.get('ticket') ?? '';
        const exchanged = sessionStore.exchangeForVncGrant(candidateTicket, config.ownerUserId);
        if (!exchanged.valid) {
          return sendJson(res, 403, {
            error: 'Link de sessão expirado ou já utilizado. Solicite uma nova conexão no app.',
            reason: exchanged.reason,
          });
        }

        const isHttps = config.tailscalePublicUrl.startsWith('https://');
        const cookieParts = [
          `${VNC_COOKIE_NAME}=${exchanged.grant.sessionId}`,
          'HttpOnly',
          'SameSite=Lax',
          'Path=/vnc',
          'Max-Age=600',
        ];
        if (isHttps) cookieParts.push('Secure');

        const nonce = randomBytes(16).toString('base64');
        res.writeHead(200, {
          ...buildVncHtmlSecurityHeaders(nonce),
          'Set-Cookie': cookieParts.join('; '),
        });
        res.end(buildVncAuthHandoffHtml(nonce));
        return;
      }

      if (url.pathname.startsWith('/vnc')) {
        const cookies = parseCookies(req.headers.cookie);
        const grant = sessionStore.validateVncGrant(cookies[VNC_COOKIE_NAME] ?? '');
        if (!grant) {
          return sendJson(res, 403, { error: 'Sessão noVNC não autorizada ou expirada.' });
        }

        if (req.method === 'GET' && url.pathname === '/vnc/session-status') {
          const authenticated =
            (browserState.phase === 'authenticated_flushing' &&
              browserState.canal === grant.canal) ||
            (browserState.phase === 'closing' &&
              browserState.authenticated &&
              browserState.canal === grant.canal) ||
            browserManager.isRecentlyAuthenticated(grant.canal);

          return sendJson(res, 200, {
            phase: browserState.phase,
            canal: grant.canal,
            authenticated,
          });
        }

        if (req.method === 'GET' && url.pathname === '/vnc/session') {
          const nonce = randomBytes(16).toString('base64');
          res.writeHead(200, buildVncHtmlSecurityHeaders(nonce));
          res.end(buildVncSessionWrapperHtml(grant.canal, nonce));
          return;
        }

        proxyVncHttp(req, res, `${url.pathname}${url.search}`, config.novncPort, () => {
          sendJson(res, 502, { error: 'Serviço noVNC interno indisponível.' });
        });
        return;
      }

      return sendJson(res, 404, { error: 'Rota não encontrada.' });
    } catch (err) {
      if (err instanceof HttpPayloadError) {
        return sendJson(res, err.statusCode, { error: err.message });
      }
      console.error('[rpa-worker] Erro interno no servidor HTTP:', err);
      return sendJson(res, 500, { error: 'Erro interno no worker.' });
    }
  });

  server.requestTimeout = 45_000;
  server.headersTimeout = 15_000;
  server.on('upgrade', createVncUpgradeHandler(sessionStore, config.novncPort));
  return server;
}
