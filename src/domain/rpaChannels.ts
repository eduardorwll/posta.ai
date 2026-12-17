export type CanalVenda = 'enjoei' | 'facebook_marketplace' | 'olx';
export type DurableChannelStatus = 'desconectado' | 'conectado' | 'expirado';
/** Inclui 'aguardando_login' apenas para leitura legada do banco antes da reconciliação. */
export type StatusSessaoCanal = DurableChannelStatus | 'aguardando_login';
export type ChannelBadgeTone = 'success' | 'danger' | 'warning' | 'lavender';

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

export interface CanalMetadata {
  id: CanalVenda;
  nome: string;
  modo: string;
  opcional: boolean;
}

export const RPA_CHANNELS: readonly CanalMetadata[] = [
  { id: 'enjoei', nome: 'Enjoei', modo: 'Coleta no celular · Principal', opcional: false },
  {
    id: 'facebook_marketplace',
    nome: 'Facebook Marketplace',
    modo: 'Coleta no celular · Principal',
    opcional: false,
  },
  { id: 'olx', nome: 'OLX', modo: 'Coleta no celular · Opcional', opcional: true },
] as const;

export interface CanalSessaoInfo {
  canal: CanalVenda;
  status: DurableChannelStatus;
  ultima_validacao_at: string | null;
  ultimo_erro: string | null;
  has_local_profile?: boolean;
}

export function createDefaultChannelSessions(): Record<CanalVenda, CanalSessaoInfo> {
  return {
    enjoei: {
      canal: 'enjoei',
      status: 'desconectado',
      ultima_validacao_at: null,
      ultimo_erro: null,
    },
    facebook_marketplace: {
      canal: 'facebook_marketplace',
      status: 'desconectado',
      ultima_validacao_at: null,
      ultimo_erro: null,
    },
    olx: {
      canal: 'olx',
      status: 'desconectado',
      ultima_validacao_at: null,
      ultimo_erro: null,
    },
  };
}

export function getChannelStatusBadge(status: DurableChannelStatus): {
  label: string;
  tone: ChannelBadgeTone;
} {
  switch (status) {
    case 'conectado':
      return { label: 'Conectado', tone: 'success' };
    case 'expirado':
      return { label: 'Expirado', tone: 'danger' };
    case 'desconectado':
      return { label: 'Desconectado', tone: 'lavender' };
  }
}

/**
 * Valida que a URL do Worker RPA usa HTTPS privado (ex.: Tailscale Serve) e não loopback/HTTP.
 */
export function validateHttpsWorkerUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Endereço do publicador local inválido. Verifique a URL HTTPS do Tailscale.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(
      'A conexão com o publicador exige HTTPS privado via Tailscale para proteger sua sessão.'
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    throw new Error('Endereço local do computador (localhost) não é acessível pelo celular.');
  }

  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}
