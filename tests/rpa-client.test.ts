import { describe, expect, it } from 'bun:test';

import {
  cancelWorkerChannelSession,
  normalizeWorkerNetworkError,
  requestWorkerChannelSession,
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

  it('requestWorkerChannelSession trata fast-path alreadyAuthenticated e interactive_required', async () => {
    const fastFetch = (async () =>
      new Response(JSON.stringify({ status: 'already_authenticated' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    expect(
      await requestWorkerChannelSession({
        canal: 'enjoei',
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: fastFetch,
      })
    ).toEqual({ alreadyAuthenticated: true });

    const interactiveFetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'interactive_required',
          session_url: `${baseUrl}/vnc/auth?ticket=abc`,
          expires_at: '2026-12-14T21:00:00Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    expect(
      await requestWorkerChannelSession({
        canal: 'facebook_marketplace',
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: interactiveFetch,
      })
    ).toEqual({
      alreadyAuthenticated: false,
      sessionUrl: `${baseUrl}/vnc/auth?ticket=abc`,
      expiresAt: '2026-12-14T21:00:00Z',
    });
  });

  it('faz retry após 401 com refreshAccessToken e normaliza erros de conexão Tailscale', async () => {
    const tokensSeen: string[] = [];
    let attempt = 0;
    const retryFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      tokensSeen.push(headers.get('Authorization') ?? '');
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
      }
      return new Response(JSON.stringify({ ok: true, already_authenticated: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const cancelRes = await cancelWorkerChannelSession({
      canal: 'enjoei',
      workerBaseUrl: baseUrl,
      auth: createAuth('old-jwt', 'fresh-jwt'),
      fetchFn: retryFetch,
    });
    expect(cancelRes).toEqual({ ok: true, alreadyAuthenticated: false });
    expect(tokensSeen).toEqual(['Bearer old-jwt', 'Bearer fresh-jwt']);

    const refusedFetch = (async () => {
      throw new Error('Failed to connect to box.tailnet.ts.net:443');
    }) as unknown as typeof fetch;

    await expect(
      requestWorkerChannelSession({
        canal: 'enjoei',
        workerBaseUrl: baseUrl,
        auth: createAuth(),
        fetchFn: refusedFetch,
      })
    ).rejects.toThrow('tailscale serve --bg --https=443');

    expect(normalizeWorkerNetworkError(new Error('ECONNREFUSED')).message).toContain('porta 443');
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
    expect(areSnapshotsEqual(snapA, { ...snapA, transport: 'cellular', isMetered: true })).toBe(false);
  });
});
