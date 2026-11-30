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
}

export const CHANNEL_LOGIN_SPECS: Record<SupportedRpaChannel, ChannelLoginSpec> = {
  enjoei: {
    canal: 'enjoei',
    loginUrl: 'https://www.enjoei.com.br/usuario/identifique-se',
    optional: false,
  },
  facebook_marketplace: {
    canal: 'facebook_marketplace',
    loginUrl: 'https://m.facebook.com/login/?next=https%3A%2F%2Fm.facebook.com%2Fmarketplace%2F',
    optional: false,
  },
  olx: {
    canal: 'olx',
    loginUrl: 'https://conta.olx.com.br/acesso',
    optional: true,
  },
};

export function getEnabledChannels(enableOlx = true): SupportedRpaChannel[] {
  return enableOlx ? ['enjoei', 'facebook_marketplace', 'olx'] : ['enjoei', 'facebook_marketplace'];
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

/**
 * Determina com segurança se o navegador interativo concluiu a autenticação real no canal.
 * Evita falsos positivos nas próprias telas de login/2FA/checkpoint e falsos negativos
 * quando o marketplace redireciona para a home autenticada após o login.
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

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (canal === 'enjoei') {
    if (!host.endsWith('enjoei.com.br')) return false;
    // Bloqueia explicitamente todas as rotas de autenticação/cadastro/recuperação
    const isAuthPath =
      /\/(identifique-se|entrar|login|cadastro|registrar|esqueci|recuperar|nova-senha|oauth|checkpoint)/i.test(
        path
      );
    if (isAuthPath) return false;

    const hasEnjoeiAuthCookie = hasCookieMatching(
      cookies,
      'enjoei.com.br',
      /^(remember_user_token|enjoei_token|auth_token|user_session|_enjoei_user)$/i
    );
    const isConfirmedPostLoginPath =
      /^\/(vender|minha-lojinha|perfil|usuario\/perfil|usuario\/vendas|@[^/]+)/i.test(path);

    return hasEnjoeiAuthCookie || isConfirmedPostLoginPath;
  }

  if (canal === 'facebook_marketplace') {
    if (!host.endsWith('facebook.com')) return false;
    const isAuthOrCheckpoint =
      /\/(login|checkpoint|two_step_verification|recover|reg|r\.php)/i.test(path);
    if (isAuthOrCheckpoint) return false;

    // Cookie canônico do Facebook indicando sessão autenticada com ID numérico do usuário
    return hasCookieMatching(cookies, 'facebook.com', /^c_user$/i, /^\d{4,}$/);
  }

  if (canal === 'olx') {
    if (!host.endsWith('olx.com.br')) return false;
    const isAuthOrChallenge =
      /\/(acesso|login|cadastro|recuperar|esqueci|challenge|oauth|verificar)/i.test(path);
    if (isAuthOrChallenge) return false;

    const hasOlxAuthCookie = hasCookieMatching(
      cookies,
      'olx.com.br',
      /^(olx_token|access_token|auth_token|user_token|account_session|olx_user)$/i
    );
    const isConfirmedPostLoginHostOrPath =
      (host === 'conta.olx.com.br' &&
        /^\/(meus-anuncios|anuncios|perfil|minha-conta|chat|favoritos)/i.test(path)) ||
      host === 'anuncia.olx.com.br';

    return hasOlxAuthCookie || isConfirmedPostLoginHostOrPath;
  }

  return false;
}
