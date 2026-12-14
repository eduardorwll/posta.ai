import { validateHttpsWorkerUrl, type CanalVenda } from '@/domain/rpaChannels';
import { createDefensiveFetch } from '@/lib/defensiveFetch';

export type DynamicSessionStartResult =
  | { alreadyAuthenticated: true }
  | { alreadyAuthenticated: false; sessionUrl: string; expiresAt: string };

export interface WorkerAuthProvider {
  getAccessToken(): Promise<string>;
  refreshAccessToken(): Promise<string | null>;
}

const defaultWorkerFetch = createDefensiveFetch(globalThis.fetch, {
  apiTimeoutMs: 35_000,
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

async function postChannelAction(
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

async function callWorkerEndpointWithAuthRetry(
  endpoint: string,
  canal: CanalVenda,
  auth: WorkerAuthProvider,
  fetchFn: typeof fetch
): Promise<Response> {
  let accessToken = await auth.getAccessToken();

  try {
    let response = await postChannelAction(endpoint, canal, accessToken, fetchFn);
    if (response.status === 401) {
      const refreshed = await auth.refreshAccessToken();
      if (refreshed) {
        accessToken = refreshed;
        response = await postChannelAction(endpoint, canal, accessToken, fetchFn);
      }
    }
    return response;
  } catch (err: unknown) {
    throw normalizeWorkerNetworkError(err);
  }
}

export async function requestWorkerChannelSession(params: {
  canal: CanalVenda;
  workerBaseUrl: string;
  auth: WorkerAuthProvider;
  fetchFn?: typeof fetch;
}): Promise<DynamicSessionStartResult> {
  const safeBaseUrl = validateHttpsWorkerUrl(params.workerBaseUrl);
  const endpoint = `${safeBaseUrl}/sessions/start`;
  const response = await callWorkerEndpointWithAuthRetry(
    endpoint,
    params.canal,
    params.auth,
    params.fetchFn ?? defaultWorkerFetch
  );

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error ||
        body.message ||
        `Falha ao abrir sessão no publicador (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as {
    status?: string;
    session_url?: string;
    expires_at?: string;
  };
  if (data.status === 'already_authenticated') {
    return { alreadyAuthenticated: true };
  }
  if (!data.session_url || !data.expires_at) {
    throw new Error('Resposta inválida do publicador ao iniciar sessão interativa.');
  }

  validateHttpsWorkerUrl(data.session_url);
  return {
    alreadyAuthenticated: false,
    sessionUrl: data.session_url,
    expiresAt: data.expires_at,
  };
}

export async function cancelWorkerChannelSession(params: {
  canal: CanalVenda;
  workerBaseUrl: string;
  auth: WorkerAuthProvider;
  fetchFn?: typeof fetch;
}): Promise<{ ok: boolean; alreadyAuthenticated?: boolean }> {
  const safeBaseUrl = validateHttpsWorkerUrl(params.workerBaseUrl);
  const endpoint = `${safeBaseUrl}/sessions/cancel`;
  const response = await callWorkerEndpointWithAuthRetry(
    endpoint,
    params.canal,
    params.auth,
    params.fetchFn ?? defaultWorkerFetch
  );

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(
      body.error || body.message || `Falha ao cancelar sessão (HTTP ${response.status}).`
    );
  }

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    already_authenticated?: boolean;
  };
  return {
    ok: data.ok !== false,
    alreadyAuthenticated: data.already_authenticated,
  };
}
