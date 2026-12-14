import { afterEach, describe, expect, it } from 'bun:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { loadWorkerConfig, normalizeTailscaleServeUrl } from '../src/config.ts';
import { createWorkerServer } from '../src/httpServer.ts';
import {
  INITIAL_BROWSER_SESSION_STATE,
  type BrowserSessionState,
} from '../src/sessionMachine.ts';
import { EphemeralSessionStore, type SupportedRpaChannel } from '../src/sessionTokens.ts';
import { parseCookies } from '../src/vncProxy.ts';

function startTestServer(options: {
  ownerUserId?: string;
  authUserId?: string | null;
  launchOutcome?: 'already_authenticated' | 'awaiting_login';
  initialPhase?: BrowserSessionState;
} = {}) {
  const ownerUserId = options.ownerUserId ?? 'owner-1';
  const sessionStore = new EphemeralSessionStore();
  let state: BrowserSessionState = options.initialPhase ?? INITIAL_BROWSER_SESSION_STATE;
  let cancelCalledWith: string | null = null;

  const browserManager = {
    getState: () => state,
    isShuttingDown: () => false,
    isRecentlyAuthenticated: () => false,
    recheckActiveSession: async () => false,
    launchSession: async (userId: string, canal: SupportedRpaChannel) => {
      if (options.launchOutcome === 'already_authenticated') {
        return 'already_authenticated' as const;
      }
      state = {
        phase: 'awaiting_login',
        userId,
        canal,
        startedAtMs: Date.now(),
      };
      return 'awaiting_login' as const;
    },
    cancelSession: async (requestedCanal: string) => {
      cancelCalledWith = requestedCanal;
      if (state.phase === 'authenticated_flushing') {
        return { cancelled: false, alreadyAuthenticated: true };
      }
      if (state.phase === 'idle') {
        return { cancelled: false };
      }
      state = INITIAL_BROWSER_SESSION_STATE;
      return { cancelled: true };
    },
  };

  const server = createWorkerServer({
    config: {
      workerId: 'worker-test',
      ownerUserId,
      tailscalePublicUrl: 'https://test-host.tailnet.ts.net',
      novncPort: 6080,
      activeChannels: ['enjoei', 'facebook_marketplace'],
    },
    sessionStore,
    browserManager,
    authenticateBearer: async (req) => {
      if (options.authUserId === null) return null;
      const auth = req.headers.authorization;
      if (auth === 'Bearer valid-token') {
        return { userId: options.authUserId ?? ownerUserId };
      }
      return null;
    },
  });

  return new Promise<{
    server: Server;
    baseUrl: string;
    sessionStore: EphemeralSessionStore;
    getCancelCalledWith: () => string | null;
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        sessionStore,
        getCancelCalledWith: () => cancelCalledWith,
      });
    });
  });
}

