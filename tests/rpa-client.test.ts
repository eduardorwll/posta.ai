import { describe, expect, it } from 'bun:test';

import {
  fetchWorkerSessionsStatus,
  importWorkerChannelCookies,
  normalizeWorkerNetworkError,
  verifyWorkerChannelSession,
  type WorkerAuthProvider,
} from '@/data/rpaWorkerClient';
import { areSnapshotsEqual, type NetworkSnapshot } from '@/domain/syncPolicy';

function createAuth(initial = 'jwt-1', refreshed: string | null = 'jwt-2'): WorkerAuthProvider {
  return {
    getAccessToken: async () => initial,
    refreshAccessToken: async () => refreshed,
  };
}

describe('rpaWorkerClient & areSnapshotsEqual', () => {
  const baseUrl = 'https://box.tailnet.ts.net';

  it('fetchWorkerSessionsStatus consulta GET /sessions/status com retry 401', async () => {
    const tokensSeen: string[] = [];
    let attempt = 0;
    const statusFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      tokensSeen.push(headers.get('Authorization') ?? '');
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          browser_phase: 'idle',
          active_canal: null,
          channels: {
            enjoei: {
              status: 'conectado',
              ultima_validacao_at: '2026-12-16T18:00:00Z',
              ultimo_erro: null,
              has_local_profile: true,
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const status = await fetchWorkerSessionsStatus({
      workerBaseUrl: baseUrl,
      auth: createAuth('old-jwt', 'fresh-jwt'),
      fetchFn: statusFetch,
    });
    expect(status.browser_phase).toBe('idle');
    expect(status.channels.enjoei?.status).toBe('conectado');
    expect(tokensSeen).toEqual(['Bearer old-jwt', 'Bearer fresh-jwt']);
  });

  it('importWorkerChannelCookies trata connected, verification_failed e erro Tailscale', async () => {
    const connectedFetch = (async () =>
      new Response(JSON.stringify({ status: 'connected' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    expect(
      await importWorkerChannelCookies({
        canal: 'enjoei',
        cookies: [{ name: 'enjoei_token', value: 'tok_1234', domain: '.enjoei.com.br' }],
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: connectedFetch,
      })
    ).toEqual({ status: 'connected' });

    const failedFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'verification_failed',
          error: 'Checkpoint exigido no computador.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    expect(
      await importWorkerChannelCookies({
        canal: 'facebook_marketplace',
        cookies: [{ name: 'c_user', value: '10000123456', domain: '.facebook.com' }],
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: failedFetch,
      })
    ).toEqual({
      status: 'verification_failed',
      error: 'Checkpoint exigido no computador.',
    });

    const refusedFetch = (async () => {
      throw new Error('Failed to connect to box.tailnet.ts.net:443');
    }) as unknown as typeof fetch;

    await expect(
      importWorkerChannelCookies({
        canal: 'enjoei',
        cookies: [{ name: 'enjoei_token', value: 'tok_1234', domain: '.enjoei.com.br' }],
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: refusedFetch,
      })
    ).rejects.toThrow('tailscale serve --bg --https=443');

    expect(normalizeWorkerNetworkError(new Error('ECONNREFUSED')).message).toContain('porta 443');
  });

  it('verifyWorkerChannelSession revalida sessão salva no disco', async () => {
    const verifyFetch = (async () =>
      new Response(JSON.stringify({ status: 'expirado', authenticated: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    expect(
      await verifyWorkerChannelSession({
        canal: 'enjoei',
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: verifyFetch,
      })
    ).toEqual({ status: 'expirado', authenticated: false });

    const errorFetch = (async () =>
      new Response(JSON.stringify({ error: 'Worker ocupado' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    await expect(
      fetchWorkerSessionsStatus({ workerBaseUrl: baseUrl, auth: createAuth(), fetchFn: errorFetch })
    ).rejects.toThrow('Worker ocupado');
    await expect(
      importWorkerChannelCookies({
        canal: 'enjoei',
        cookies: [{ name: 'enjoei_token', value: 'tok', domain: '.enjoei.com.br' }],
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: errorFetch,
      })
    ).rejects.toThrow('Worker ocupado');
    await expect(
      verifyWorkerChannelSession({
        canal: 'enjoei',
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: errorFetch,
      })
    ).rejects.toThrow('Worker ocupado');
    expect(normalizeWorkerNetworkError('desconhecido').message).toContain('Tailscale');
  });

  it('areSnapshotsEqual evita disparo repetido de sync quando rede não mudou', () => {
    const snapA: NetworkSnapshot = {
      isConnected: true,
      isInternetReachable: true,
      transport: 'wifi',
      isMetered: false,
      isCaptivePortal: false,
    };
    expect(areSnapshotsEqual(snapA, { ...snapA })).toBe(true);
    expect(areSnapshotsEqual(snapA, { ...snapA, isCaptivePortal: true })).toBe(false);
    expect(areSnapshotsEqual(snapA, { ...snapA, transport: 'cellular', isMetered: true })).toBe(
      false
    );
  });
});
