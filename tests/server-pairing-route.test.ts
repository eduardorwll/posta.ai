import { describe, expect, test } from 'bun:test';

import {
  describeServerProfileError,
  isPairDeepLink,
  maskHost,
  resolveServerGate,
} from '../src/domain/serverPairingRoute';
import { probeServerProfile } from '../src/data/serverProbe';
import type { ServerProfile } from '../src/domain/serverProfile';

describe('resolveServerGate', () => {
  test('aguarda hidratação', () => {
    expect(resolveServerGate({ isHydrated: false, isConfigured: false, segments: [] })).toBe('wait');
  });
  test('sem servidor redireciona, exceto na própria tela', () => {
    expect(resolveServerGate({ isHydrated: true, isConfigured: false, segments: ['(tabs)'] })).toBe('redirect_connect');
    expect(
      resolveServerGate({ isHydrated: true, isConfigured: false, segments: ['(auth)', 'conectar-servidor'] })
    ).toBe('allow');
  });
  test('configurado permite', () => {
    expect(resolveServerGate({ isHydrated: true, isConfigured: true, segments: ['(auth)', 'login'] })).toBe('allow');
  });
});

describe('deep link e helpers', () => {
  test('isPairDeepLink não captura links de autenticação', () => {
    expect(isPairDeepLink('postaaiapp://pair?v=1&b=x')).toBe(true);
    expect(isPairDeepLink('postaaiapp://auth/callback#access_token=a')).toBe(false);
    expect(isPairDeepLink(null)).toBe(false);
  });
  test('maskHost', () => {
    expect(maskHost('https://abcdefgh.supabase.co')).toBe('abc•••.supabase.co');
    expect(maskHost('http://192.168.1.20:8000')).toBe('192.168.•.•:8000');
    expect(maskHost(null)).toBe('—');
  });
  test('mensagens de erro em pt-BR', () => {
    expect(describeServerProfileError('service_role_key')).toContain('service_role');
  });
});

describe('probeServerProfile', () => {
  const profile: ServerProfile = {
    mode: 'supabase_cloud',
    supabaseUrl: 'https://abc.supabase.co',
    supabaseAnonKey: 'sb_publishable_x',
    workerUrl: 'https://worker.example.com',
  };

  test('ok quando backend e worker respondem', async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const report = await probeServerProfile(profile, fetchFn);
    expect(report.ok).toBe(true);
    expect(urls).toContain('https://abc.supabase.co/auth/v1/health');
    expect(urls).toContain('https://worker.example.com/health');
  });

  test('falha com chave recusada e worker inacessível', async () => {
    const fetchFn = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/auth/v1/')) return new Response('', { status: 401 });
      throw new Error('boom');
    }) as typeof fetch;
    const report = await probeServerProfile(profile, fetchFn);
    expect(report.ok).toBe(false);
    expect(report.backend.message).toContain('recusou');
    expect(report.worker?.success).toBe(false);
  });

  test('sem workerUrl não sonda o worker', async () => {
    const fetchFn = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    const report = await probeServerProfile({ ...profile, workerUrl: null }, fetchFn);
    expect(report.worker).toBeNull();
    expect(report.ok).toBe(true);
  });
});