describe('RPA Worker HTTP Server & Config', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolve) => {
            srv.close(() => resolve());
          })
      )
    );
  });

  it('loadWorkerConfig exige env obrigatória sem process.exit e normaliza URL Tailscale', () => {
    expect(() => loadWorkerConfig({})).toThrow('SUPABASE_URL');
    expect(normalizeTailscaleServeUrl('rwll-desktop.taild3cdba.ts.net/')).toBe(
      'https://rwll-desktop.taild3cdba.ts.net'
    );
    expect(normalizeTailscaleServeUrl('http://localhost:3333')).toBe('');

    const cfg = loadWorkerConfig({
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      POSTA_AI_OWNER_USER_ID: 'owner-1',
      TAILSCALE_SERVE_URL: 'box.tailnet.ts.net',
      ENABLE_OLX: 'false',
    });
    expect(cfg.tailscalePublicUrl).toBe('https://box.tailnet.ts.net');
    expect(cfg.activeChannels).toEqual(['enjoei', 'facebook_marketplace']);
  });

  it('parseCookies tolera encodings inválidos sem lançar URIError', () => {
    const parsed = parseCookies('bad=%E0%A4%A; posta_vnc_grant=ok%20value');
    expect(parsed.bad).toBe('%E0%A4%A');
    expect(parsed.posta_vnc_grant).toBe('ok value');
  });

  it('GET /health e POST /sessions/start validam auth, tenant, canal, fast-path e idempotência', async () => {
    const { server, baseUrl } = await startTestServer();
    servers.push(server);

    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { ok: boolean; browser_phase: string };
    expect(healthBody.ok).toBe(true);
    expect(healthBody.browser_phase).toBe('idle');

    // Sem token -> 401
    const unauth = await fetch(`${baseUrl}/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(unauth.status).toBe(401);

    // Canal desabilitado -> 400
    const badChannel = await fetch(`${baseUrl}/sessions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'olx' }),
    });
    expect(badChannel.status).toBe(400);

    // Inicia sessão interativa
    const started = await fetch(`${baseUrl}/sessions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(started.status).toBe(200);
    const startJson = (await started.json()) as { status: string; session_url: string };
    expect(startJson.status).toBe('interactive_required');
    expect(startJson.session_url).toContain('/vnc/auth?ticket=');

    // Reabertura idempotente no mesmo canal
    const reopened = await fetch(`${baseUrl}/sessions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(reopened.status).toBe(200);

    // Outro usuário -> 403
    const otherOwner = await startTestServer({ ownerUserId: 'owner-1', authUserId: 'other-user' });
    servers.push(otherOwner.server);
    const forbidden = await fetch(`${otherOwner.baseUrl}/sessions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(forbidden.status).toBe(403);
  });

  it('POST /sessions/start suporta fast-path already_authenticated e /sessions/cancel libera sessão', async () => {
    const fast = await startTestServer({ launchOutcome: 'already_authenticated' });
    servers.push(fast.server);

    const fastRes = await fetch(`${fast.baseUrl}/sessions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(fastRes.status).toBe(200);
    expect(await fastRes.json()).toEqual({ status: 'already_authenticated' });

    const active = await startTestServer({
      initialPhase: {
        phase: 'awaiting_login',
        userId: 'owner-1',
        canal: 'enjoei',
        startedAtMs: Date.now(),
      },
    });
    servers.push(active.server);

    const cancelRes = await fetch(`${active.baseUrl}/sessions/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(cancelRes.status).toBe(200);
    expect(await cancelRes.json()).toEqual({ ok: true, cancelled: true });
    expect(active.getCancelCalledWith()).toBe('enjoei');
  });

  it('GET /vnc/auth emite cookie HttpOnly + CSP nonce e /vnc/session + /vnc/session-status validam grant', async () => {
    const { server, baseUrl, sessionStore } = await startTestServer({
      initialPhase: {
        phase: 'awaiting_login',
        userId: 'owner-1',
        canal: 'enjoei',
        startedAtMs: Date.now(),
      },
    });
    servers.push(server);

    const ticket = sessionStore.issue('owner-1', 'enjoei');
    const authRes = await fetch(`${baseUrl}/vnc/auth?ticket=${ticket.token}`);
    expect(authRes.status).toBe(200);
    const setCookie = authRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Secure');
    expect(authRes.headers.get('x-content-type-options')).toBe('nosniff');
    const csp = authRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'nonce-");
    expect(csp).toContain("frame-ancestors 'none'");
    const handoffHtml = await authRes.text();
    expect(handoffHtml).toContain('nonce="');

    // Replay do ticket -> 403
    const replayRes = await fetch(`${baseUrl}/vnc/auth?ticket=${ticket.token}`);
    expect(replayRes.status).toBe(403);

    const cookiePair = setCookie.split(';')[0] ?? '';

    const sessionHtmlRes = await fetch(`${baseUrl}/vnc/session`, {
      headers: { Cookie: cookiePair },
    });
    expect(sessionHtmlRes.status).toBe(200);
    expect(sessionHtmlRes.headers.get('content-security-policy')).toContain("frame-src 'self' about:");
    expect(await sessionHtmlRes.text()).toContain('/vnc/vnc.html');

    const statusRes = await fetch(`${baseUrl}/vnc/session-status`, {
      headers: { Cookie: cookiePair },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      phase: 'awaiting_login',
      canal: 'enjoei',
      authenticated: false,
    });

    // Sem cookie -> 403
    const deniedRes = await fetch(`${baseUrl}/vnc/session-status`);
    expect(deniedRes.status).toBe(403);
  });
});
