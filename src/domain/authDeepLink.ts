export type AuthOtpType = 'email' | 'signup' | 'recovery' | 'invite' | 'magiclink';

export type ParsedAuthDeepLink =
  | { kind: 'error'; rawError: string }
  | {
      kind: 'session_tokens';
      accessToken: string;
      refreshToken: string;
      isRecovery: boolean;
    }
  | { kind: 'pkce_code'; code: string; isRecovery: boolean }
  | {
      kind: 'token_hash';
      tokenHash: string;
      otpType: AuthOtpType;
      isRecovery: boolean;
    }
  | { kind: 'ignored' };

const ALLOWED_OTP_TYPES = new Set<string>(['email', 'signup', 'recovery', 'invite', 'magiclink']);

function splitUrlParts(rawUrl: string): {
  hostAndPath: string;
  queryParams: URLSearchParams;
  hashParams: URLSearchParams;
} {
  const hashIndex = rawUrl.indexOf('#');
  const beforeHash = hashIndex >= 0 ? rawUrl.slice(0, hashIndex) : rawUrl;
  const hashPart = hashIndex >= 0 ? rawUrl.slice(hashIndex + 1) : '';

  const queryIndex = beforeHash.indexOf('?');
  const hostAndPath = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const queryPart = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '';

  return {
    hostAndPath,
    queryParams: new URLSearchParams(queryPart),
    hashParams: new URLSearchParams(hashPart),
  };
}

function hasRecoveryRoute(hostAndPath: string): boolean {
  const normalized = hostAndPath.toLowerCase();
  // Suporta custom scheme (`postaaiapp://redefinir-senha`), Expo Go (`exp://host/--/redefinir-senha`) e HTTPS
  return /(?:^|\/)redefinir-senha(?:\/|$)/.test(normalized);
}

/**
 * Parser puro de deep links de autenticação do Supabase/Expo (0 dependências RN/Expo).
 */
export function parseAuthDeepLink(url: string): ParsedAuthDeepLink {
  const trimmed = url.trim();
  if (!trimmed) return { kind: 'ignored' };

  const { hostAndPath, queryParams, hashParams } = splitUrlParts(trimmed);

  const linkError =
    hashParams.get('error_code') ||
    queryParams.get('error_code') ||
    hashParams.get('error_description') ||
    queryParams.get('error_description') ||
    hashParams.get('error') ||
    queryParams.get('error');

  if (linkError) {
    return { kind: 'error', rawError: linkError };
  }

  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  const code = queryParams.get('code');
  const tokenHash = queryParams.get('token_hash');
  const queryType = queryParams.get('type');
  const hashType = hashParams.get('type');

  const isRecovery =
    hashType === 'recovery' ||
    queryType === 'recovery' ||
    hasRecoveryRoute(hostAndPath);

  if (accessToken && refreshToken) {
    return {
      kind: 'session_tokens',
      accessToken,
      refreshToken,
      isRecovery,
    };
  }

  if (code) {
    return {
      kind: 'pkce_code',
      code,
      isRecovery,
    };
  }

  if (tokenHash) {
    const otpType: AuthOtpType =
      queryType && ALLOWED_OTP_TYPES.has(queryType)
        ? (queryType as AuthOtpType)
        : isRecovery
          ? 'recovery'
          : 'email';
    return {
      kind: 'token_hash',
      tokenHash,
      otpType,
      isRecovery: isRecovery || otpType === 'recovery',
    };
  }

  return { kind: 'ignored' };
}
