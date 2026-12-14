import {
  createDefaultChannelSessions,
  validateHttpsWorkerUrl,
  type CanalSessaoInfo,
  type CanalVenda,
  type StatusSessaoCanal,
} from '@/domain/rpaChannels';
import { createDefensiveFetch } from '@/lib/defensiveFetch';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export interface WorkerStatusInfo {
  online: boolean;
  hostname?: string;
  tailscaleUrl?: string | null;
  lastSeenAt?: string;
  activeChannels?: CanalVenda[];
}

export interface ChannelsOverview {
  sessions: Record<CanalVenda, CanalSessaoInfo>;
  worker: WorkerStatusInfo;
  diagnosticError: string | null;
}

export type DynamicSessionStartResult =
  | { alreadyAuthenticated: true }
  | { alreadyAuthenticated: false; sessionUrl: string; expiresAt: string };

const WORKER_STALE_MS = 3 * 60 * 1000; // 3 minutos sem heartbeat = offline
const workerFetch = createDefensiveFetch(globalThis.fetch, {
  apiTimeoutMs: 35_000, // Inclui até 30s de boot do Chromium + goto no worker
  uploadTimeoutMs: 45_000,
});

export async function fetchChannelsAndWorkerStatus(): Promise<ChannelsOverview> {
  const defaultSessions = createDefaultChannelSessions();

  if (!isSupabaseConfigured) {
    return {
      sessions: defaultSessions,
      worker: { online: false },
      diagnosticError: 'Supabase não configurado neste dispositivo.',
    };
  }

  try {
    const [sessRes, hbRes] = await Promise.all([
      supabase.from('canal_sessoes').select('canal, status, ultima_validacao_at, ultimo_erro'),
      supabase
        .from('worker_heartbeat')
        .select('hostname, tailscale_url, last_seen_at, active_channels')
        .order('last_seen_at', { ascending: false })
        .limit(1),
    ]);

    const errors: string[] = [];
    if (sessRes.error) {
      errors.push(`Sessões: ${sessRes.error.message}`);
    } else if (Array.isArray(sessRes.data)) {
      for (const row of sessRes.data) {
        const canal = row.canal as CanalVenda;
        if (canal in defaultSessions) {
          defaultSessions[canal] = {
            canal,
            status: row.status as StatusSessaoCanal,
            ultima_validacao_at: row.ultima_validacao_at ?? null,
            ultimo_erro: row.ultimo_erro ?? null,
          };
        }
      }
    }

    if (hbRes.error) {
      errors.push(`Publicador: ${hbRes.error.message}`);
    }

    const latestWorker = !hbRes.error && hbRes.data?.[0] ? hbRes.data[0] : null;
    const isOnline = latestWorker?.last_seen_at
      ? Date.now() - new Date(latestWorker.last_seen_at).getTime() <= WORKER_STALE_MS
      : false;

    const rawActive = Array.isArray(latestWorker?.active_channels)
      ? (latestWorker.active_channels.filter(
          (c: unknown): c is CanalVenda =>
            c === 'enjoei' || c === 'facebook_marketplace' || c === 'olx'
        ) as CanalVenda[])
      : undefined;

    return {
      sessions: defaultSessions,
      worker: {
        online: isOnline,
        hostname: latestWorker?.hostname,
        tailscaleUrl: latestWorker?.tailscale_url ?? process.env.EXPO_PUBLIC_RPA_WORKER_URL ?? null,
        lastSeenAt: latestWorker?.last_seen_at,
        activeChannels: rawActive,
      },
      diagnosticError: errors.length > 0 ? errors.join(' | ') : null,
    };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : 'Não foi possível consultar o status dos canais.';
    return {
      sessions: defaultSessions,
      worker: { online: false },
      diagnosticError: msg,
    };
  }
}

async function postSessionStart(
  endpoint: string,
  canal: CanalVenda,
  accessToken: string,
  fetchFn: typeof fetch
): Promise<Response> {
  return fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ canal }),
  });
}

function normalizeWorkerNetworkError(err: unknown): Error {
  const rawMsg = err instanceof Error ? err.message : '';
  if (
    rawMsg.includes('ConnectException') ||
    rawMsg.includes('Failed to connect') ||
    rawMsg.includes('ECONNREFUSED') ||
    rawMsg.includes('Network request failed') ||
    rawMsg.includes('fetch failed')
  ) {
    return new Error(
      'Não foi possível conectar na porta 443 do computador. Rode `tailscale serve --bg --https=443 http://127.0.0.1:3333` no Linux e confirme que o Tailscale está ativo no celular.'
    );
  }
  return err instanceof Error
    ? err
    : new Error('Falha ao comunicar com o publicador local via Tailscale.');
}

async function getValidAccessToken(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new Error('Autentique-se novamente antes de conectar um canal de venda.');
  }
  return session.access_token;
}

async function callWorkerEndpointWithAuthRetry(
  endpoint: string,
  canal: CanalVenda,
  fetchFn: typeof fetch
): Promise<Response> {
  let accessToken = await getValidAccessToken();

  try {
    let response = await postSessionStart(endpoint, canal, accessToken, fetchFn);
    if (response.status === 401) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.data.session?.access_token) {
        accessToken = refreshed.data.session.access_token;
        response = await postSessionStart(endpoint, canal, accessToken, fetchFn);
      }
    }
    return response;
  } catch (err: unknown) {
    throw normalizeWorkerNetworkError(err);
  }
}

/**
 * Solicita ao Worker RPA (via Tailscale Serve HTTPS) uma sessão interativa
 * autenticada com token efêmero de uso único (TTL 5 min) ou valida rapidamente
 * cookies persistidos no perfil local do canal.
 */
export async function requestDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn: typeof fetch = workerFetch
): Promise<DynamicSessionStartResult> {
  const safeBaseUrl = validateHttpsWorkerUrl(workerBaseUrl);
  const endpoint = `${safeBaseUrl}/sessions/start`;
  const response = await callWorkerEndpointWithAuthRetry(endpoint, canal, fetchFn);

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error ||
        body.message ||
        `Falha ao abrir sessão no publicador (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as {
    status?: string;
    session_url?: string;
    expires_at?: string;
  };
  if (data.status === 'already_authenticated') {
    return { alreadyAuthenticated: true };
  }
  if (!data.session_url || !data.expires_at) {
    throw new Error('Resposta inválida do publicador ao iniciar sessão interativa.');
  }

  validateHttpsWorkerUrl(data.session_url);
  return {
    alreadyAuthenticated: false,
    sessionUrl: data.session_url,
    expiresAt: data.expires_at,
  };
}

/**
 * Cancela a sessão interativa em andamento no Worker RPA para destravar outros canais.
 */
export async function cancelDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn: typeof fetch = workerFetch
): Promise<{ ok: boolean; alreadyAuthenticated?: boolean }> {
  const safeBaseUrl = validateHttpsWorkerUrl(workerBaseUrl);
  const endpoint = `${safeBaseUrl}/sessions/cancel`;
  const response = await callWorkerEndpointWithAuthRetry(endpoint, canal, fetchFn);

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error || body.message || `Falha ao cancelar sessão (HTTP ${response.status}).`
    );
  }

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    already_authenticated?: boolean;
  };
  return {
    ok: data.ok !== false,
    alreadyAuthenticated: data.already_authenticated,
  };
}
