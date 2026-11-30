import {
  createDefaultChannelSessions,
  getChannelStatusBadge,
  RPA_CHANNELS,
  validateHttpsWorkerUrl,
  type CanalMetadata,
  type CanalSessaoInfo,
  type CanalVenda,
  type ChannelBadgeTone,
  type StatusSessaoCanal,
} from '@/domain/rpaChannels';
import { createDefensiveFetch } from '@/lib/defensiveFetch';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export {
  createDefaultChannelSessions,
  getChannelStatusBadge,
  RPA_CHANNELS,
  validateHttpsWorkerUrl,
  type CanalMetadata,
  type CanalSessaoInfo,
  type CanalVenda,
  type ChannelBadgeTone,
  type StatusSessaoCanal,
};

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

/**
 * Solicita ao Worker RPA (via Tailscale Serve HTTPS) uma sessão interativa
 * autenticada com token efêmero de uso único (TTL 5 min) para conectar/renovar o canal.
 */
export async function requestDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn: typeof fetch = workerFetch
): Promise<{ sessionUrl: string; expiresAt: string }> {
  const safeBaseUrl = validateHttpsWorkerUrl(workerBaseUrl);

  const {
    data: { session },
  } = await supabase.auth.getSession();

  let accessToken = session?.access_token;
  if (!accessToken) {
    throw new Error('Autentique-se novamente antes de conectar um canal de venda.');
  }

  const endpoint = `${safeBaseUrl}/sessions/start`;
  let response = await postSessionStart(endpoint, canal, accessToken, fetchFn);

  // Se o token JWT expirou recentemente, tenta 1 refresh silencioso antes de falhar
  if (response.status === 401) {
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.data.session?.access_token) {
      accessToken = refreshed.data.session.access_token;
      response = await postSessionStart(endpoint, canal, accessToken, fetchFn);
    }
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error ||
        body.message ||
        `Falha ao abrir sessão no publicador (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as { session_url?: string; expires_at?: string };
  if (!data.session_url || !data.expires_at) {
    throw new Error('Resposta inválida do publicador ao iniciar sessão interativa.');
  }

  validateHttpsWorkerUrl(data.session_url);
  return { sessionUrl: data.session_url, expiresAt: data.expires_at };
}
