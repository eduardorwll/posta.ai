import type { IncomingMessage } from 'node:http';
import { hostname } from 'node:os';
import { createClient } from '@supabase/supabase-js';

import type { SupportedRpaChannel } from './channelDetectors.ts';
import { isPlaceholderOwnerUserId, loadWorkerConfig, type WorkerConfig } from './config.ts';
import { createWorkerServer } from './httpServer.ts';
import { buildPairingUri, renderStartupBanner, type PairingSummary } from './pairingQr.ts';
import {
  InteractiveBrowserManager,
  sanitizeErrorForLog,
  type BrowserSessionPersistence,
  type DurableChannelStatus,
  type PersistedChannelStatusInfo,
} from './interactiveBrowserManager.ts';

const SUPABASE_TIMEOUT_MS = 15_000;
const SHUTDOWN_WAIT_MS = 10_000;

let config: WorkerConfig;
try {
  config = loadWorkerConfig(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const supabaseAdmin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  global: {
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      }),
  },
});

function toDurableStatus(rawStatus: unknown, ultimaValidacaoAt: string | null): DurableChannelStatus {
  if (rawStatus === 'conectado') return 'conectado';
  if (rawStatus === 'expirado') return 'expirado';
  if (rawStatus === 'aguardando_login') {
    return ultimaValidacaoAt ? 'expirado' : 'desconectado';
  }
  return 'desconectado';
}

function emptyPersistedSessions(): Record<SupportedRpaChannel, PersistedChannelStatusInfo> {
  return {
    enjoei: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
    facebook_marketplace: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
    olx: { status: 'desconectado', ultima_validacao_at: null, ultimo_erro: null },
  };
}

const persistence: BrowserSessionPersistence = {
  async upsertSessionStatus({ userId, canal, status, ultimaValidacaoAt, ultimoErro }) {
    try {
      const payload: Record<string, unknown> = {
        user_id: userId,
        canal,
        status,
        ultimo_erro: ultimoErro,
      };
      if (ultimaValidacaoAt) {
        payload.ultima_validacao_at = ultimaValidacaoAt;
      }
      const { error } = await supabaseAdmin
        .from('canal_sessoes')
        .upsert(payload, { onConflict: 'user_id,canal' });
      if (error) {
        console.warn('[rpa-worker] Falha ao atualizar canal_sessoes:', error.message);
      }
    } catch (err) {
      console.warn(`[rpa-worker] Exceção ao atualizar canal_sessoes: ${sanitizeErrorForLog(err)}`);
    }
  },
  async requeueReauthJobs(userId, canal) {
    try {
      const { error } = await supabaseAdmin
        .from('publicacao_jobs')
        .update({ status: 'queued' })
        .eq('user_id', userId)
        .eq('canal', canal)
        .eq('status', 'aguardando_reauth');
      if (error) {
        console.warn('[rpa-worker] Falha ao reenfileirar jobs reauth:', error.message);
      }
    } catch (err) {
      console.warn(`[rpa-worker] Exceção ao reenfileirar jobs reauth: ${sanitizeErrorForLog(err)}`);
    }
  },
  async reconcileStaleSessions(userId) {
    try {
      const { data, error } = await supabaseAdmin
        .from('canal_sessoes')
        .select('canal, status, ultima_validacao_at')
        .eq('user_id', userId)
        .eq('status', 'aguardando_login');

      if (error || !Array.isArray(data) || data.length === 0) {
        return 0;
      }

      let reconciled = 0;
      for (const row of data) {
        const canal = row.canal as SupportedRpaChannel;
        const ultimaValidacao =
          typeof row.ultima_validacao_at === 'string' ? row.ultima_validacao_at : null;
        const targetStatus: DurableChannelStatus = ultimaValidacao ? 'expirado' : 'desconectado';
        const { error: updateErr } = await supabaseAdmin
          .from('canal_sessoes')
          .update({ status: targetStatus, ultimo_erro: null })
          .eq('user_id', userId)
          .eq('canal', canal)
          .eq('status', 'aguardando_login');
        if (!updateErr) {
          reconciled += 1;
        }
      }
      return reconciled;
    } catch (err) {
      console.warn(`[rpa-worker] Exceção ao reconciliar sessões órfãs: ${sanitizeErrorForLog(err)}`);
      return 0;
    }
  },
  async listPersistedSessions(userId) {
    const out = emptyPersistedSessions();
    try {
      const { data, error } = await supabaseAdmin
        .from('canal_sessoes')
        .select('canal, status, ultima_validacao_at, ultimo_erro')
        .eq('user_id', userId);

      if (error || !Array.isArray(data)) {
        return out;
      }

      for (const row of data) {
        const canal = row.canal as SupportedRpaChannel;
        if (canal in out) {
          const ultimaValidacao =
            typeof row.ultima_validacao_at === 'string' ? row.ultima_validacao_at : null;
          out[canal] = {
            status: toDurableStatus(row.status, ultimaValidacao),
            ultima_validacao_at: ultimaValidacao,
            ultimo_erro: typeof row.ultimo_erro === 'string' ? row.ultimo_erro : null,
          };
        }
      }
    } catch (err) {
      console.warn(`[rpa-worker] Exceção ao listar canal_sessoes: ${sanitizeErrorForLog(err)}`);
    }
    return out;
  },
};

