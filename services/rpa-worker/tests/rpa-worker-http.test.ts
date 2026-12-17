import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SupportedRpaChannel } from '../src/channelDetectors.ts';
import {
  PLACEHOLDER_OWNER_USER_ID,
  loadWorkerConfig,
  normalizeTailscaleServeUrl,
} from '../src/config.ts';
import { createWorkerServer } from '../src/httpServer.ts';
import {
  buildPairingUri,
  renderStartupBanner,
  type PairingSummary,
} from '../src/pairingQr.ts';
import {
  InteractiveBrowserManager,
  sanitizeErrorForLog,
  type BrowserContextLike,
  type BrowserSessionPersistence,
  type DurableChannelStatus,
  type PersistedChannelStatusInfo,
} from '../src/interactiveBrowserManager.ts';

async function startTestServer(options: {
  ownerUserId?: string;
  authUserId?: string | null;
  profilesDir?: string;
  launchPersistentContext?: (
    profileDir: string,
    opts: Record<string, unknown>
  ) => Promise<BrowserContextLike>;
  pairing?: { uri: string | null; summary: PairingSummary };
  persistedOverrides?: Partial<Record<SupportedRpaChannel, PersistedChannelStatusInfo>>;
} = {}) {
  const ownerUserId = options.ownerUserId ?? 'owner-1';
  const tempRoot = options.profilesDir ?? (await mkdtemp(join(tmpdir(), 'posta-worker-test-')));

  const persisted: Record<SupportedRpaChannel, PersistedChannelStatusInfo> = {
    enjoei: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
    facebook_marketplace: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
    olx: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
    ...options.persistedOverrides,
  };
  const requeued: SupportedRpaChannel[] = [];

  const persistence: BrowserSessionPersistence = {
    upsertSessionStatus: async ({ canal, status, ultimaValidacaoAt, ultimoErro }) => {
      persisted[canal] = {
        status,
        ultima_validacao_at: ultimaValidacaoAt ?? persisted[canal].ultima_validacao_at,
        ultimo_erro: ultimoErro,
      };
    },
    requeueReauthJobs: async (_userId, canal) => {
      requeued.push(canal);
    },
    reconcileStaleSessions: async () => 0,
    listPersistedSessions: async () => ({ ...persisted }),
  };

  const browserManager = new InteractiveBrowserManager({
    profilesDir: tempRoot,
    persistence,
    flushDelayMs: 0,
    launchPersistentContext:
      options.launchPersistentContext ??
      (async () => ({
        pages: () => [
          {
            goto: async () => {},
            waitForLoadState: async () => {},
            url: () => 'https://www.enjoei.com.br/vender',
          },
        ],
        newPage: async () => ({}),
        cookies: async () => [
          { name: 'enjoei_token', value: 'tok_live_123456', domain: '.enjoei.com.br' },
        ],
        addCookies: async () => {},
        close: async () => {},
      })),
  });

  const server = createWorkerServer({
    config: {
      workerId: 'worker-test',
      ownerUserId,
      tailscalePublicUrl: 'https://test-host.tailnet.ts.net',
      activeChannels: ['enjoei', 'facebook_marketplace'],
      serverMode: 'supabase_cloud',
    },
    pairing: options.pairing,
    browserManager,
    persistence,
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
    tempRoot: string;
    persisted: Record<SupportedRpaChannel, PersistedChannelStatusInfo>;
    requeued: SupportedRpaChannel[];
    browserManager: InteractiveBrowserManager;
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        tempRoot,
        persisted,
        requeued,
        browserManager,
      });
    });
  });
}

