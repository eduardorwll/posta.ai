import type { CanalVenda, SimpleCookie } from '@/domain/rpaChannels';

export interface ChannelLoginSpec {
  canal: CanalVenda;
  loginUrl: string;
  verifyUrl: string;
  cookieQueryUrls: readonly string[];
  allowedDomainSuffixes: readonly string[];
  blockedAuthPathPattern: RegExp;
  optional: boolean;
  isAuthenticated: (parsedUrl: URL, cookies: readonly SimpleCookie[]) => boolean;
}

const ANALYTICS_COOKIE_PATTERN = /^(_ga|_gid|_fbp|_fbc|_gcl|__utm)/i;

function normalizeDomainHost(rawDomain: string): string {
  return rawDomain.trim().toLowerCase().replace(/^\.+/, '');
}

function isIpOrPortHost(host: string): boolean {
  if (!host || host.includes(':') || host.includes('/') || host.includes('\\')) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (host === 'localhost') return true;
  return false;
}

export function domainMatchesAllowedSuffix(
  rawDomain: string,
  allowedSuffixes: readonly string[]
): boolean {
  const host = normalizeDomainHost(rawDomain);
  if (isIpOrPortHost(host)) return false;
  return allowedSuffixes.some((rawSuffix) => {
    const suffix = normalizeDomainHost(rawSuffix);
    if (!suffix) return false;
    return host === suffix || host.endsWith(`.${suffix}`);
  });
}

function hasCookieMatching(
  cookies: readonly SimpleCookie[],
  allowedSuffixes: readonly string[],
  namePattern: RegExp,
  valuePattern?: RegExp
): boolean {
  return cookies.some((cookie) => {
    const domainOk = cookie.domain
      ? domainMatchesAllowedSuffix(cookie.domain, allowedSuffixes)
      : true;
    const nameOk = namePattern.test(cookie.name);
    const trimmedVal = cookie.value?.trim() ?? '';
    const valueOk = trimmedVal.length > 0 && (!valuePattern || valuePattern.test(trimmedVal));
    return domainOk && nameOk && valueOk;
  });
}

function hasSubstantialSessionCookie(
  cookies: readonly SimpleCookie[],
  allowedSuffixes: readonly string[]
): boolean {
  return cookies.some((cookie) => {
    const domainOk = cookie.domain
      ? domainMatchesAllowedSuffix(cookie.domain, allowedSuffixes)
      : true;
    if (!domainOk) return false;
    if (ANALYTICS_COOKIE_PATTERN.test(cookie.name)) return false;
    return (cookie.value?.trim().length ?? 0) >= 12;
  });
}

/**
 * Espelho canônico das especificações do Worker (`services/rpa-worker/src/channelDetectors.ts`).
 * Paridade garantida por `tests/rpa-channels.test.ts` (Metro isola `services/`).
 */
export const CHANNEL_LOGIN_SPECS: Record<CanalVenda, ChannelLoginSpec> = {
  enjoei: {
    canal: 'enjoei',
    loginUrl: 'https://www.enjoei.com.br/usuario/identifique-se',
    verifyUrl: 'https://www.enjoei.com.br/vender',
    cookieQueryUrls: [
      'https://www.enjoei.com.br/',
      'https://www.enjoei.com.br/usuario/',
      'https://api.enjoei.com.br/',
    ],
    allowedDomainSuffixes: ['enjoei.com.br'],
    blockedAuthPathPattern:
      /\/(identifique-se|entrar|login|cadastro|registrar|esqueci|recuperar|nova-senha|oauth|checkpoint)/i,
    optional: false,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!domainMatchesAllowedSuffix(host, ['enjoei.com.br'])) return false;
      if (CHANNEL_LOGIN_SPECS.enjoei.blockedAuthPathPattern.test(path)) return false;

      const hasKnownAuthCookie = hasCookieMatching(
        cookies,
        ['enjoei.com.br'],
        /^(remember_user_token|enjoei_token|auth_token|user_session|_enjoei_user|_enjoei_session|enjoei_session|__Secure-.*session.*)$/i
      );
      if (hasKnownAuthCookie) return true;

      const isProtectedPath = /^\/(vender|minha-lojinha|usuario\/perfil|usuario\/vendas)/i.test(
        path
      );
      return isProtectedPath && hasSubstantialSessionCookie(cookies, ['enjoei.com.br']);
    },
  },
  facebook_marketplace: {
    canal: 'facebook_marketplace',
    loginUrl: 'https://m.facebook.com/login/?next=https%3A%2F%2Fm.facebook.com%2Fmarketplace%2F',
    verifyUrl: 'https://m.facebook.com/marketplace/',
    cookieQueryUrls: [
      'https://m.facebook.com/',
      'https://www.facebook.com/',
      'https://facebook.com/',
    ],
    allowedDomainSuffixes: ['facebook.com'],
    blockedAuthPathPattern: /\/(login|checkpoint|two_step_verification|recover|reg|r\.php)/i,
    optional: false,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!domainMatchesAllowedSuffix(host, ['facebook.com'])) return false;
      if (CHANNEL_LOGIN_SPECS.facebook_marketplace.blockedAuthPathPattern.test(path)) {
        return false;
      }

      const hasCUser = hasCookieMatching(cookies, ['facebook.com'], /^c_user$/i, /^\d{4,}$/);
      const hasXs = hasCookieMatching(cookies, ['facebook.com'], /^xs$/i, /^.{8,}$/);
      return hasCUser && hasXs;
    },
  },
  olx: {
    canal: 'olx',
    loginUrl: 'https://conta.olx.com.br/acesso',
    verifyUrl: 'https://conta.olx.com.br/meus-anuncios',
    cookieQueryUrls: [
      'https://conta.olx.com.br/',
      'https://www.olx.com.br/',
      'https://anuncia.olx.com.br/',
    ],
    allowedDomainSuffixes: ['olx.com.br'],
    blockedAuthPathPattern:
      /\/(acesso|login|cadastro|recuperar|esqueci|challenge|oauth|verificar)/i,
    optional: true,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!domainMatchesAllowedSuffix(host, ['olx.com.br'])) return false;
      if (CHANNEL_LOGIN_SPECS.olx.blockedAuthPathPattern.test(path)) return false;

      const hasKnownAuthCookie = hasCookieMatching(
        cookies,
        ['olx.com.br'],
        /^(olx_token|access_token|auth_token|user_token|account_session|olx_user|session_id|token)$/i
      );
      if (hasKnownAuthCookie) return true;

      const isProtectedRoute =
        (host === 'conta.olx.com.br' &&
          /^\/(meus-anuncios|anuncios|perfil|minha-conta|chat|favoritos)/i.test(path)) ||
        host === 'anuncia.olx.com.br';
      return isProtectedRoute && hasSubstantialSessionCookie(cookies, ['olx.com.br']);
    },
  },
};

export function isAuthenticatedChannelSession(
  canal: CanalVenda,
  currentUrl: string,
  cookies: readonly SimpleCookie[]
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(currentUrl);
  } catch {
    return false;
  }
  return CHANNEL_LOGIN_SPECS[canal]?.isAuthenticated(parsed, cookies) ?? false;
}

export function isOAuthBlockedUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return (
    host === 'accounts.google.com' ||
    host.endsWith('.accounts.google.com') ||
    host === 'appleid.apple.com'
  );
}

export function isAllowedWebViewUrl(rawUrl: string): boolean {
  if (rawUrl === 'about:blank') return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:';
}
