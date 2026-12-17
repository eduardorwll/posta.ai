import {
  validateHttpsWorkerUrl,
  type CanalVenda,
  type DurableChannelStatus,
  type SimpleCookie,
} from '@/domain/rpaChannels';
import { createDefensiveFetch } from '@/lib/defensiveFetch';

export type CookieImportOutcome =
  | { status: 'connected' }
  | { status: 'verification_failed'; error: string };

export interface WorkerChannelStatusSnapshot {
  status: DurableChannelStatus;
  ultima_validacao_at: string | null;
  ultimo_erro: string | null;
  has_local_profile: boolean;
}

export interface WorkerSessionsStatusResponse {
  ok: boolean;
  browser_phase: string;
  active_canal: CanalVenda | null;
  channels: Partial<Record<CanalVenda, WorkerChannelStatusSnapshot>>;
}

export interface WorkerVerifyResponse {
  status: DurableChannelStatus;
  authenticated: boolean;
}

export interface WorkerAuthProvider {
  getAccessToken(): Promise<string>;
  refreshAccessToken(): Promise<string | null>;
}

const statusWorkerFetch = createDefensiveFetch(globalThis.fetch, {
  apiTimeoutMs: 4_000,
  uploadTimeoutMs: 4_000,
});

const mutationWorkerFetch = createDefensiveFetch(globalThis.fetch, {
  apiTimeoutMs: 40_000,
  uploadTimeoutMs: 45_000,
});

export function normalizeWorkerNetworkError(err: unknown): Error {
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

async function callWorkerWithAuthRetry(params: {
  endpoint: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
  auth: WorkerAuthProvider;
  fetchFn: typeof fetch;
  signal?: AbortSignal;
}): Promise<Response> {
  const send = async (token: string) =>
    params.fetchFn(params.endpoint, {
      method: params.method,
      headers: {
        ...(params.body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
      },
      ...(params.body ? { body: JSON.stringify(params.body) } : {}),
      ...(params.signal ? { signal: params.signal } : {}),
    });

  let accessToken = await params.auth.getAccessToken();
  try {
    let response = await send(accessToken);
    if (response.status === 401) {
      const refreshed = await params.auth.refreshAccessToken();
      if (refreshed) {
        accessToken = refreshed;
        response = await send(accessToken);
      }
    }
    return response;
  } catch (err: unknown) {
    throw normalizeWorkerNetworkError(err);
  }
}

export async function fetchWorkerSessionsStatus(params: {
  workerBaseUrl: string;
  auth: WorkerAuthProvider;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<WorkerSessionsStatusResponse> {
  const safeBaseUrl = validateHttpsWorkerUrl(params.workerBaseUrl);
  const response = await callWorkerWithAuthRetry({
    endpoint: `${safeBaseUrl}/sessions/status`,
    method: 'GET',
    auth: params.auth,
    fetchFn: params.fetchFn ?? statusWorkerFetch,
    signal: params.signal,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error || body.message || `Falha ao consultar status do publicador (HTTP ${response.status}).`
    );
  }

  return (await response.json()) as WorkerSessionsStatusResponse;
}

export async function importWorkerChannelCookies(params: {
  canal: CanalVenda;
  cookies: readonly SimpleCookie[];
  workerBaseUrl: string;
  auth: WorkerAuthProvider;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<CookieImportOutcome> {
  const safeBaseUrl = validateHttpsWorkerUrl(params.workerBaseUrl);
  const response = await callWorkerWithAuthRetry({
    endpoint: `${safeBaseUrl}/sessions/import-cookies`,
    method: 'POST',
    body: {
      canal: params.canal,
      cookies: params.cookies,
    },
    auth: params.auth,
    fetchFn: params.fetchFn ?? mutationWorkerFetch,
    signal: params.signal,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error ||
        body.message ||
        `Falha ao importar cookies no publicador (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as { status?: string; error?: string };
  if (data.status === 'connected') {
    return { status: 'connected' };
  }

  return {
    status: 'verification_failed',
    error:
      data.error ||
      'Não foi possível confirmar o login no site pelo computador. Tente entrar novamente.',
  };
}

export async function verifyWorkerChannelSession(params: {
  canal: CanalVenda;
  workerBaseUrl: string;
  auth: WorkerAuthProvider;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<WorkerVerifyResponse> {
  const safeBaseUrl = validateHttpsWorkerUrl(params.workerBaseUrl);
  const response = await callWorkerWithAuthRetry({
    endpoint: `${safeBaseUrl}/sessions/verify`,
    method: 'POST',
    body: { canal: params.canal },
    auth: params.auth,
    fetchFn: params.fetchFn ?? mutationWorkerFetch,
    signal: params.signal,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error || body.message || `Falha ao revalidar canal (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as { status?: DurableChannelStatus; authenticated?: boolean };
  return {
    status: data.status ?? 'expirado',
    authenticated: Boolean(data.authenticated),
  };
}
