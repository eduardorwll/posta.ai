import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export type CanalVenda = 'mercado_livre' | 'enjoei' | 'olx' | 'facebook_marketplace';
export type StatusSessaoCanal = 'desconectado' | 'aguardando_login' | 'conectado' | 'expirado';

export interface CanalSessaoInfo {
  canal: CanalVenda;
  status: StatusSessaoCanal;
  ultima_validacao_at: string | null;
  ultimo_erro: string | null;
}

export interface WorkerStatusInfo {
  online: boolean;
  hostname?: string;
  tailscaleUrl?: string | null;
  lastSeenAt?: string;
}

const WORKER_STALE_MS = 3 * 60 * 1000; // 3 minutos sem heartbeat = offline

export async function fetchChannelsAndWorkerStatus(): Promise<{
  sessions: Record<CanalVenda, CanalSessaoInfo>;
  worker: WorkerStatusInfo;
}> {
  const defaultSessions: Record<CanalVenda, CanalSessaoInfo> = {
    mercado_livre: {
      canal: 'mercado_livre',
      status: 'desconectado',
      ultima_validacao_at: null,
      ultimo_erro: null,
    },
    enjoei: {
      canal: 'enjoei',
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
    facebook_marketplace: {
      canal: 'facebook_marketplace',
      status: 'desconectado',
      ultima_validacao_at: null,
      ultimo_erro: null,
    },
  };

  if (!isSupabaseConfigured) {
    return { sessions: defaultSessions, worker: { online: false } };
  }

  try {
    const [sessRes, hbRes] = await Promise.all([
      supabase.from('canal_sessoes').select('canal, status, ultima_validacao_at, ultimo_erro'),
      supabase
        .from('worker_heartbeat')
        .select('hostname, tailscale_url, last_seen_at')
        .order('last_seen_at', { ascending: false })
        .limit(1),
    ]);

    if (!sessRes.error && Array.isArray(sessRes.data)) {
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

    const latestWorker = !hbRes.error && hbRes.data?.[0] ? hbRes.data[0] : null;
    const isOnline = latestWorker?.last_seen_at
      ? Date.now() - new Date(latestWorker.last_seen_at).getTime() <= WORKER_STALE_MS
      : false;

    return {
      sessions: defaultSessions,
      worker: {
        online: isOnline,
        hostname: latestWorker?.hostname,
        tailscaleUrl: latestWorker?.tailscale_url ?? process.env.EXPO_PUBLIC_RPA_WORKER_URL ?? null,
        lastSeenAt: latestWorker?.last_seen_at,
      },
    };
  } catch {
    return { sessions: defaultSessions, worker: { online: false } };
  }
}

/**
 * Solicita ao Worker RPA (via Tailscale Serve HTTPS) uma sessão interativa
 * autenticada com token efêmero de uso único (TTL 5 min) para conectar/renovar o canal.
 */
export async function requestDynamicChannelSession(
  canal: Exclude<CanalVenda, 'mercado_livre'>,
  workerBaseUrl: string
): Promise<{ sessionUrl: string; expiresAt: string }> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new Error('Autentique-se novamente antes de conectar um canal de venda.');
  }

  const endpoint = `${workerBaseUrl.replace(/\/+$/, '')}/sessions/start`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ canal }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Falha ao abrir sessão no worker (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as { session_url: string; expires_at: string };
  return { sessionUrl: data.session_url, expiresAt: data.expires_at };
}
