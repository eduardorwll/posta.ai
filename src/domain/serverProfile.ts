export type ServerMode = 'supabase_cloud' | 'supabase_local';

export interface ServerProfile {
  mode: ServerMode;
  supabaseUrl: string;
  supabaseAnonKey: string;
  workerUrl: string | null;
}

export type ServerProfileErrorCode =
  | 'invalid_uri'
  | 'unsupported_version'
  | 'invalid_mode'
  | 'invalid_url'
  | 'insecure_cloud_url'
  | 'insecure_local_url'
  | 'invalid_key'
  | 'service_role_key';

export type ServerProfileResult =
  | { ok: true; profile: ServerProfile }
  | { ok: false; code: ServerProfileErrorCode };

const PAIR_PREFIX = 'postaaiapp://pair';

function isIPv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

export function isPrivateRfc1918Host(host: string): boolean {
  const p = isIPv4(host);
  if (!p) return false;
  const [a, b] = p as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function decodeBase64Url(input: string): string | null {
  try {
    const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return atob(padded);
  } catch {
    return null;
  }
}

function parseUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.hostname ? url : null;
  } catch {
    return null;
  }
}

function normalizeUrl(url: URL): string {
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/** Valida a chave anônima/publicável; rejeita `service_role` e chaves secretas. */
export function validateSupabaseKey(key: string): ServerProfileErrorCode | null {
  const k = key.trim();
  if (!k) return 'invalid_key';
  if (k.startsWith('sb_secret_')) return 'service_role_key';
  if (k.startsWith('sb_publishable_')) return null;
  const parts = k.split('.');
  if (parts.length !== 3) return 'invalid_key';
  const payload = decodeBase64Url(parts[1] ?? '');
  if (payload === null) return 'invalid_key';
  try {
    const claims: unknown = JSON.parse(payload);
    if (typeof claims !== 'object' || claims === null) return 'invalid_key';
    if ((claims as { role?: unknown }).role === 'service_role') return 'service_role_key';
    return null;
  } catch {
    return 'invalid_key';
  }
}

function validateBackendUrl(mode: ServerMode, raw: string): { url: string } | { code: ServerProfileErrorCode } {
  const url = parseUrl(raw);
  if (!url) return { code: 'invalid_url' };
  if (mode === 'supabase_cloud') {
    return url.protocol === 'https:' ? { url: normalizeUrl(url) } : { code: 'insecure_cloud_url' };
  }
  if (url.protocol === 'https:' || (url.protocol === 'http:' && isPrivateRfc1918Host(url.hostname))) {
    return { url: normalizeUrl(url) };
  }
  return { code: 'insecure_local_url' };
}

function validateWorkerUrl(raw: string): { url: string } | { code: ServerProfileErrorCode } {
  const url = parseUrl(raw);
  if (!url) return { code: 'invalid_url' };
  if (url.protocol === 'https:' || (url.protocol === 'http:' && isPrivateRfc1918Host(url.hostname))) {
    return { url: normalizeUrl(url) };
  }
  return { code: 'insecure_local_url' };
}

/** Valida campos (usado pelo parser QR e pelo formulário manual). */
export function validateServerProfile(input: {
  mode: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  workerUrl?: string | null;
}): ServerProfileResult {
  if (input.mode !== 'supabase_cloud' && input.mode !== 'supabase_local') {
    return { ok: false, code: 'invalid_mode' };
  }
  const backend = validateBackendUrl(input.mode, input.supabaseUrl);
  if ('code' in backend) return { ok: false, code: backend.code };
  const keyError = validateSupabaseKey(input.supabaseAnonKey);
  if (keyError) return { ok: false, code: keyError };
  let workerUrl: string | null = null;
  if (input.workerUrl && input.workerUrl.trim()) {
    const worker = validateWorkerUrl(input.workerUrl);
    if ('code' in worker) return { ok: false, code: worker.code };
    workerUrl = worker.url;
  }
  return {
    ok: true,
    profile: {
      mode: input.mode,
      supabaseUrl: backend.url,
      supabaseAnonKey: input.supabaseAnonKey.trim(),
      workerUrl,
    },
  };
}

/** Parser de `postaaiapp://pair?v=1&m=&b=&k=&w=`. */
export function parsePairingUri(uri: string): ServerProfileResult {
  const trimmed = uri.trim();
  if (!trimmed.startsWith(`${PAIR_PREFIX}?`)) return { ok: false, code: 'invalid_uri' };
  const params = new URLSearchParams(trimmed.slice(PAIR_PREFIX.length + 1));
  if (params.get('v') !== '1') return { ok: false, code: 'unsupported_version' };
  const b = params.get('b');
  const k = params.get('k');
  const m = params.get('m');
  if (!b || !k || !m) return { ok: false, code: 'invalid_uri' };
  const supabaseUrl = decodeBase64Url(b);
  if (supabaseUrl === null) return { ok: false, code: 'invalid_url' };
  const w = params.get('w');
  let workerUrl: string | null = null;
  if (w) {
    workerUrl = decodeBase64Url(w);
    if (workerUrl === null) return { ok: false, code: 'invalid_url' };
  }
  return validateServerProfile({ mode: m, supabaseUrl, supabaseAnonKey: k, workerUrl });
}
