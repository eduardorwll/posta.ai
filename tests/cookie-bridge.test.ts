import { describe, expect, it } from 'bun:test';

import {
  createCookieBridgeClient,
  filterAllowedCookiesForChannel,
  parseRawCookieHeader,
} from '../modules/cookie-bridge/src/cookieBridgeCore';

describe('CookieBridge core, parser & native platform routing', () => {
  it('parseRawCookieHeader preserva sinais de = em valores Base64/JWT e deduplica', () => {
    const parsed = parseRawCookieHeader(
      'c_user=10000123; xs=ab%3D%3Dcd==; bad_empty=; no_eq; xs=final==val=',
      'm.facebook.com'
    );
    expect(parsed).toEqual([
      {
        name: 'c_user',
        value: '10000123',
        domain: 'm.facebook.com',
        path: '/',
        secure: true,
      },
      {
        name: 'xs',
        value: 'final==val=',
        domain: 'm.facebook.com',
        path: '/',
        secure: true,
      },
    ]);
  });

  it('filterAllowedCookiesForChannel descarta cookies fora da allowlist do canal', () => {
    const filtered = filterAllowedCookiesForChannel('enjoei', [
      { name: 'enjoei_token', value: 'tok_1234', domain: '.enjoei.com.br' },
      { name: 'SID', value: 'google_secret', domain: '.google.com' },
      { name: 'evil', value: 'bad', domain: 'evil-enjoei.com.br' },
      { name: 'empty', value: '   ', domain: '.enjoei.com.br' },
    ]);
    expect(filtered).toEqual([
      { name: 'enjoei_token', value: 'tok_1234', domain: '.enjoei.com.br' },
    ]);
  });

  it('Android usa getCookiesForUrls/clearCookiesForUrls e filtra domínios não permitidos', async () => {
    const calls: string[] = [];
    const client = createCookieBridgeClient({
      platformOs: 'android',
      getNativeModule: () => ({
        getCookiesForUrls: async (urls) => {
          calls.push(`getUrls:${urls.length}`);
          return [
            { name: 'c_user', value: '10000123456', domain: 'm.facebook.com' },
            { name: 'leak', value: 'abc', domain: 'accounts.google.com' },
          ];
        },
        clearCookiesForUrls: async (urls) => {
          calls.push(`clearUrls:${urls.length}`);
          return true;
        },
        clearAllCookies: async () => {
          calls.push('clearAll');
          return true;
        },
      }),
    });

    expect(client.isNativeCookieBridgeAvailable()).toBe(true);
    const cookies = await client.getChannelCookies('facebook_marketplace');
    expect(cookies).toEqual([{ name: 'c_user', value: '10000123456', domain: 'm.facebook.com' }]);
    await client.clearChannelCookies('facebook_marketplace');
    await client.clearAllWebViewCookies();
    expect(calls).toEqual(['getUrls:3', 'clearUrls:3', 'clearAll']);
  });

  it('iOS usa getCookiesForDomains/clearCookiesForDomains', async () => {
    const calls: string[] = [];
    const client = createCookieBridgeClient({
      platformOs: 'ios',
      getNativeModule: () => ({
        getCookiesForDomains: async (domains) => {
          calls.push(`getDomains:${domains.join(',')}`);
          return [{ name: 'enjoei_token', value: 'tok_ios', domain: '.enjoei.com.br' }];
        },
        clearCookiesForDomains: async (domains) => {
          calls.push(`clearDomains:${domains.join(',')}`);
          return true;
        },
      }),
    });

    const cookies = await client.getChannelCookies('enjoei');
    expect(cookies).toHaveLength(1);
    await client.clearChannelCookies('enjoei');
    expect(calls).toEqual(['getDomains:enjoei.com.br', 'clearDomains:enjoei.com.br']);
  });

  it('degrada com segurança em ambientes sem módulo nativo (Expo Go / Web / bun test)', async () => {
    const client = createCookieBridgeClient({
      platformOs: 'android',
      getNativeModule: () => null,
    });
    expect(client.isNativeCookieBridgeAvailable()).toBe(false);
    expect(await client.getChannelCookies('enjoei')).toEqual([]);
    await expect(client.clearChannelCookies('enjoei')).resolves.toBeUndefined();
    await expect(client.clearAllWebViewCookies()).resolves.toBeUndefined();
  });
});