const browserManager = new InteractiveBrowserManager({
  profilesDir: config.profilesDir,
  persistence,
});

async function authenticateBearer(req: IncomingMessage): Promise<{ userId: string } | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id };
}

let heartbeatInFlight = false;
let pollInFlight = false;
let ownerResolveInFlight = false;
let pendingOwnerTimer: ReturnType<typeof setInterval> | null = null;

function stopPendingOwnerTimer(): void {
  if (pendingOwnerTimer) {
    clearInterval(pendingOwnerTimer);
    pendingOwnerTimer = null;
  }
}

async function resolvePendingOwnerIfNeeded(): Promise<boolean> {
  if (!isPlaceholderOwnerUserId(config.ownerUserId)) {
    stopPendingOwnerTimer();
    return true;
  }
  if (ownerResolveInFlight || browserManager.isShuttingDown()) return false;
  ownerResolveInFlight = true;
  try {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) {
      console.warn('[rpa-worker] Aguardando criação de conta (falha ao listar usuários):', error.message);
      return false;
    }
    const firstUser = data?.users?.[0];
    if (!firstUser?.id) return false;
    config.ownerUserId = firstUser.id;
    stopPendingOwnerTimer();
    console.log(`[rpa-worker] Dono detectado automaticamente: ${firstUser.id}`);
    await persistence.reconcileStaleSessions(firstUser.id);
    return true;
  } catch (err) {
    console.warn(`[rpa-worker] Exceção ao detectar dono: ${sanitizeErrorForLog(err)}`);
    return false;
  } finally {
    ownerResolveInFlight = false;
  }
}

async function publishHeartbeat(): Promise<void> {
  if (heartbeatInFlight || browserManager.isShuttingDown()) return;
  if (!(await resolvePendingOwnerIfNeeded())) return;
  heartbeatInFlight = true;
  try {
    const { error } = await supabaseAdmin.from('worker_heartbeat').upsert(
      {
        user_id: config.ownerUserId,
        worker_id: config.workerId,
        hostname: hostname(),
        tailscale_url: config.tailscalePublicUrl || null,
        last_seen_at: new Date().toISOString(),
        active_channels: config.activeChannels,
      },
      { onConflict: 'user_id,worker_id' }
    );
    if (error) {
      console.warn('[rpa-worker] Falha ao atualizar heartbeat:', error.message);
    }
  } catch (err) {
    console.warn(`[rpa-worker] Exceção ao publicar heartbeat: ${sanitizeErrorForLog(err)}`);
  } finally {
    heartbeatInFlight = false;
  }
}

