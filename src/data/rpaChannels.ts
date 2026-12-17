import {
  fetchWorkerSessionsStatus,
  importWorkerChannelCookies,
  verifyWorkerChannelSession,
  type CookieImportOutcome,
  type WorkerAuthProvider,
  type WorkerVerifyResponse,
} from '@/data/rpaWorkerClient';
import {
  reconcilePersistedChannelStatus,
  type ChannelWorkerSummary,
} from '@/domain/channelSessionMachine';
import {
  createDefaultChannelSessions,
  type CanalSessaoInfo,
  type CanalVenda,
  type SimpleCookie,
} from '@/domain/rpaChannels';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { useServerProfileStore } from '@/store/useServerProfileStore';

export type { CookieImportOutcome, WorkerVerifyResponse };

export interface ChannelsOverview {
  sessions: Record<CanalVenda, CanalSessaoInfo>;
  worker: ChannelWorkerSummary;
  diagnosticError: string | null;
}

const WORKER_STALE_MS = 3 * 60 * 1000;

const trustedWorkerUrl = () => useServerProfileStore.getState().profile?.workerUrl ?? null;

const supabaseWorkerAuth: WorkerAuthProvider = {
  async getAccessToken() {
    const {
      data: { session },
    } = await getSupabaseClient().auth.getSession();

    if (!session?.access_token) {
      throw new Error('Autentique-se novamente antes de conectar um canal de venda.');
    }
    return session.access_token;
  },
  async refreshAccessToken() {
    const refreshed = await getSupabaseClient().auth.refreshSession();
    return refreshed.data.session?.access_token ?? null;
  },
};

export async function fetchChannelsAndWorkerStatus(signal?: AbortSignal): Promise<ChannelsOverview> {
  const sessions = createDefaultChannelSessions();

  if (!isSupabaseConfigured()) {
    return {
      sessions,
      worker: { online: false },
      diagnosticError: 'Supabase não configurado neste dispositivo.',
    };
  }

  try {
    const [sessRes, hbRes] = await Promise.all([
      getSupabaseClient().from('canal_sessoes').select('canal, status, ultima_validacao_at, ultimo_erro'),
      getSupabaseClient()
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
        if (canal in sessions) {
          const ultimaValidacao =
            typeof row.ultima_validacao_at === 'string' ? row.ultima_validacao_at : null;
          sessions[canal] = {
            canal,
            status: reconcilePersistedChannelStatus(row.status, ultimaValidacao),
            ultima_validacao_at: ultimaValidacao,
            ultimo_erro: typeof row.ultimo_erro === 'string' ? row.ultimo_erro : null,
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

    const tailscaleUrl = latestWorker?.tailscale_url ?? useServerProfileStore.getState().profile?.workerUrl ?? null;

    let browserPhase: string | undefined;
    let activeCanal: CanalVenda | null | undefined;

    // Consulta passiva opcional ao worker (timeout curto 4s) para conferir perfis locais sem travar UI
    if (isOnline && tailscaleUrl) {
      try {
        const workerStatus = await fetchWorkerSessionsStatus({
          workerBaseUrl: tailscaleUrl,
          trustedWorkerUrl: trustedWorkerUrl(),
          auth: supabaseWorkerAuth,
          signal,
        });
        browserPhase = workerStatus.browser_phase;
        activeCanal = workerStatus.active_canal;

        for (const canal of Object.keys(sessions) as CanalVenda[]) {
          const remote = workerStatus.channels?.[canal];
          if (remote) {
            const ultimaValidacao = remote.ultima_validacao_at ?? sessions[canal].ultima_validacao_at;
            sessions[canal] = {
              canal,
              status: reconcilePersistedChannelStatus(remote.status, ultimaValidacao),
              ultima_validacao_at: ultimaValidacao,
              ultimo_erro: remote.ultimo_erro ?? sessions[canal].ultimo_erro,
              has_local_profile: remote.has_local_profile,
            };
          }
        }
      } catch {
        // Degradação silenciosa quando Tailscale estiver desligado no celular: mantém dados do Supabase
      }
    }

    return {
      sessions,
      worker: {
        online: isOnline,
        hostname: latestWorker?.hostname,
        tailscaleUrl,
        lastSeenAt: latestWorker?.last_seen_at,
        activeChannels: rawActive,
        browserPhase,
        activeCanal,
      },
      diagnosticError: errors.length > 0 ? errors.join(' | ') : null,
    };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : 'Não foi possível consultar o status dos canais.';
    return {
      sessions,
      worker: { online: false },
      diagnosticError: msg,
    };
  }
}

export async function importDynamicChannelCookies(
  canal: CanalVenda,
  cookies: readonly SimpleCookie[],
  workerBaseUrl: string,
  fetchFn?: typeof fetch,
  signal?: AbortSignal
): Promise<CookieImportOutcome> {
  return importWorkerChannelCookies({
    canal,
    cookies,
    workerBaseUrl,
    trustedWorkerUrl: trustedWorkerUrl(),
    auth: supabaseWorkerAuth,
    fetchFn,
    signal,
  });
}

export async function verifyDynamicChannelSession(
  canal: CanalVenda,
  workerBaseUrl: string,
  fetchFn?: typeof fetch,
  signal?: AbortSignal
): Promise<WorkerVerifyResponse> {
  return verifyWorkerChannelSession({
    canal,
    workerBaseUrl,
    trustedWorkerUrl: trustedWorkerUrl(),
    auth: supabaseWorkerAuth,
    fetchFn,
    signal,
  });
}
