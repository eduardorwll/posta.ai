import type { IncomingMessage } from 'node:http';
import QRCode from 'qrcode';

export type ServerMode = 'supabase_cloud' | 'supabase_local';

export interface PairingInput {
  mode: ServerMode;
  supabaseUrl: string;
  supabaseAnonKey: string;
  workerUrl: string;
}

export type PairingUriResult =
  | { ok: true; uri: string }
  | { ok: false; reason: 'missing_key' | 'service_role_key' | 'invalid_key' | 'invalid_url' };

const PAIR_PREFIX = 'postaaiapp://pair';
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip'] as const;

function toBase64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/** Espelha `validateSupabaseKey` do app: só chaves anônimas/publicáveis entram no QR. */
export function classifySupabaseKey(
  key: string
): 'ok' | 'missing_key' | 'service_role_key' | 'invalid_key' {
  const k = key.trim();
  if (!k) return 'missing_key';
  if (k.startsWith('sb_secret_')) return 'service_role_key';
  if (k.startsWith('sb_publishable_')) return 'ok';
  const parts = k.split('.');
  if (parts.length !== 3) return 'invalid_key';
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8'));
    if (typeof claims !== 'object' || claims === null) return 'invalid_key';
    return (claims as { role?: unknown }).role === 'service_role' ? 'service_role_key' : 'ok';
  } catch {
    return 'invalid_key';
  }
}

function isHttpUrl(raw: string): boolean {
  try {
    const { protocol } = new URL(raw);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Monta `postaaiapp://pair?v=1&m=&b=&k=&w=` (contrato de `src/domain/serverProfile.ts`). */
export function buildPairingUri(input: PairingInput): PairingUriResult {
  const keyState = classifySupabaseKey(input.supabaseAnonKey);
  if (keyState !== 'ok') return { ok: false, reason: keyState };
  if (!isHttpUrl(input.supabaseUrl)) return { ok: false, reason: 'invalid_url' };

  const params = [
    'v=1',
    `m=${input.mode}`,
    `b=${toBase64Url(input.supabaseUrl.trim())}`,
    `k=${encodeURIComponent(input.supabaseAnonKey.trim())}`,
  ];
  if (input.workerUrl.trim() && isHttpUrl(input.workerUrl)) {
    params.push(`w=${toBase64Url(input.workerUrl.trim())}`);
  }
  return { ok: true, uri: `${PAIR_PREFIX}?${params.join('&')}` };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAsciiQr(uri: string): Promise<string> {
  return QRCode.toString(uri, { type: 'terminal', small: true });
}

export async function renderPairHtml(uri: string | null, summary: PairingSummary): Promise<string> {
  const qrSvg = uri ? await QRCode.toString(uri, { type: 'svg', margin: 2, width: 280 }) : '';
  const body = uri
    ? `<div class="qr" role="img" aria-label="QR Code de pareamento">${qrSvg}</div>
<p>Abra o posta.ai no celular e escaneie.</p>`
    : '<p>QR omitido: defina <code>SUPABASE_ANON_KEY</code> (chave anônima/publicável) no .env do worker.</p>';
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Parear posta.ai</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:2rem auto;padding:0 1rem;color:#1f2a1f}
.qr{background:#fff;display:inline-block;padding:8px;border-radius:12px}dl{font-size:.9rem}dt{font-weight:600}dd{margin:0 0 .5rem;word-break:break-all}</style>
</head><body>
<h1>Parear posta.ai</h1>
${body}
<dl>
<dt>Modo</dt><dd>${escapeHtml(summary.mode)}</dd>
<dt>Backend</dt><dd>${escapeHtml(summary.supabaseUrl)}</dd>
<dt>Worker</dt><dd>${escapeHtml(summary.workerUrl || '—')}</dd>
</dl>
</body></html>`;
}

export interface PairingSummary {
  mode: ServerMode;
  supabaseUrl: string;
  workerUrl: string;
}

/** Texto do boot: resumo manual (sem chave) + QR ASCII quando disponível. */
export async function renderStartupBanner(
  uri: string | null,
  summary: PairingSummary
): Promise<string> {
  const lines = [
    '[rpa-worker] Pareamento do app',
    `  Modo:    ${summary.mode}`,
    `  Backend: ${summary.supabaseUrl}`,
    `  Worker:  ${summary.workerUrl || '(não definido; use WORKER_PUBLIC_URL ou TAILSCALE_SERVE_URL)'}`,
  ];
  if (!uri) {
    lines.push('  QR omitido: defina SUPABASE_ANON_KEY (chave anônima, nunca service_role) no .env do worker.');
    return lines.join('\n');
  }
  lines.push('  Chave anônima: informe manualmente a partir do painel Supabase, ou escaneie o QR abaixo.');
  lines.push(await renderAsciiQr(uri));
  lines.push('  Também em http://127.0.0.1:<WORKER_PORT>/pair (somente na máquina do worker).');
  return lines.join('\n');
}

/** Loopback estrito: socket local, Host local e nenhum cabeçalho de proxy. */
function normalizeRemoteAddress(raw: string): string {
  return raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
}

function isDockerBridgeOrPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isAllowedPairRemoteAddress(raw: string): boolean {
  if (LOOPBACK_ADDRESSES.has(raw)) return true;
  return isDockerBridgeOrPrivateIpv4(normalizeRemoteAddress(raw));
}

/** Permite `/pair` em loopback direto ou via NAT da bridge Docker, bloqueando proxies/Tailscale. */
export function isLoopbackDirectRequest(req: IncomingMessage): boolean {
  if (!isAllowedPairRemoteAddress(req.socket.remoteAddress ?? '')) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
  return LOOPBACK_HOSTS.has(host);
}
