import { describe, expect, it } from 'bun:test';

import {
  CHANNEL_LOGIN_SPECS as APP_CHANNEL_SPECS,
  domainMatchesAllowedSuffix as appDomainMatches,
  isAllowedWebViewUrl,
  isAuthenticatedChannelSession as appIsAuthenticated,
  isOAuthBlockedUrl,
} from '@/domain/channelSpecs';
import {
  createDefaultChannelSessions,
  getChannelStatusBadge,
  RPA_CHANNELS,
  validateHttpsWorkerUrl,
  type CanalVenda,
} from '@/domain/rpaChannels';
import {
  CHANNEL_LOGIN_SPECS as WORKER_CHANNEL_SPECS,
  domainMatchesAllowedSuffix as workerDomainMatches,
  getEnabledChannels,
  isAuthenticatedChannelSession as workerIsAuthenticated,
  normalizeImportedCookies,
} from '../services/rpa-worker/src/channelDetectors';

describe('RPA Channels, Paridade App↔Worker & Normalizador RFC 6265bis', () => {
  it('expõe apenas Enjoei e Facebook Marketplace (principais) + OLX (opcional)', () => {
    expect(RPA_CHANNELS.map((c) => c.id)).toEqual(['enjoei', 'facebook_marketplace', 'olx']);
    expect(RPA_CHANNELS.find((c) => c.id === 'olx')?.opcional).toBe(true);
    expect(getEnabledChannels(false)).toEqual(['enjoei', 'facebook_marketplace']);
    expect(getEnabledChannels(true)).toEqual(['enjoei', 'facebook_marketplace', 'olx']);
    expect(createDefaultChannelSessions().enjoei.status).toBe('desconectado');
  });

  it('garante paridade 1:1 de specs entre src/domain/channelSpecs.ts e services/rpa-worker/src/channelDetectors.ts', () => {
    const channels: CanalVenda[] = ['enjoei', 'facebook_marketplace', 'olx'];
    for (const ch of channels) {
      expect(APP_CHANNEL_SPECS[ch].loginUrl).toBe(WORKER_CHANNEL_SPECS[ch].loginUrl);
      expect(APP_CHANNEL_SPECS[ch].verifyUrl).toBe(WORKER_CHANNEL_SPECS[ch].verifyUrl);
      expect(APP_CHANNEL_SPECS[ch].cookieQueryUrls).toEqual(
        WORKER_CHANNEL_SPECS[ch].cookieQueryUrls
      );
      expect(APP_CHANNEL_SPECS[ch].allowedDomainSuffixes).toEqual(
        WORKER_CHANNEL_SPECS[ch].allowedDomainSuffixes
      );
      expect(APP_CHANNEL_SPECS[ch].optional).toBe(WORKER_CHANNEL_SPECS[ch].optional);
    }
  });

  it('domainMatchesAllowedSuffix bloqueia bypass por substring (evil-enjoei.com.br, facebook.com.attacker.tld)', () => {
    for (const fn of [appDomainMatches, workerDomainMatches]) {
      expect(fn('www.enjoei.com.br', ['enjoei.com.br'])).toBe(true);
      expect(fn('.enjoei.com.br', ['enjoei.com.br'])).toBe(true);
      expect(fn('enjoei.com.br', ['enjoei.com.br'])).toBe(true);
      expect(fn('evil-enjoei.com.br', ['enjoei.com.br'])).toBe(false);
      expect(fn('facebook.com.attacker.tld', ['facebook.com'])).toBe(false);
      expect(fn('127.0.0.1', ['facebook.com'])).toBe(false);
      expect(fn('', ['olx.com.br'])).toBe(false);
    }
  });

  it('Enjoei e OLX NÃO aprovam rotas pós-login com 0 cookies e validam paridade App↔Worker', () => {
    const cases: {
      canal: CanalVenda;
      url: string;
      cookies: { name: string; value: string; domain?: string }[];
      expected: boolean;
    }[] = [
      {
        canal: 'enjoei',
        url: 'https://www.enjoei.com.br/usuario/identifique-se',
        cookies: [{ name: 'remember_user_token', value: 'abc_12345678', domain: '.enjoei.com.br' }],
        expected: false,
      },
      {
        canal: 'enjoei',
        url: 'https://www.enjoei.com.br/vender',
        cookies: [],
        expected: false,
      },
      {
        canal: 'enjoei',
        url: 'https://www.enjoei.com.br/vender',
        cookies: [{ name: '_ga', value: 'GA1.2.1234567890.12345', domain: '.enjoei.com.br' }],
        expected: false,
      },
      {
        canal: 'enjoei',
        url: 'https://www.enjoei.com.br/',
        cookies: [{ name: 'enjoei_token', value: 'tok_live', domain: '.enjoei.com.br' }],
        expected: true,
      },
      {
        canal: 'facebook_marketplace',
        url: 'https://m.facebook.com/marketplace/',
        cookies: [{ name: 'c_user', value: '10000123456', domain: '.facebook.com' }],
        expected: false, // Falta `xs` HttpOnly!
      },
      {
        canal: 'facebook_marketplace',
        url: 'https://m.facebook.com/checkpoint/?next=marketplace',
        cookies: [
          { name: 'c_user', value: '10000123456', domain: '.facebook.com' },
          { name: 'xs', value: 'xs_secret_12345', domain: '.facebook.com' },
        ],
        expected: false,
      },
      {
        canal: 'facebook_marketplace',
        url: 'https://m.facebook.com/marketplace/',
        cookies: [
          { name: 'c_user', value: '10000123456', domain: '.facebook.com' },
          { name: 'xs', value: 'xs_secret_12345', domain: '.facebook.com' },
        ],
        expected: true,
      },
      {
        canal: 'olx',
        url: 'https://anuncia.olx.com.br/',
        cookies: [],
        expected: false,
      },
      {
        canal: 'olx',
        url: 'https://conta.olx.com.br/acesso',
        cookies: [{ name: 'olx_token', value: 'tok_live_12345', domain: '.olx.com.br' }],
        expected: false,
      },
      {
        canal: 'olx',
        url: 'https://conta.olx.com.br/meus-anuncios',
        cookies: [{ name: 'olx_token', value: 'tok_live_12345', domain: '.olx.com.br' }],
        expected: true,
      },
    ];

    for (const c of cases) {
      expect(appIsAuthenticated(c.canal, c.url, c.cookies)).toBe(c.expected);
      expect(workerIsAuthenticated(c.canal, c.url, c.cookies)).toBe(c.expected);
    }
  });

  it('normalizeImportedCookies garante persistência Unix seconds, RFC 6265bis (__Host-/__Secure-) e allowlist', () => {
    const nowSec = 1_700_000_000;
    const normalized = normalizeImportedCookies(
      'facebook_marketplace',
      [
        { name: 'c_user', value: '10000123456', domain: 'm.facebook.com' },
        { name: 'xs', value: 'abc==def=', domain: '.facebook.com', httpOnly: true },
        { name: '__Host-next', value: 'val123', domain: 'm.facebook.com' },
        { name: '__Secure-s', value: 'sec123', domain: '.facebook.com', secure: false },
        { name: 'none_unsec', value: 'v1', domain: '.facebook.com', secure: false, sameSite: 'None' },
        { name: 'evil', value: 'steal', domain: 'facebook.com.attacker.tld' },
        { name: 'expired_one', value: 'old', domain: '.facebook.com', expires: nowSec - 10 },
        { name: 'ms_one', value: 'msval', domain: '.facebook.com', expires: (nowSec + 3600) * 1000 },
        { name: 'bad_crlf', value: 'a\r\nb', domain: '.facebook.com' },
      ],
      nowSec
    );

    const byName = new Map(normalized.map((c) => [c.name, c]));
    expect(byName.has('evil')).toBe(false);
    expect(byName.has('expired_one')).toBe(false);
    expect(byName.has('bad_crlf')).toBe(false);

    expect(byName.get('c_user')?.expires).toBe(nowSec + 30 * 86_400);
    expect(byName.get('xs')?.value).toBe('abc==def=');
    expect(byName.get('__Host-next')?.url).toBe('https://m.facebook.com/');
    expect(byName.get('__Host-next')?.domain).toBeUndefined();
    expect(byName.get('__Host-next')?.secure).toBe(true);
    expect(byName.get('__Secure-s')?.secure).toBe(true);
    expect(byName.get('none_unsec')?.sameSite).toBe('Lax');
    expect(byName.get('ms_one')?.expires).toBe(nowSec + 3600);
  });

  it('validateHttpsWorkerUrl e guardas de URL WebView (OAuth/schemes) funcionam corretamente', () => {
    expect(validateHttpsWorkerUrl('https://pc-linux.tailnet.ts.net/')).toBe(
      'https://pc-linux.tailnet.ts.net'
    );
    expect(() => validateHttpsWorkerUrl('http://pc-linux.tailnet.ts.net')).toThrow(/HTTPS/i);
    expect(() => validateHttpsWorkerUrl('https://127.0.0.1:3333')).toThrow(/localhost/i);
    expect(() => validateHttpsWorkerUrl('not-a-url')).toThrow(/inválido/i);

    expect(isOAuthBlockedUrl('https://accounts.google.com/o/oauth2/auth')).toBe(true);
    expect(isOAuthBlockedUrl('https://appleid.apple.com/auth/authorize')).toBe(true);
    expect(isOAuthBlockedUrl('https://www.enjoei.com.br/usuario/identifique-se')).toBe(false);

    expect(isAllowedWebViewUrl('https://www.enjoei.com.br/vender')).toBe(true);
    expect(isAllowedWebViewUrl('intent://open#Intent;end')).toBe(false);
    expect(isAllowedWebViewUrl('fb://marketplace')).toBe(false);
    expect(isAllowedWebViewUrl('javascript:alert(1)')).toBe(false);

    expect(getChannelStatusBadge('conectado')).toEqual({ label: 'Conectado', tone: 'success' });
    expect(getChannelStatusBadge('expirado')).toEqual({ label: 'Expirado', tone: 'danger' });
    expect(getChannelStatusBadge('desconectado')).toEqual({
      label: 'Desconectado',
      tone: 'lavender',
    });
  });
});