async function pollPublicationQueue(): Promise<void> {
  if (
    !config.enableJobPolling ||
    pollInFlight ||
    isPlaceholderOwnerUserId(config.ownerUserId) ||
    browserManager.isShuttingDown() ||
    browserManager.getState().phase !== 'idle'
  ) {
    return;
  }
  pollInFlight = true;
  try {
    const { data: claimed, error } = await supabaseAdmin.rpc('claim_next_publication_job', {
      p_worker_id: config.workerId,
      p_user_id: config.ownerUserId,
      p_lease_seconds: 300,
      p_allowed_channels: config.activeChannels,
    });

    if (error) {
      console.warn('[rpa-worker] Erro ao consultar fila de publicação:', error.message);
      return;
    }
    if (!Array.isArray(claimed) || claimed.length === 0) {
      return;
    }

    const job = claimed[0] as { id: string; canal: SupportedRpaChannel; produto_id: string };
    console.log(`[rpa-worker] Job reivindicado: ${job.id} (${job.canal} / produto ${job.produto_id})`);
    // Os publicadores Enjoei, Facebook Marketplace e OLX opcional serão acoplados na Task R23.
  } catch (err) {
    console.warn(`[rpa-worker] Exceção no polling da fila: ${sanitizeErrorForLog(err)}`);
  } finally {
    pollInFlight = false;
  }
}

const pairingSummary: PairingSummary = {
  mode: config.serverMode,
  supabaseUrl: config.supabasePublicUrl,
  workerUrl: config.workerPublicUrl,
};
const pairingResult = buildPairingUri({ ...pairingSummary, supabaseAnonKey: config.supabaseAnonKey });
const pairingUri = pairingResult.ok ? pairingResult.uri : null;
if (!pairingResult.ok && pairingResult.reason !== 'missing_key') {
  console.error(
    `[rpa-worker] QR de pareamento omitido: SUPABASE_ANON_KEY inválida (${pairingResult.reason}). Use somente a chave anônima/publicável.`
  );
}

const server = createWorkerServer({
  config,
  browserManager,
  persistence,
  authenticateBearer,
  pairing: { uri: pairingUri, summary: pairingSummary },
  claimPendingOwner: (userId) => {
    stopPendingOwnerTimer();
    console.log(`[rpa-worker] Dono vinculado pela primeira requisição autenticada: ${userId}`);
    void persistence.reconcileStaleSessions(userId).then(
      () => publishHeartbeat(),
      () => publishHeartbeat()
    );
  },
});

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

async function shutdown(signal: string): Promise<void> {
  if (browserManager.isShuttingDown()) return;
  console.log(`[rpa-worker] Recebido ${signal}. Encerrando sessões com segurança...`);
  stopPendingOwnerTimer();
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (pollTimer) clearInterval(pollTimer);

  await Promise.race([
    browserManager.shutdown(),
    new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_WAIT_MS)),
  ]);

  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2_000).unref();
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

async function bootstrap(): Promise<void> {
  if (await resolvePendingOwnerIfNeeded()) {
    const reconciled = await persistence.reconcileStaleSessions(config.ownerUserId);
    if (reconciled > 0) {
      console.log(`[rpa-worker] Reconciliadas ${reconciled} sessão(ões) legada(s) em aguardando_login.`);
    }
  } else {
    console.log('[rpa-worker] Aguardando criação da primeira conta para vincular dono automaticamente...');
    pendingOwnerTimer = setInterval(() => {
      void publishHeartbeat();
    }, 5_000);
  }

  heartbeatTimer = setInterval(() => {
    void publishHeartbeat();
  }, 60_000);

  pollTimer = setInterval(() => {
    void pollPublicationQueue();
  }, 15_000);

  server.listen(config.workerPort, '0.0.0.0', () => {
    console.log(
      `[rpa-worker] Escutando em 0.0.0.0:${config.workerPort} (worker_id=${config.workerId}, canais=${config.activeChannels.join(',')}, polling=${config.enableJobPolling})`
    );
    void publishHeartbeat();
    void renderStartupBanner(pairingUri, pairingSummary).then(
      (banner) => console.log(banner),
      (err: unknown) =>
        console.error(`[rpa-worker] Falha ao renderizar QR de pareamento: ${sanitizeErrorForLog(err)}`)
    );
  });
}

void bootstrap();
