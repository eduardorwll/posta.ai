import { describe, expect, test } from 'bun:test';
import { parsePairingUri, validateServerProfile } from '../src/domain/serverProfile';

const b64u = (s: string) => Buffer.from(s).toString('base64url');
const jwt = (role: string) => `${b64u('{"alg":"HS256"}')}.${b64u(JSON.stringify({ role }))}.sig`;
const uri = (o: { m?: string; b: string; k?: string; w?: string; v?: string }) =>
  `postaaiapp://pair?v=${o.v ?? '1'}&m=${o.m ?? 'supabase_cloud'}&b=${b64u(o.b)}&k=${o.k ?? jwt('anon')}` +
  (o.w ? `&w=${b64u(o.w)}` : '');

describe('parsePairingUri', () => {
  test('aceita nuvem https com worker', () => {
    const r = parsePairingUri(uri({ b: 'https://abc.supabase.co/', w: 'http://192.168.0.5:8787' }));
    expect(r).toEqual({
      ok: true,
      profile: {
        mode: 'supabase_cloud',
        supabaseUrl: 'https://abc.supabase.co',
        supabaseAnonKey: jwt('anon'),
        workerUrl: 'http://192.168.0.5:8787',
      },
    });
  });
  test('rejeita service_role e sb_secret', () => {
    expect(parsePairingUri(uri({ b: 'https://a.supabase.co', k: jwt('service_role') }))).toEqual({
      ok: false,
      code: 'service_role_key',
    });
    expect(parsePairingUri(uri({ b: 'https://a.supabase.co', k: 'sb_secret_x' }))).toEqual({
      ok: false,
      code: 'service_role_key',
    });
  });
  test('aceita sb_publishable e rejeita lixo', () => {
    expect(parsePairingUri(uri({ b: 'https://a.supabase.co', k: 'sb_publishable_x' })).ok).toBe(true);
    expect(parsePairingUri(uri({ b: 'https://a.supabase.co', k: 'abc' }))).toEqual({ ok: false, code: 'invalid_key' });
    expect(parsePairingUri(uri({ b: 'https://a.supabase.co', k: 'a.!!!.c' }))).toEqual({ ok: false, code: 'invalid_key' });
  });
  test('versão, esquema e campos', () => {
    expect(parsePairingUri(uri({ b: 'https://a.co', v: '2' }))).toEqual({ ok: false, code: 'unsupported_version' });
    expect(parsePairingUri('https://x')).toEqual({ ok: false, code: 'invalid_uri' });
    expect(parsePairingUri('postaaiapp://pair?v=1&m=supabase_cloud')).toEqual({ ok: false, code: 'invalid_uri' });
    expect(parsePairingUri(uri({ m: 'x', b: 'https://a.co' }))).toEqual({ ok: false, code: 'invalid_mode' });
    expect(parsePairingUri('postaaiapp://pair?v=1&m=supabase_cloud&b=***&k=a')).toEqual({ ok: false, code: 'invalid_url' });
  });
});

describe('validateServerProfile', () => {
  const base = { supabaseAnonKey: jwt('anon') };
  test('nuvem exige https', () => {
    expect(validateServerProfile({ ...base, mode: 'supabase_cloud', supabaseUrl: 'http://192.168.0.2' })).toEqual({
      ok: false,
      code: 'insecure_cloud_url',
    });
  });
  test('local: http só RFC1918; https livre', () => {
    for (const h of ['10.0.0.1', '172.16.0.1', '172.31.255.1', '192.168.1.1']) {
      expect(validateServerProfile({ ...base, mode: 'supabase_local', supabaseUrl: `http://${h}:54321` }).ok).toBe(true);
    }
    for (const h of ['172.32.0.1', '8.8.8.8', 'example.com', '100.64.0.1']) {
      expect(validateServerProfile({ ...base, mode: 'supabase_local', supabaseUrl: `http://${h}` })).toEqual({
        ok: false,
        code: 'insecure_local_url',
      });
    }
    expect(validateServerProfile({ ...base, mode: 'supabase_local', supabaseUrl: 'https://host.tailnet.ts.net' }).ok).toBe(true);
  });
  test('url inválida e worker inseguro', () => {
    expect(validateServerProfile({ ...base, mode: 'supabase_cloud', supabaseUrl: 'nope' })).toEqual({ ok: false, code: 'invalid_url' });
    expect(
      validateServerProfile({ ...base, mode: 'supabase_cloud', supabaseUrl: 'https://a.co', workerUrl: 'http://example.com' })
    ).toEqual({ ok: false, code: 'insecure_local_url' });
  });
});
