import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

import { EphemeralSessionStore, type SupportedRpaChannel } from './sessionTokens.ts';

const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const OWNER_USER_ID = process.env.POSTA_AI_OWNER_USER_ID ?? '';
const TAILSCALE_PUBLIC_URL = (process.env.TAILSCALE_SERVE_URL ?? '').replace(/\/+$/, '');
const PROFILES_DIR = process.env.PROFILES_DIR ?? '/data/profiles';
const WORKER_PORT = Number(process.env.WORKER_PORT ?? 3333);
const WORKER_ID = process.env.WORKER_ID ?? `worker-${hostname()}`;

const CHANNEL_LOGIN_CONFIG: Record<
  SupportedRpaChannel,
  { loginUrl: string; loggedInUrlPattern: RegExp }
> = {
  enjoei: {
    loginUrl: 'https://www.enjoei.com.br/usuario/identifique-se',
    loggedInUrlPattern: /enjoei\.com\.br\/(usuario|vender|@)/i,
  },
  olx: {
    loginUrl: 'https://conta.olx.com.br/acesso',
    loggedInUrlPattern: /conta\.olx\.com\.br\/(anuncios|perfil|minha-conta)/i,
  },
  facebook_marketplace: {
    loginUrl: 'https://m.facebook.com/login/?next=https%3A%2F%2Fm.facebook.com%2Fmarketplace%2F',
    loggedInUrlPattern: /facebook\.com\/marketplace/i,
  },
};

const sessionStore = new EphemeralSessionStore();

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

async function ensureProfileDir(userId: string, canal: SupportedRpaChannel): Promise<string> {
  const safeUser = userId.replace(/[^a-zA-Z0-9-]/g, '');
  const dir = join(PROFILES_DIR, safeUser, canal);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('[rpa-worker] Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env do worker.');
  process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

async function authenticateBearer(req: IncomingMessage): Promise<{ userId: string } | null> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id };
}

/**
 * Abre o perfil persistente `(userId, canal)` em viewport mobile (`390x844`)
 * no display virtual (Xvfb + noVNC) para o usuário concluir login / 2FA pelo celular.
 * Ao detectar a navegação pós-login, salva o perfil em disco e marca `canal_sessoes = 'conectado'`.
 */
async function launchInteractiveLoginSession(userId: string, canal: SupportedRpaChannel) {
  const { chromium } = await import('patchright');
  const profileDir = await ensureProfileDir(userId, canal);
  const cfg = CHANNEL_LOGIN_CONFIG[canal];

  await supabaseAdmin.from('canal_sessoes').upsert(
    {
      user_id: userId,
      canal,
      status: 'aguardando_login',
      ultimo_erro: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,canal' }
  );

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 390, height: 844 },
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(cfg.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });

  // Observa conclusão do login pelo vendedor (timeout máximo de 5 minutos)
  const timeoutId = setTimeout(() => {
    void context.close().catch(() => {});
  }, 5 * 60 * 1000);

  page.on('framenavigated', async (frame) => {
    if (frame !== page.mainFrame()) return;
    if (cfg.loggedInUrlPattern.test(frame.url())) {
      clearTimeout(timeoutId);
      await supabaseAdmin.from('canal_sessoes').upsert(
        {
          user_id: userId,
          canal,
          status: 'conectado',
          ultima_validacao_at: new Date().toISOString(),
          ultimo_erro: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,canal' }
      );

      // Reativa jobs pausados aguardando re-autenticação neste canal
      await supabaseAdmin
        .from('publicacao_jobs')
        .update({ status: 'queued', updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('canal', canal)
        .eq('status', 'aguardando_reauth');

      setTimeout(() => {
        void context.close().catch(() => {});
      }, 2_000);
    }
  });
}

async function publishHeartbeat() {
  if (!OWNER_USER_ID) return;
  await supabaseAdmin.from('worker_heartbeat').upsert(
    {
      worker_id: WORKER_ID,
      user_id: OWNER_USER_ID,
      hostname: hostname(),
      tailscale_url: TAILSCALE_PUBLIC_URL || null,
      last_seen_at: new Date().toISOString(),
      active_channels: ['enjoei', 'olx', 'facebook_marketplace'],
    },
    { onConflict: 'worker_id' }
  );
}

async function pollPublicationQueue() {
  if (!OWNER_USER_ID) return;
  const { data: claimed, error } = await supabaseAdmin.rpc('claim_next_publication_job', {
    p_worker_id: WORKER_ID,
    p_user_id: OWNER_USER_ID,
    p_lease_seconds: 300,
  });

  if (error || !Array.isArray(claimed) || claimed.length === 0) {
    return;
  }

  const job = claimed[0] as { id: string; canal: string; produto_id: string };
  console.log(`[rpa-worker] Job reivindicado: ${job.id} (${job.canal} / produto ${job.produto_id})`);
  // Os publicadores específicos por marketplace (R23) serão acoplados aqui.
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        worker_id: WORKER_ID,
        active_tickets: sessionStore.size(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/sessions/start') {
      const auth = await authenticateBearer(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Token Supabase inválido ou ausente.' });
      }

      const body = await readBody(req);
      const canal = String(body.canal ?? '') as SupportedRpaChannel;
      if (!(canal in CHANNEL_LOGIN_CONFIG)) {
        return sendJson(res, 400, { error: 'Canal não suportado para sessão RPA.' });
      }

      const ticket = sessionStore.issue(auth.userId, canal);
      void launchInteractiveLoginSession(auth.userId, canal).catch((err) => {
        console.error('[rpa-worker] Falha ao iniciar navegador interativo:', err);
      });

      const base = TAILSCALE_PUBLIC_URL || `http://127.0.0.1:${WORKER_PORT}`;
      return sendJson(res, 200, {
        session_url: `${base}/vnc/vnc.html?autoconnect=1&resize=scale&ticket=${ticket.token}`,
        expires_at: new Date(ticket.expiresAtMs).toISOString(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/sessions/consume') {
      const body = await readBody(req);
      const result = sessionStore.consume(String(body.ticket ?? ''));
      if (!result.valid) {
        return sendJson(res, 403, { valid: false, reason: result.reason });
      }
      return sendJson(res, 200, {
        valid: true,
        user_id: result.ticket.userId,
        canal: result.ticket.canal,
      });
    }

    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro interno no worker.';
    return sendJson(res, 500, { error: msg });
  }
});

server.listen(WORKER_PORT, '0.0.0.0', () => {
  console.log(`[rpa-worker] Escutando em 0.0.0.0:${WORKER_PORT} (worker_id=${WORKER_ID})`);
  void publishHeartbeat();
  setInterval(() => {
    void publishHeartbeat();
  }, 60_000);
  setInterval(() => {
    void pollPublicationQueue();
  }, 15_000);
});
