import { describe, expect, it } from 'bun:test';

import { createDefensiveFetch } from '@/lib/defensiveFetch';

describe('createDefensiveFetch', () => {
  it('rejeita HTML de Portal Cativo mesmo quando o gateway responde HTTP 200', async () => {
    const mockFetch = (async () =>
      new Response('<!DOCTYPE html><html><head><title>Login Wi-Fi Campus</title></head><body>Portal</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as unknown as typeof fetch;

    const safeFetch = createDefensiveFetch(mockFetch);
    const res = await safeFetch('https://abc.supabase.co/rest/v1/produtos');

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('captive_portal');
    expect(body.message).toContain('Login Wi-Fi Campus');
  });

  it('mantém respostas JSON 200 intactas e injeta headers canônicos', async () => {
    let capturedHeaders: Headers | undefined;
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const safeFetch = createDefensiveFetch(mockFetch);
    const res = await safeFetch('https://abc.supabase.co/rest/v1/produtos');

    expect(res.status).toBe(200);
    expect(capturedHeaders?.get('Accept')).toContain('application/json');
    expect(capturedHeaders?.get('User-Agent')).toContain('posta-ai/2.0');
    expect(await res.json()).toEqual({ ok: true });
  });

  it('converte bloqueio HTML Cloudflare 403 em JSON estruturado', async () => {
    const mockFetch = (async () =>
      new Response('<html><head><title>Just a moment...</title></head><body>Cloudflare</body></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      })) as unknown as typeof fetch;

    const safeFetch = createDefensiveFetch(mockFetch);
    const res = await safeFetch('https://abc.supabase.co/auth/v1/token');

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('cloudflare_blocked');
    expect(body.message).toContain('403');
  });

  it('converte erro 502 HTML em JSON estruturado sem crash de sintaxe', async () => {
    const mockFetch = (async () =>
      new Response('<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head></html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      })) as unknown as typeof fetch;

    const safeFetch = createDefensiveFetch(mockFetch);
    const res = await safeFetch('https://abc.supabase.co/functions/v1/enriquecer-produto');

    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('server_unavailable');
    expect(body.message).toContain('502');
  });

  it('dispara erro amigável ao exceder o timeout explícito', async () => {
    const mockFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
      })) as unknown as typeof fetch;

    const safeFetch = createDefensiveFetch(mockFetch, { apiTimeoutMs: 25 });
    await expect(safeFetch('https://abc.supabase.co/rest/v1/produtos')).rejects.toThrow(
      'Tempo limite excedido'
    );
  });
});
