import type { ServerProfileErrorCode } from './serverProfile';

export const CONNECT_SERVER_SEGMENT = 'conectar-servidor';
export const CONNECT_SERVER_ROUTE = '/(auth)/conectar-servidor';

export type ServerGateDecision = 'wait' | 'redirect_connect' | 'allow';

/** Gate do layout raiz: só decide após hidratar o `ServerProfile`; sem servidor => tela de conexão. */
export function resolveServerGate(params: {
  isHydrated: boolean;
  isConfigured: boolean;
  segments: readonly string[];
}): ServerGateDecision {
  if (!params.isHydrated) return 'wait';
  if (params.isConfigured) return 'allow';
  const onConnectScreen = params.segments[0] === '(auth)' && params.segments[1] === CONNECT_SERVER_SEGMENT;
  return onConnectScreen ? 'allow' : 'redirect_connect';
}

export function isPairDeepLink(url: string | null | undefined): url is string {
  return typeof url === 'string' && /^postaaiapp:\/\/pair(\?|$)/i.test(url.trim());
}

const ERROR_MESSAGES: Record<ServerProfileErrorCode, string> = {
  invalid_uri: 'QR Code inválido: não é um pareamento do posta.ai.',
  unsupported_version: 'Versão de pareamento não suportada. Atualize o aplicativo.',
  invalid_mode: 'Modo de servidor inválido.',
  invalid_url: 'URL inválida.',
  insecure_cloud_url: 'O modo Nuvem exige uma URL https://.',
  insecure_local_url: 'No modo Local use https:// ou http:// apenas em IP de rede privada (10.x, 172.16–31.x, 192.168.x).',
  invalid_key: 'Chave pública (anon/publishable) inválida.',
  service_role_key: 'Chave secreta (service_role) rejeitada. Use somente a chave pública anon/publishable.',
};

export function describeServerProfileError(code: ServerProfileErrorCode): string {
  return ERROR_MESSAGES[code];
}

/** Mascara o host para exibição (`abc•••.supabase.co`, `192.168.•.•`). */
export function maskHost(url: string | null | undefined): string {
  const host = (url ?? '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/)[0] ?? '';
  if (!host) return '—';
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+(:\d+)?$/.exec(host);
  if (ipv4) return `${ipv4[1]}.${ipv4[2]}.•.•${ipv4[3] ?? ''}`;
  const [first = '', ...rest] = host.split('.');
  const visible = first.slice(0, 3);
  return [`${visible}•••`, ...rest].join('.');
}
