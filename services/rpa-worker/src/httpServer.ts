import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';

import type { SimpleCookie, SupportedRpaChannel } from './channelDetectors.ts';
import { isPlaceholderOwnerUserId, type WorkerConfig } from './config.ts';
import { isLoopbackDirectRequest, renderPairHtml, type PairingSummary } from './pairingQr.ts';
import {
  HttpPayloadError,
  sanitizeErrorForLog,
  type BrowserSessionPersistence,
  type InteractiveBrowserManager,
} from './interactiveBrowserManager.ts';

const MAX_BODY_BYTES = 64 * 1024;

export interface WorkerServerDeps {
  config: Pick<WorkerConfig, 'workerId' | 'ownerUserId' | 'tailscalePublicUrl' | 'activeChannels' | 'serverMode'>;
  /** URI de pareamento já validada (ou `null` quando o QR foi omitido). */
  pairing?: { uri: string | null; summary: PairingSummary };
  browserManager: Pick<
    InteractiveBrowserManager,
    | 'getState'
    | 'isShuttingDown'
    | 'getProfilesSnapshot'
    | 'importAndVerifyCookies'
    | 'verifyStoredProfile'
  >;
  persistence: Pick<BrowserSessionPersistence, 'listPersistedSessions'>;
  authenticateBearer: (req: IncomingMessage) => Promise<{ userId: string } | null>;
  claimPendingOwner?: (userId: string) => void;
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
  const { config, browserManager, persistence, authenticateBearer, pairing, claimPendingOwner } = deps;

  const requireOwnerAuth = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<{ userId: string } | null> => {
    const auth = await authenticateBearer(req);
    if (!auth) {
      sendJson(res, 401, { error: 'Token Supabase inválido ou ausente.' });
      return null;
    }
    if (isPlaceholderOwnerUserId(config.ownerUserId)) {
      config.ownerUserId = auth.userId;
      claimPendingOwner?.(auth.userId);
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
          mode: config.serverMode,
          capabilities: ['cookie_import_v1'],
          worker_id: config.workerId,
          active_channels: config.activeChannels,
          browser_phase: browserState.phase,
          active_canal: browserState.phase !== 'idle' ? browserState.canal : null,
        });
      }

      if (req.method === 'GET' && url.pathname === '/pair') {
        if (!pairing || !isLoopbackDirectRequest(req)) {
          return sendJson(res, 403, { error: 'Acesso permitido apenas em loopback direto.' });
        }
        const html = await renderPairHtml(pairing.uri, pairing.summary);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        });
        return void res.end(html);
      }

      if (req.method === 'GET' && url.pathname === '/sessions/status') {
        const auth = await requireOwnerAuth(req, res);
        if (!auth) return;

        const [persisted, profiles] = await Promise.all([
          persistence.listPersistedSessions(auth.userId),
          browserManager.getProfilesSnapshot(auth.userId, config.activeChannels),
        ]);

        const channels: Record<string, unknown> = {};
        for (const canal of config.activeChannels) {
          channels[canal] = {
            ...persisted[canal],
            has_local_profile: profiles[canal]?.has_local_profile ?? false,
          };
        }

        return sendJson(res, 200, {
          ok: true,
          browser_phase: browserState.phase,
          active_canal: browserState.phase !== 'idle' ? browserState.canal : null,
          channels,
        });
      }

      if (req.method === 'POST' && url.pathname === '/sessions/import-cookies') {
        const auth = await requireOwnerAuth(req, res);
        if (!auth) return;

        const body = await readJsonBody(req);
        const canal = String(body.canal ?? '') as SupportedRpaChannel;
        if (!config.activeChannels.includes(canal)) {
          return sendJson(res, 400, {
            error: `Canal "${canal}" indisponível ou desabilitado neste worker.`,
          });
        }
        if (!Array.isArray(body.cookies) || body.cookies.length === 0) {
          return sendJson(res, 400, {
            error: 'Lista de cookies ausente ou vazia.',
          });
        }

        const result = await browserManager.importAndVerifyCookies(
          auth.userId,
          canal,
          body.cookies as SimpleCookie[]
        );

        if (result.authenticated) {
          return sendJson(res, 200, { status: 'connected' });
        }

        return sendJson(res, 200, {
          status: 'verification_failed',
          error:
            'Os cookies foram recebidos, mas o site pediu verificação adicional no computador. Tente confirmar novamente após concluir o login.',
        });
      }

      if (req.method === 'POST' && url.pathname === '/sessions/verify') {
        const auth = await requireOwnerAuth(req, res);
        if (!auth) return;

        const body = await readJsonBody(req);
        const canal = String(body.canal ?? '') as SupportedRpaChannel;
        if (!config.activeChannels.includes(canal)) {
          return sendJson(res, 400, {
            error: `Canal "${canal}" indisponível ou desabilitado neste worker.`,
          });
        }

        const outcome = await browserManager.verifyStoredProfile(auth.userId, canal);
        return sendJson(res, 200, {
          status: outcome.status,
          authenticated: outcome.authenticated,
        });
      }

      return sendJson(res, 404, { error: 'Rota não encontrada.' });
    } catch (err) {
      if (err instanceof HttpPayloadError) {
        return sendJson(res, err.statusCode, { error: err.message });
      }
      console.error(`[rpa-worker] Erro interno no servidor HTTP: ${sanitizeErrorForLog(err)}`);
      return sendJson(res, 500, { error: 'Erro interno no worker.' });
    }
  });

  server.requestTimeout = 45_000;
  server.headersTimeout = 15_000;
  return server;
}
