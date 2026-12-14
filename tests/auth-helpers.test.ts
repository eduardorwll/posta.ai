import { describe, expect, it } from 'bun:test';

import { parseAuthDeepLink } from '@/domain/authDeepLink';
import { traduzirErroAuth } from '@/domain/authErrors';

describe('src/domain/authErrors (traduzirErroAuth)', () => {
  it('mapeia erros conhecidos do Supabase Auth, OTP e recovery para português claro', () => {
    expect(traduzirErroAuth('over_email_send_rate_limit')).toContain('Limite de envio');
    expect(traduzirErroAuth({ message: 'Email not confirmed' })).toContain('ainda não confirmado');
    expect(traduzirErroAuth('Invalid login credentials')).toContain('incorretos');
    expect(traduzirErroAuth('User already registered')).toContain('já está cadastrado');
    expect(traduzirErroAuth('Password should be at least 6 characters')).toContain('mínimo 6');
    expect(traduzirErroAuth('same_password')).toContain('diferente da senha atual');
    expect(traduzirErroAuth('Token has expired or is invalid')).toContain('Código inválido');
    expect(traduzirErroAuth('otp_expired')).toContain('link de recuperação expirou');
    expect(traduzirErroAuth('Auth session missing')).toContain('Sessão de recuperação');
    expect(traduzirErroAuth('PKCE code verifier missing')).toContain('mesmo aparelho');
  });

  it('preserva diagnósticos ricos de gateway/defensiveFetch e trata parse/network', () => {
    const gatewayMsg = 'Portal Cativo detectado no Wi-Fi (HTTP 200 HTML)';
    expect(traduzirErroAuth(gatewayMsg)).toBe(gatewayMsg);
    expect(traduzirErroAuth('Cloudflare HTTP 403')).toBe('Cloudflare HTTP 403');
    expect(traduzirErroAuth('SyntaxError: JSON Parse error')).toContain('Instabilidade temporária');
    expect(traduzirErroAuth('Failed to fetch')).toContain('Falha de conexão');
    expect(traduzirErroAuth(null)).toContain('erro inesperado');
  });
});

describe('src/domain/authDeepLink (parseAuthDeepLink)', () => {
  it('suporta custom scheme postaaiapp:// e Expo Go exp://.../--/redefinir-senha', () => {
    expect(parseAuthDeepLink('postaaiapp://redefinir-senha?code=pkce-123')).toEqual({
      kind: 'pkce_code',
      code: 'pkce-123',
      isRecovery: true,
    });

    expect(
      parseAuthDeepLink(
        'exp://192.168.0.10:8081/--/redefinir-senha#access_token=at&refresh_token=rt&type=recovery'
      )
    ).toEqual({
      kind: 'session_tokens',
      accessToken: 'at',
      refreshToken: 'rt',
      isRecovery: true,
    });
  });

  it('trata token_hash, error_code e ignora URLs irrelevantes ou incompletas', () => {
    expect(parseAuthDeepLink('postaaiapp://?token_hash=th_1&type=signup')).toEqual({
      kind: 'token_hash',
      tokenHash: 'th_1',
      otpType: 'signup',
      isRecovery: false,
    });

    expect(parseAuthDeepLink('postaaiapp://redefinir-senha?token_hash=th_2')).toEqual({
      kind: 'token_hash',
      tokenHash: 'th_2',
      otpType: 'recovery',
      isRecovery: true,
    });

    expect(parseAuthDeepLink('postaaiapp://#error_code=otp_expired')).toEqual({
      kind: 'error',
      rawError: 'otp_expired',
    });

    expect(parseAuthDeepLink('postaaiapp://#access_token=only-access')).toEqual({
      kind: 'ignored',
    });
    expect(parseAuthDeepLink('postaaiapp://produtos/123')).toEqual({ kind: 'ignored' });
  });
});
