export type SupportedRpaChannel = 'enjoei' | 'facebook_marketplace' | 'olx';

export interface SimpleCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface NormalizedPlaywrightCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  url?: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

export interface ChannelLoginSpec {
  canal: SupportedRpaChannel;
  loginUrl: string;
  verifyUrl: string;
  cookieQueryUrls: readonly string[];
  allowedDomainSuffixes: readonly string[];
  blockedAuthPathPattern: RegExp;
  optional: boolean;
  isAuthenticated: (parsedUrl: URL, cookies: readonly SimpleCookie[]) => boolean;
}

const ANALYTICS_COOKIE_PATTERN = /^(_ga|_gid|_fbp|_fbc|_gcl|__utm)/i;
const MAX_IMPORTED_COOKIES = 200;
const DEFAULT_PERSISTENT_TTL_SEC = 30 * 86_400;
const MAX_COOKIE_TTL_SEC = 365 * 86_400;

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

export const CHANNEL_LOGIN_SPECS: Record<SupportedRpaChannel, ChannelLoginSpec> = {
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

export function getEnabledChannels(enableOlx = true): SupportedRpaChannel[] {
  return (Object.values(CHANNEL_LOGIN_SPECS) as ChannelLoginSpec[])
    .filter((spec) => !spec.optional || enableOlx)
    .map((spec) => spec.canal);
}

/**
 * Determina com segurança se o navegador concluiu a autenticação real no canal.
 */
export function isAuthenticatedChannelSession(
  canal: SupportedRpaChannel,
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

function hasControlChars(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

function normalizeSameSite(
  rawSameSite: SimpleCookie['sameSite'],
  secure: boolean
): 'Strict' | 'Lax' | 'None' {
  if (rawSameSite === 'Strict') return 'Strict';
  if (rawSameSite === 'None') return secure ? 'None' : 'Lax';
  return 'Lax';
}

/**
 * Normaliza cookies coletados no celular para `BrowserContext.addCookies()` do Patchright
 * garantindo persistência (Unix seconds), escopo RFC 6265bis (`__Host-`, `__Secure-`) e allowlist por canal.
 */
export function normalizeImportedCookies(
  canal: SupportedRpaChannel,
  rawCookies: readonly SimpleCookie[],
  nowSec = Math.floor(Date.now() / 1000)
): NormalizedPlaywrightCookie[] {
  const spec = CHANNEL_LOGIN_SPECS[canal];
  if (!spec) return [];

  const canonicalHost = new URL(spec.verifyUrl).hostname.toLowerCase();
  const deduped = new Map<string, NormalizedPlaywrightCookie>();

  for (const raw of rawCookies.slice(0, MAX_IMPORTED_COOKIES)) {
    if (!raw || typeof raw.name !== 'string' || typeof raw.value !== 'string') continue;
    const name = raw.name.trim();
    const value = raw.value;
    if (!name || !value.trim() || hasControlChars(name) || hasControlChars(value)) continue;

    const rawDomain = typeof raw.domain === 'string' ? raw.domain.trim().toLowerCase() : '';
    if (rawDomain && !domainMatchesAllowedSuffix(rawDomain, spec.allowedDomainSuffixes)) {
      continue;
    }

    let expires = nowSec + DEFAULT_PERSISTENT_TTL_SEC;
    if (typeof raw.expires === 'number' && Number.isFinite(raw.expires) && raw.expires > 0) {
      const candidateSec = raw.expires > 1e11 ? Math.floor(raw.expires / 1000) : Math.floor(raw.expires);
      if (candidateSec <= nowSec) {
        continue;
      }
      expires = Math.min(candidateSec, nowSec + MAX_COOKIE_TTL_SEC);
    }

    const safePath =
      typeof raw.path === 'string' && raw.path.startsWith('/') && !hasControlChars(raw.path)
        ? raw.path
        : '/';

    if (name.startsWith('__Host-')) {
      const hostTarget = rawDomain ? normalizeDomainHost(rawDomain) : canonicalHost;
      const url = `https://${hostTarget}/`;
      const normalized: NormalizedPlaywrightCookie = {
        name,
        value,
        url,
        expires,
        httpOnly: raw.httpOnly ?? true,
        secure: true,
        sameSite: normalizeSameSite(raw.sameSite, true),
      };
      deduped.set(`${name}|${url}|/`, normalized);
      continue;
    }

    const secure = name.startsWith('__Secure-') ? true : (raw.secure ?? true);
    const domain = rawDomain
      ? rawDomain.startsWith('.')
        ? rawDomain
        : `.${normalizeDomainHost(rawDomain)}`
      : `.${spec.allowedDomainSuffixes[0]}`;

    const normalized: NormalizedPlaywrightCookie = {
      name,
      value,
      domain,
      path: safePath,
      expires,
      httpOnly: raw.httpOnly ?? false,
      secure,
      sameSite: normalizeSameSite(raw.sameSite, secure),
    };
    deduped.set(`${name}|${domain}|${safePath}`, normalized);
  }

  return Array.from(deduped.values());
}