describe('RPA Worker HTTP Server, Staging Import & Config', () => {
  const servers: Server[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (srv) =>
          new Promise<void>((resolve) => {
            srv.close(() => resolve());
          })
      )
    );
    await Promise.all(
      tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {}))
    );
  });

  it('normalizeTailscaleServeUrl exige HTTPS válido e bloqueia loopback/HTTP', () => {
    expect(normalizeTailscaleServeUrl('my-pc.tailnet.ts.net/')).toBe('https://my-pc.tailnet.ts.net');
    expect(normalizeTailscaleServeUrl('https://my-pc.tailnet.ts.net///')).toBe(
      'https://my-pc.tailnet.ts.net'
    );
    expect(normalizeTailscaleServeUrl('http://my-pc.tailnet.ts.net')).toBe('');
    expect(normalizeTailscaleServeUrl('https://127.0.0.1:3333')).toBe('');
    expect(normalizeTailscaleServeUrl('localhost')).toBe('');
  });

  it('loadWorkerConfig exige credenciais obrigatórias e aplica defaults seguros', () => {
    expect(() => loadWorkerConfig({})).toThrow(/SUPABASE_URL/);
    const cfg = loadWorkerConfig({
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      POSTA_AI_OWNER_USER_ID: 'owner-uuid',
      TAILSCALE_SERVE_URL: 'pc.tailnet.ts.net',
      ENABLE_OLX: 'false',
    });
    expect(cfg.activeChannels).toEqual(['enjoei', 'facebook_marketplace']);
    expect(cfg.tailscalePublicUrl).toBe('https://pc.tailnet.ts.net');
    expect(cfg.enableJobPolling).toBe(false);

    const cfgFallback = loadWorkerConfig({
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      POSTA_AI_OWNER_USER_ID: 'owner-uuid',
      WORKER_PUBLIC_URL: 'https://worker.tailnet.ts.net/',
    });
    expect(cfgFallback.tailscalePublicUrl).toBe('https://worker.tailnet.ts.net');

    const cfgLan = loadWorkerConfig({
      SUPABASE_URL: 'http://kong:8000',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      POSTA_AI_OWNER_USER_ID: 'owner-uuid',
      WORKER_PUBLIC_URL: 'http://192.168.0.10:3333',
    });
    expect(cfgLan.tailscalePublicUrl).toBe('');
  });

  it('sanitizeErrorForLog oculta cookies, tokens e payloads JSON', () => {
    const rawErr = new Error(
      'addCookies failed for {"name":"xs","value":"secret_cookie_123"} cookie=abc token=xyz'
    );
    const sanitized = sanitizeErrorForLog(rawErr);
    expect(sanitized).not.toContain('secret_cookie_123');
    expect(sanitized).not.toContain('xs');
    expect(sanitized).toContain('[redacted-payload]');
  });

  it('GET /health retorna estado público e GET /sessions/status é read-only autenticado', async () => {
    const ctx = await startTestServer({
      persistedOverrides: {
        enjoei: {
          status: 'conectado',
          ultima_validacao_at: '2026-12-16T10:00:00Z',
          ultimo_erro: null,
        },
      },
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    const cookieDir = join(ctx.tempRoot, 'owner-1', 'enjoei', 'Default');
    await mkdir(cookieDir, { recursive: true });
    await writeFile(join(cookieDir, 'Cookies'), 'sqlite');

    const healthRes = await fetch(`${ctx.baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.browser_phase).toBe('idle');
    expect(healthJson.active_canal).toBeNull();

    const unauthRes = await fetch(`${ctx.baseUrl}/sessions/status`);
    expect(unauthRes.status).toBe(401);

    const statusRes = await fetch(`${ctx.baseUrl}/sessions/status`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      browser_phase: string;
      channels: Record<string, { status: DurableChannelStatus; has_local_profile: boolean }>;
    };
    expect(statusJson.browser_phase).toBe('idle');
    expect(statusJson.channels.enjoei.status).toBe('conectado');
    expect(statusJson.channels.enjoei.has_local_profile).toBe(true);
    expect(statusJson.channels.facebook_marketplace.has_local_profile).toBe(false);
    expect(statusJson.channels.olx).toBeUndefined();
  });

  it('POST /sessions/import-cookies exige auth/owner, valida em staging e só persiste se autenticado', async () => {
    const launchedDirs: string[] = [];
    const ctx = await startTestServer({
      launchPersistentContext: async (profileDir) => {
        launchedDirs.push(profileDir);
        const isEnjoeiVerified = launchedDirs.length === 1;
        return {
          pages: () => [
            {
              goto: async () => {},
              waitForLoadState: async () => {},
              url: () =>
                isEnjoeiVerified
                  ? 'https://www.enjoei.com.br/vender'
                  : 'https://www.enjoei.com.br/vender',
            },
          ],
          newPage: async () => ({}),
          cookies: async () => [
            { name: 'enjoei_token', value: 'tok_live_987654', domain: '.enjoei.com.br' },
          ],
          addCookies: async () => {},
          close: async () => {},
        };
      },
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    // 400 para canal desabilitado
    const badChannel = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'olx', cookies: [{ name: 'a', value: 'b' }] }),
    });
    expect(badChannel.status).toBe(400);

    // 400 para cookies vazios
    const emptyCookies = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei', cookies: [] }),
    });
    expect(emptyCookies.status).toBe(400);

    // 413 para payload > 64KB
    const hugeBody = JSON.stringify({
      canal: 'enjoei',
      cookies: [{ name: 'big', value: 'x'.repeat(70_000), domain: '.enjoei.com.br' }],
    });
    const tooBig = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: hugeBody,
    });
    expect(tooBig.status).toBe(413);

    // 200 connected
    const okRes = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        canal: 'enjoei',
        cookies: [{ name: 'enjoei_token', value: 'tok_live_987654', domain: '.enjoei.com.br' }],
      }),
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ status: 'connected' });
    expect(ctx.persisted.enjoei.status).toBe('conectado');
    expect(ctx.requeued).toEqual(['enjoei']);
    // 1a abertura em staging /tmp, 2a no perfil real
    expect(launchedDirs).toHaveLength(2);
    expect(launchedDirs[0]).toContain('posta-ai-import-');
    expect(launchedDirs[1]).toBe(join(ctx.tempRoot, 'owner-1', 'enjoei'));
    await expect(stat(launchedDirs[0])).rejects.toThrow();
  });

  it('POST /sessions/import-cookies NÃO cria/suja perfil real quando verificação em staging falha', async () => {
    const launchedDirs: string[] = [];
    const ctx = await startTestServer({
      launchPersistentContext: async (profileDir) => {
        launchedDirs.push(profileDir);
        return {
          pages: () => [
            {
              goto: async () => {},
              waitForLoadState: async () => {},
              url: () => 'https://m.facebook.com/checkpoint/?next=marketplace',
            },
          ],
          newPage: async () => ({}),
          cookies: async () => [
            { name: 'c_user', value: '10000123456', domain: '.facebook.com' },
            { name: 'xs', value: 'xs_token_abc12345', domain: '.facebook.com' },
          ],
          addCookies: async () => {},
          close: async () => {},
        };
      },
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    const res = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        canal: 'facebook_marketplace',
        cookies: [
          { name: 'c_user', value: '10000123456', domain: '.facebook.com' },
          { name: 'xs', value: 'xs_token_abc12345', domain: '.facebook.com' },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status: string; error?: string };
    expect(json.status).toBe('verification_failed');
    expect(launchedDirs).toHaveLength(1);
    expect(ctx.persisted.facebook_marketplace.status).toBe('desconectado');
    await expect(stat(join(ctx.tempRoot, 'owner-1', 'facebook_marketplace'))).rejects.toThrow();
  });

  it('POST /sessions/verify verifica perfil salvo e marca expirado se cookies invalidarem', async () => {
    const ctx = await startTestServer({
      launchPersistentContext: async () => ({
        pages: () => [
          {
            goto: async () => {},
            waitForLoadState: async () => {},
            url: () => 'https://www.enjoei.com.br/usuario/identifique-se',
          },
        ],
        newPage: async () => ({}),
        cookies: async () => [],
        addCookies: async () => {},
        close: async () => {},
      }),
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    // Sem arquivo local -> desconectado
    const missingRes = await fetch(`${ctx.baseUrl}/sessions/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(missingRes.status).toBe(200);
    expect(await missingRes.json()).toEqual({ status: 'desconectado', authenticated: false });

    // Com arquivo local porém redirecionado para login -> expirado
    const cookieDir = join(ctx.tempRoot, 'owner-1', 'enjoei', 'Default');
    await mkdir(cookieDir, { recursive: true });
    await writeFile(join(cookieDir, 'Cookies'), 'sqlite');

    const expiredRes = await fetch(`${ctx.baseUrl}/sessions/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(expiredRes.status).toBe(200);
    expect(await expiredRes.json()).toEqual({ status: 'expirado', authenticated: false });
    expect(ctx.persisted.enjoei.status).toBe('expirado');
  });

  it('POST /sessions/import-cookies retorna 403 para outro usuário', async () => {
    const ctx = await startTestServer({
      ownerUserId: 'owner-1',
      authUserId: 'other-user',
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    const res = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei', cookies: [{ name: 'a', value: 'b' }] }),
    });
    expect(res.status).toBe(403);
  });

  it('cobre 404, JSON inválido, concorrência 409, cookies rejeitados pela allowlist, verify conectado e shutdown 503', async () => {
    let releaseSecondLaunch!: () => void;
    const launchGate = new Promise<void>((resolve) => {
      releaseSecondLaunch = resolve;
    });

    const ctx = await startTestServer({
      launchPersistentContext: async () => {
        await launchGate;
        return {
          pages: () => [
            {
              goto: async () => {},
              waitForLoadState: async () => {},
              url: () => 'https://www.enjoei.com.br/vender',
            },
          ],
          newPage: async () => ({}),
          cookies: async () => [
            { name: 'enjoei_token', value: 'tok_live_ok_1234', domain: '.enjoei.com.br' },
          ],
          addCookies: async () => {},
          close: async () => {},
        };
      },
    });
    servers.push(ctx.server);
    tempDirs.push(ctx.tempRoot);

    // 404 rota desconhecida
    const notFound = await fetch(`${ctx.baseUrl}/nao-existe`);
    expect(notFound.status).toBe(404);

    // 400 JSON inválido
    const badJson = await fetch(`${ctx.baseUrl}/sessions/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: '{invalid-json',
    });
    expect(badJson.status).toBe(400);

    // 400 quando todos cookies pertencem a outro domínio
    const wrongDomain = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        canal: 'enjoei',
        cookies: [{ name: 'sid', value: '123', domain: 'evil.com' }],
      }),
    });
    expect(wrongDomain.status).toBe(400);

    // 409 concorrência durante importação em voo
    const cookieDir = join(ctx.tempRoot, 'owner-1', 'enjoei', 'Default');
    await mkdir(cookieDir, { recursive: true });
    await writeFile(join(cookieDir, 'Cookies'), 'sqlite');

    const firstVerifyPromise = fetch(`${ctx.baseUrl}/sessions/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    await new Promise((r) => setTimeout(r, 15));

    const concurrentImport = await fetch(`${ctx.baseUrl}/sessions/import-cookies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        canal: 'enjoei',
        cookies: [{ name: 'enjoei_token', value: 'tok_live_ok_1234', domain: '.enjoei.com.br' }],
      }),
    });
    expect(concurrentImport.status).toBe(409);

    releaseSecondLaunch();
    const firstVerifyRes = await firstVerifyPromise;
    expect(firstVerifyRes.status).toBe(200);
    expect(await firstVerifyRes.json()).toEqual({ status: 'conectado', authenticated: true });
    expect(ctx.browserManager.getState().phase).toBe('idle');

    // shutdown() -> 503
    await ctx.browserManager.shutdown();
    expect(ctx.browserManager.isShuttingDown()).toBe(true);
    const afterShutdown = await fetch(`${ctx.baseUrl}/sessions/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
      body: JSON.stringify({ canal: 'enjoei' }),
    });
    expect(afterShutdown.status).toBe(503);
  });
});

function fakeJwt(role: string): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ role })}.sig`;
}

