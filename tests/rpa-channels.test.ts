import { describe, expect, it } from 'bun:test';

import {
  getChannelStatusBadge,
  RPA_CHANNELS,
  validateHttpsWorkerUrl,
} from '@/domain/rpaChannels';
import {
  getEnabledChannels,
  isAuthenticatedChannelSession,
} from '../services/rpa-worker/src/channelDetectors';

describe('RPA Channels & Login Detectors (Enjoei, Facebook Marketplace, OLX)', () => {
  it('expõe apenas Enjoei e Facebook Marketplace (principais) + OLX (opcional)', () => {
    expect(RPA_CHANNELS.map((c) => c.id)).toEqual(['enjoei', 'facebook_marketplace', 'olx']);
    expect(RPA_CHANNELS.find((c) => c.id === 'olx')?.opcional).toBe(true);
    expect(getEnabledChannels(false)).toEqual(['enjoei', 'facebook_marketplace']);
    expect(getEnabledChannels(true)).toEqual(['enjoei', 'facebook_marketplace', 'olx']);
  });

  it('Enjoei NÃO dispara falso positivo na própria tela /usuario/identifique-se ou /usuario/entrar', () => {
    expect(
      isAuthenticatedChannelSession(
        'enjoei',
        'https://www.enjoei.com.br/usuario/identifique-se',
        []
      )
    ).toBe(false);

    expect(
      isAuthenticatedChannelSession(
        'enjoei',
        'https://www.enjoei.com.br/usuario/identifique-se?step=2fa',
        [{ name: 'remember_user_token', value: 'abc', domain: '.enjoei.com.br' }]
      )
    ).toBe(false);

    expect(
      isAuthenticatedChannelSession('enjoei', 'https://www.enjoei.com.br/vender', [])
    ).toBe(true);

    expect(
      isAuthenticatedChannelSession('enjoei', 'https://www.enjoei.com.br/', [
        { name: 'enjoei_token', value: 'tok_live', domain: '.enjoei.com.br' },
      ])
    ).toBe(true);
  });

  it('Facebook Marketplace exige cookie c_user numérico válido e bloqueia checkpoint/login', () => {
    // Marketplace deslogado (sem c_user) = falso
    expect(
      isAuthenticatedChannelSession(
        'facebook_marketplace',
        'https://m.facebook.com/marketplace/',
        [{ name: 'datr', value: 'xyz', domain: '.facebook.com' }]
      )
    ).toBe(false);

    // Checkpoint de 2FA mesmo com c_user = falso
    expect(
      isAuthenticatedChannelSession(
        'facebook_marketplace',
        'https://m.facebook.com/checkpoint/?next=marketplace',
        [{ name: 'c_user', value: '10000123456', domain: '.facebook.com' }]
      )
    ).toBe(false);

    // Home autenticada após login com c_user válido = verdadeiro
    expect(
      isAuthenticatedChannelSession(
        'facebook_marketplace',
        'https://m.facebook.com/home.php',
        [{ name: 'c_user', value: '10000123456', domain: '.facebook.com' }]
      )
    ).toBe(true);
  });

  it('OLX rejeita /acesso e confirma meus-anuncios ou anuncia.olx.com.br', () => {
    expect(
      isAuthenticatedChannelSession('olx', 'https://conta.olx.com.br/acesso', [])
    ).toBe(false);

    expect(
      isAuthenticatedChannelSession('olx', 'https://conta.olx.com.br/meus-anuncios', [])
    ).toBe(true);

    expect(
      isAuthenticatedChannelSession('olx', 'https://anuncia.olx.com.br/', [])
    ).toBe(true);
  });

  it('validateHttpsWorkerUrl exige HTTPS privado Tailscale e bloqueia HTTP/localhost', () => {
    expect(validateHttpsWorkerUrl('https://pc-linux.tailnet.ts.net/')).toBe(
      'https://pc-linux.tailnet.ts.net'
    );
    expect(() => validateHttpsWorkerUrl('http://pc-linux.tailnet.ts.net')).toThrow(/HTTPS/i);
    expect(() => validateHttpsWorkerUrl('https://127.0.0.1:3333')).toThrow(/localhost/i);
    expect(() => validateHttpsWorkerUrl('not-a-url')).toThrow(/inválido/i);
  });

  it('mapeia corretamente os badges de status de sessão', () => {
    expect(getChannelStatusBadge('conectado')).toEqual({ label: 'Conectado', tone: 'success' });
    expect(getChannelStatusBadge('expirado')).toEqual({ label: 'Expirado', tone: 'danger' });
    expect(getChannelStatusBadge('aguardando_login').tone).toBe('warning');
    expect(getChannelStatusBadge('desconectado').tone).toBe('lavender');
  });
});
