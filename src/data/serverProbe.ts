import { fetchWorkerHealth } from '@/data/rpaWorkerClient';
import type { ServerProfile } from '@/domain/serverProfile';
import { createDefensiveFetch } from '@/lib/defensiveFetch';
import type { TesteConexaoResult } from '@/lib/supabase';

export interface ServerProbeReport {
  ok: boolean;
  backend: TesteConexaoResult;
  /** `null` quando o perfil não declara `workerUrl`. */
  worker: TesteConexaoResult | null;
}

const probeFetch = createDefensiveFetch(globalThis.fetch, {
  apiTimeoutMs: 6_000,
  uploadTimeoutMs: 6_000,
});

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Erro desconhecido.';
}

/** Valida URL + chave pública do backend sem tocar no cliente Supabase ativo (GoTrue `/auth/v1/health`). */
export async function probeBackend(
  profile: Pick<ServerProfile, 'supabaseUrl' | 'supabaseAnonKey'>,
  fetchFn: typeof fetch = probeFetch
): Promise<TesteConexaoResult> {
  const started = Date.now();
  try {
    const response = await fetchFn(`${profile.supabaseUrl}/auth/v1/health`, {
      method: 'GET',
      headers: { apikey: profile.supabaseAnonKey },
    });
    const latencyMs = Date.now() - started;
    if (response.ok) {
      return { success: true, status: response.status, latencyMs, message: 'Backend Supabase respondeu e aceitou a chave pública.' };
    }
    const message =
      response.status === 401 || response.status === 403
        ? 'O backend recusou a chave pública. Confira a anon/publishable key.'
        : `O backend respondeu HTTP ${response.status}.`;
    return { success: false, status: response.status, latencyMs, message };
  } catch (err: unknown) {
    return { success: false, latencyMs: Date.now() - started, message: `Backend inacessível: ${errorMessage(err)}` };
  }
}

export async function probeWorker(
  workerUrl: string,
  fetchFn?: typeof fetch
): Promise<TesteConexaoResult> {
  const started = Date.now();
  try {
    const health = await fetchWorkerHealth({ workerBaseUrl: workerUrl, fetchFn });
    const latencyMs = Date.now() - started;
    return health.ok
      ? { success: true, status: health.status, latencyMs, message: 'Publicador (worker) online.' }
      : { success: false, status: health.status, latencyMs, message: `O worker respondeu HTTP ${health.status}.` };
  } catch (err: unknown) {
    return { success: false, latencyMs: Date.now() - started, message: errorMessage(err) };
  }
}

/** Probe completo antes de salvar: backend (obrigatório) + worker (se informado). */
export async function probeServerProfile(
  profile: ServerProfile,
  fetchFn?: typeof fetch
): Promise<ServerProbeReport> {
  const [backend, worker] = await Promise.all([
    probeBackend(profile, fetchFn),
    profile.workerUrl ? probeWorker(profile.workerUrl, fetchFn) : Promise.resolve(null),
  ]);
  return { ok: backend.success && (worker?.success ?? true), backend, worker };
}
