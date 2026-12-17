import { CHANNEL_LOGIN_SPECS, domainMatchesAllowedSuffix } from '@/domain/channelSpecs';
import type { CanalVenda, SimpleCookie } from '@/domain/rpaChannels';

export interface CookieBridgeNativeModule {
  getCookiesForUrls?(urls: string[]): Promise<SimpleCookie[]>;
  clearCookiesForUrls?(urls: string[]): Promise<boolean>;
  getCookiesForDomains?(allowedSuffixes: string[]): Promise<SimpleCookie[]>;
  clearCookiesForDomains?(allowedSuffixes: string[]): Promise<boolean>;
  clearAllCookies?(): Promise<boolean>;
}

export interface CookieBridgeDeps {
  platformOs: string;
  getNativeModule: () => CookieBridgeNativeModule | null;
}

/**
 * Faz o parse de um cabeçalho Cookie plano (`k1=v1; k2=v2==`) dividindo apenas no primeiro `=`,
 * preservando valores Base64/JWT sem corrupção.
 */
export function parseRawCookieHeader(rawHeader: string, host: string): SimpleCookie[] {
  if (!rawHeader || !host) return [];
  const deduped = new Map<string, SimpleCookie>();

  for (const part of rawHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;

    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1);
    if (!name || !value.trim()) continue;

    deduped.set(`${name}|${host}`, {
      name,
      value,
      domain: host.toLowerCase(),
      path: '/',
      secure: true,
    });
  }

  return Array.from(deduped.values());
}

export function filterAllowedCookiesForChannel(
  canal: CanalVenda,
  cookies: readonly SimpleCookie[]
): SimpleCookie[] {
  const spec = CHANNEL_LOGIN_SPECS[canal];
  if (!spec) return [];
  return cookies.filter((cookie) => {
    if (!cookie || typeof cookie.name !== 'string' || typeof cookie.value !== 'string') {
      return false;
    }
    if (!cookie.name.trim() || !cookie.value.trim()) return false;
    if (cookie.domain && !domainMatchesAllowedSuffix(cookie.domain, spec.allowedDomainSuffixes)) {
      return false;
    }
    return true;
  });
}

export function createCookieBridgeClient(deps: CookieBridgeDeps) {
  return {
    isNativeCookieBridgeAvailable(): boolean {
      return deps.getNativeModule() !== null;
    },

    async getChannelCookies(canal: CanalVenda): Promise<SimpleCookie[]> {
      const bridge = deps.getNativeModule();
      if (!bridge) return [];

      const spec = CHANNEL_LOGIN_SPECS[canal];
      if (!spec) return [];

      if (deps.platformOs === 'ios' && typeof bridge.getCookiesForDomains === 'function') {
        const raw = await bridge.getCookiesForDomains([...spec.allowedDomainSuffixes]);
        return filterAllowedCookiesForChannel(canal, raw);
      }

      if (typeof bridge.getCookiesForUrls === 'function') {
        const raw = await bridge.getCookiesForUrls([...spec.cookieQueryUrls]);
        return filterAllowedCookiesForChannel(canal, raw);
      }

      return [];
    },

    async clearChannelCookies(canal: CanalVenda): Promise<void> {
      const bridge = deps.getNativeModule();
      if (!bridge) return;

      const spec = CHANNEL_LOGIN_SPECS[canal];
      if (!spec) return;

      try {
        if (deps.platformOs === 'ios' && typeof bridge.clearCookiesForDomains === 'function') {
          await bridge.clearCookiesForDomains([...spec.allowedDomainSuffixes]);
          return;
        }
        if (typeof bridge.clearCookiesForUrls === 'function') {
          await bridge.clearCookiesForUrls([...spec.cookieQueryUrls]);
        }
      } catch {
        // Limpeza best-effort antes/depois do modal
      }
    },

    async clearAllWebViewCookies(): Promise<void> {
      const bridge = deps.getNativeModule();
      if (!bridge || typeof bridge.clearAllCookies !== 'function') return;
      try {
        await bridge.clearAllCookies();
      } catch {
        // Guarda defensiva durante purga de logout
      }
    },
  };
}
