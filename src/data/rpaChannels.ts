import {
  cancelWorkerChannelSession,
  requestWorkerChannelSession,
  type DynamicSessionStartResult,
  type WorkerAuthProvider,
} from '@/data/rpaWorkerClient';
import {
  createDefaultChannelSessions,
  type CanalSessaoInfo,
  type CanalVenda,
  type StatusSessaoCanal,
} from '@/domain/rpaChannels';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export type { DynamicSessionStartResult };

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

const WORKER_STALE_MS = 3 * 60 * 1000;

const supabaseWorkerAuth: WorkerAuthProvider = {
  async getAccessToken() {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      throw new Error('Autentique-se novamente antes de conectar um canal de venda.');
    }
    return session.access_token;
  },
  async refreshAccessToken() {
    const refreshed = await supabase.auth.refreshSession();
    return refreshed.data.session?.access_token ?? null;
  },
};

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

export async function requestDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn?: typeof fetch
): Promise<DynamicSessionStartResult> {
  return requestWorkerChannelSession({
    canal,
    workerBaseUrl,
    auth: supabaseWorkerAuth,
    fetchFn,
  });
}

export async function cancelDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn?: typeof fetch
): Promise<{ ok: boolean; alreadyAuthenticated?: boolean }> {
  return cancelWorkerChannelSession({
    canal,
    workerBaseUrl,
    auth: supabaseWorkerAuth,
    fetchFn,
  });
}
