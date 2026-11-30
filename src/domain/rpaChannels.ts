export type CanalVenda = 'enjoei' | 'facebook_marketplace' | 'olx';
export type StatusSessaoCanal = 'desconectado' | 'aguardando_login' | 'conectado' | 'expirado';
export type ChannelBadgeTone = 'success' | 'danger' | 'warning' | 'lavender';

export interface CanalMetadata {
  id: CanalVenda;
  nome: string;
  modo: string;
  opcional: boolean;
}

export const RPA_CHANNELS: readonly CanalMetadata[] = [
  { id: 'enjoei', nome: 'Enjoei', modo: 'Playwright · Principal', opcional: false },
  {
    id: 'facebook_marketplace',
    nome: 'Facebook Marketplace',
    modo: 'Playwright · Principal',
    opcional: false,
  },
  { id: 'olx', nome: 'OLX', modo: 'Playwright · Opcional', opcional: true },
] as const;

export interface CanalSessaoInfo {
  canal: CanalVenda;
  status: StatusSessaoCanal;
  ultima_validacao_at: string | null;
  ultimo_erro: string | null;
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

export function getChannelStatusBadge(status: StatusSessaoCanal): {
  label: string;
  tone: ChannelBadgeTone;
} {
  switch (status) {
    case 'conectado':
      return { label: 'Conectado', tone: 'success' };
    case 'expirado':
      return { label: 'Expirado', tone: 'danger' };
    case 'aguardando_login':
      return { label: 'Aguardando…', tone: 'warning' };
    default:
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
