import type { IncomingMessage } from 'node:http';
import { hostname } from 'node:os';
import { createClient } from '@supabase/supabase-js';

import { loadWorkerConfig, type WorkerConfig } from './config.ts';
import { createWorkerServer } from './httpServer.ts';
import {
  InteractiveBrowserManager,
  type BrowserSessionPersistence,
} from './interactiveBrowserManager.ts';
import { EphemeralSessionStore, type SupportedRpaChannel } from './sessionTokens.ts';

const SUPABASE_TIMEOUT_MS = 15_000;

let config: WorkerConfig;
try {
  config = loadWorkerConfig(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const sessionStore = new EphemeralSessionStore();

const supabaseAdmin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  global: {
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      }),
  },
});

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
      console.warn('[rpa-worker] Exceção ao atualizar canal_sessoes:', err);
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
      console.warn('[rpa-worker] Exceção ao reenfileirar jobs reauth:', err);
    }
  },
};

const browserManager = new InteractiveBrowserManager({
  profilesDir: config.profilesDir,
  sessionStore,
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

async function publishHeartbeat(): Promise<void> {
  if (heartbeatInFlight || browserManager.isShuttingDown()) return;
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
    console.warn('[rpa-worker] Exceção ao publicar heartbeat:', err);
  } finally {
    heartbeatInFlight = false;
  }
}

async function pollPublicationQueue(): Promise<void> {
  if (
    !config.enableJobPolling ||
    pollInFlight ||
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
    console.warn('[rpa-worker] Exceção no polling da fila:', err);
  } finally {
    pollInFlight = false;
  }
}

const server = createWorkerServer({
  config,
  sessionStore,
  browserManager,
  authenticateBearer,
});

const heartbeatTimer = setInterval(() => {
  void publishHeartbeat();
}, 60_000);

const pollTimer = setInterval(() => {
  void pollPublicationQueue();
}, 15_000);

async function shutdown(signal: string): Promise<void> {
  if (browserManager.isShuttingDown()) return;
  console.log(`[rpa-worker] Recebido ${signal}. Encerrando sessões com segurança...`);
  clearInterval(heartbeatTimer);
  clearInterval(pollTimer);
  await browserManager.shutdown();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

server.listen(config.workerPort, '0.0.0.0', () => {
  console.log(
    `[rpa-worker] Escutando em 0.0.0.0:${config.workerPort} (worker_id=${config.workerId}, canais=${config.activeChannels.join(',')}, polling=${config.enableJobPolling})`
  );
  void publishHeartbeat();
});
