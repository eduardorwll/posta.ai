import { hostname } from 'node:os';

import { getEnabledChannels } from './channelDetectors.ts';
import type { SupportedRpaChannel } from './sessionTokens.ts';

export interface WorkerConfig {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  ownerUserId: string;
  tailscalePublicUrl: string;
  profilesDir: string;
  workerPort: number;
  novncPort: number;
  workerId: string;
  enableOlx: boolean;
  enableJobPolling: boolean;
  activeChannels: SupportedRpaChannel[];
}

export function normalizeTailscaleServeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:') return '';
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return '';
    if (!trimmed.includes('://') && !host.endsWith('.ts.net')) return '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function loadWorkerConfig(
  env: Record<string, string | undefined> = process.env
): WorkerConfig {
  const supabaseUrl = (env.SUPABASE_URL ?? '').trim();
  const supabaseServiceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const ownerUserId = (env.POSTA_AI_OWNER_USER_ID ?? '').trim();

  if (!supabaseUrl || !supabaseServiceRoleKey || !ownerUserId) {
    throw new Error(
      '[rpa-worker] Defina SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e POSTA_AI_OWNER_USER_ID no .env do worker.'
    );
  }

  const enableOlx = (env.ENABLE_OLX ?? 'true').toLowerCase() !== 'false';
  const enableJobPolling = (env.ENABLE_JOB_POLLING ?? 'false').toLowerCase() === 'true';

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    ownerUserId,
    tailscalePublicUrl: normalizeTailscaleServeUrl(env.TAILSCALE_SERVE_URL ?? ''),
    profilesDir: env.PROFILES_DIR ?? '/data/profiles',
    workerPort: Number(env.WORKER_PORT ?? 3333),
    novncPort: Number(env.NOVNC_PORT ?? 6080),
    workerId: env.WORKER_ID ?? `worker-${hostname()}`,
    enableOlx,
    enableJobPolling,
    activeChannels: getEnabledChannels(enableOlx),
  };
}