describe('RPA Worker /health, /pair e QR de pareamento', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map((srv) => new Promise<void>((resolve) => srv.close(() => resolve())))
    );
  });

  const summary: PairingSummary = {
    mode: 'supabase_cloud',
    supabaseUrl: 'https://abc.supabase.co',
    workerUrl: 'https://w.tailnet.ts.net',
  };
  const anon = fakeJwt('anon');

  it('GET /health expõe mode e capabilities cookie_import_v1', async () => {
    const ctx = await startTestServer();
    servers.push(ctx.server);
    const body = (await (await fetch(`${ctx.baseUrl}/health`)).json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.mode).toBe('supabase_cloud');
    expect(body.capabilities).toEqual(['cookie_import_v1']);
  });

  it('buildPairingUri segue o contrato postaaiapp://pair?v=1 e não vaza segredos', () => {
    const result = buildPairingUri({ ...summary, supabaseAnonKey: anon });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const params = new URLSearchParams(result.uri.slice('postaaiapp://pair?'.length));
    expect(params.get('v')).toBe('1');
    expect(params.get('m')).toBe('supabase_cloud');
    expect(Buffer.from(params.get('b') ?? '', 'base64url').toString()).toBe(summary.supabaseUrl);
    expect(params.get('k')).toBe(anon);
    expect(Buffer.from(params.get('w') ?? '', 'base64url').toString()).toBe(summary.workerUrl);
  });

  it('rejeita service_role, sb_secret_ e chave ausente', () => {
    expect(buildPairingUri({ ...summary, supabaseAnonKey: fakeJwt('service_role') })).toEqual({
      ok: false,
      reason: 'service_role_key',
    });
    expect(buildPairingUri({ ...summary, supabaseAnonKey: 'sb_secret_abc' })).toEqual({
      ok: false,
      reason: 'service_role_key',
    });
    expect(buildPairingUri({ ...summary, supabaseAnonKey: '' })).toEqual({
      ok: false,
      reason: 'missing_key',
    });
  });

  it('GET /pair: 200 em loopback com HTML escapado e no-store; sem segredos proibidos', async () => {
    const built = buildPairingUri({ ...summary, supabaseAnonKey: anon });
    const uri = built.ok ? built.uri : null;
    const ctx = await startTestServer({
      pairing: { uri, summary: { ...summary, workerUrl: '<script>alert(1)</script>' } },
    });
    servers.push(ctx.server);
    const res = await fetch(`${ctx.baseUrl}/pair`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toMatch(/SERVICE_ROLE|GEMINI_API_KEY|RESEND_API_KEY|sb_secret_/);
  });

  it('GET /pair: 403 com cabeçalhos de proxy ou Host não loopback, e sem pairing', async () => {
    const ctx = await startTestServer({ pairing: { uri: null, summary } });
    servers.push(ctx.server);
    const proxied = await fetch(`${ctx.baseUrl}/pair`, { headers: { 'x-forwarded-for': '100.64.0.2' } });
    expect(proxied.status).toBe(403);
    const real = await fetch(`${ctx.baseUrl}/pair`, { headers: { 'x-real-ip': '1.2.3.4' } });
    expect(real.status).toBe(403);

    const bare = await startTestServer();
    servers.push(bare.server);
    expect((await fetch(`${bare.baseUrl}/pair`)).status).toBe(403);
  });

  it('banner de startup omite QR sem chave e nunca imprime a chave', async () => {
    const noKey = await renderStartupBanner(null, summary);
    expect(noKey).toContain('QR omitido');
    const built = buildPairingUri({ ...summary, supabaseAnonKey: anon });
    const banner = await renderStartupBanner(built.ok ? built.uri : null, summary);
    expect(banner).not.toContain(anon);
    expect(banner).not.toContain('postaaiapp://');
  });

  it('vincula automaticamente o primeiro usuário autenticado quando ownerUserId é placeholder', async () => {
    let currentAuthId = 'first-user-uuid';
    const claimed: string[] = [];
    const config = {
      workerId: 'worker-test',
      ownerUserId: PLACEHOLDER_OWNER_USER_ID,
      tailscalePublicUrl: 'https://test.ts.net',
      activeChannels: ['enjoei'] as SupportedRpaChannel[],
      serverMode: 'supabase_local' as const,
    };
    const tempRoot = await mkdtemp(join(tmpdir(), 'posta-worker-claim-'));
    try {
      const persistence: BrowserSessionPersistence = {
        upsertSessionStatus: async () => {},
        requeueReauthJobs: async () => {},
        reconcileStaleSessions: async () => 0,
        listPersistedSessions: async () => ({
          enjoei: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
          facebook_marketplace: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
          olx: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
        }),
      };
      const browserManager = new InteractiveBrowserManager({ profilesDir: tempRoot, persistence });
      const server = createWorkerServer({
        config,
        browserManager,
        persistence,
        authenticateBearer: async () => ({ userId: currentAuthId }),
        claimPendingOwner: (userId) => claimed.push(userId),
      });
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const { port } = server.address() as AddressInfo;

      const first = await fetch(`http://127.0.0.1:${port}/sessions/status`, {
        headers: { Authorization: 'Bearer token-1' },
      });
      expect(first.status).toBe(200);
      expect(config.ownerUserId).toBe('first-user-uuid');
      expect(claimed).toEqual(['first-user-uuid']);

      currentAuthId = 'second-user-uuid';
      const second = await fetch(`http://127.0.0.1:${port}/sessions/status`, {
        headers: { Authorization: 'Bearer token-2' },
      });
      expect(second.status).toBe(403);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
