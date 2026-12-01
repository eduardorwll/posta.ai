import type { SupportedRpaChannel } from './sessionTokens.ts';

export interface SimpleCookie {
  name: string;
  value: string;
  domain?: string;
}

export interface ChannelLoginSpec {
  canal: SupportedRpaChannel;
  loginUrl: string;
  optional: boolean;
  isAuthenticated: (parsedUrl: URL, cookies: readonly SimpleCookie[]) => boolean;
}

function hasCookieMatching(
  cookies: readonly SimpleCookie[],
  domainSubstr: string,
  namePattern: RegExp,
  valuePattern?: RegExp
): boolean {
  return cookies.some((cookie) => {
    const domainOk = !cookie.domain || cookie.domain.toLowerCase().includes(domainSubstr);
    const nameOk = namePattern.test(cookie.name);
    const valueOk =
      Boolean(cookie.value && cookie.value.trim().length > 0) &&
      (!valuePattern || valuePattern.test(cookie.value));
    return domainOk && nameOk && valueOk;
  });
}

export const CHANNEL_LOGIN_SPECS: Record<SupportedRpaChannel, ChannelLoginSpec> = {
  enjoei: {
    canal: 'enjoei',
    loginUrl: 'https://www.enjoei.com.br/usuario/identifique-se',
    optional: false,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!host.endsWith('enjoei.com.br')) return false;
      const isAuthPath =
        /\/(identifique-se|entrar|login|cadastro|registrar|esqueci|recuperar|nova-senha|oauth|checkpoint)/i.test(
          path
        );
      if (isAuthPath) return false;

      const hasAuthCookie = hasCookieMatching(
        cookies,
        'enjoei.com.br',
        /^(remember_user_token|enjoei_token|auth_token|user_session|_enjoei_user)$/i
      );
      const isPostLoginPath =
        /^\/(vender|minha-lojinha|perfil|usuario\/perfil|usuario\/vendas|@[^/]+)/i.test(path);
      return hasAuthCookie || isPostLoginPath;
    },
  },
  facebook_marketplace: {
    canal: 'facebook_marketplace',
    loginUrl: 'https://m.facebook.com/login/?next=https%3A%2F%2Fm.facebook.com%2Fmarketplace%2F',
    optional: false,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!host.endsWith('facebook.com')) return false;
      const isAuthOrCheckpoint =
        /\/(login|checkpoint|two_step_verification|recover|reg|r\.php)/i.test(path);
      if (isAuthOrCheckpoint) return false;
      return hasCookieMatching(cookies, 'facebook.com', /^c_user$/i, /^\d{4,}$/);
    },
  },
  olx: {
    canal: 'olx',
    loginUrl: 'https://conta.olx.com.br/acesso',
    optional: true,
    isAuthenticated: (parsed, cookies) => {
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();
      if (!host.endsWith('olx.com.br')) return false;
      const isAuthOrChallenge =
        /\/(acesso|login|cadastro|recuperar|esqueci|challenge|oauth|verificar)/i.test(path);
      if (isAuthOrChallenge) return false;

      const hasAuthCookie = hasCookieMatching(
        cookies,
        'olx.com.br',
        /^(olx_token|access_token|auth_token|user_token|account_session|olx_user)$/i
      );
      const isPostLogin =
        (host === 'conta.olx.com.br' &&
          /^\/(meus-anuncios|anuncios|perfil|minha-conta|chat|favoritos)/i.test(path)) ||
        host === 'anuncia.olx.com.br';
      return hasAuthCookie || isPostLogin;
    },
  },
};

export function getEnabledChannels(enableOlx = true): SupportedRpaChannel[] {
  return (Object.values(CHANNEL_LOGIN_SPECS) as ChannelLoginSpec[])
    .filter((spec) => !spec.optional || enableOlx)
    .map((spec) => spec.canal);
}

/**
 * Determina com segurança se o navegador interativo concluiu a autenticação real no canal.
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
