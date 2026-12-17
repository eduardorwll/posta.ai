export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB por foto
export const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB bruto (~16 MB base64 < 20 MB Gemini)
const IMAGE_FETCH_TIMEOUT_MS = 10_000;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export interface InlineImagePart {
  inlineData: {
    mimeType: string;
    data: string;
  };
}

/**
 * Valida que a URL pertence estritamente ao bucket `produtos/{userId}/` do Supabase (HTTPS; `http:` só com `allowInternalHttp` para Docker local),
 * prevenindo SSRF, traversal (`..`, `%2e`, `\`) e credenciais embutidas.
 */
export function isAllowedProductPhotoUrl(
  rawUrl: string,
  supabaseUrl: string,
  userId: string,
  allowInternalHttp = false
): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || !supabaseUrl.trim() || !userId.trim()) return false;
  if (trimmed.includes('\\') || trimmed.includes('..')) return false;

  const lower = trimmed.toLowerCase();
  if (lower.includes('%2e') || lower.includes('%2f') || lower.includes('%5c')) {
    return false;
  }

  let parsed: URL;
  let base: URL;
  try {
    parsed = new URL(trimmed);
    base = new URL(supabaseUrl.trim());
  } catch {
    return false;
  }

  const protocolAllowed =
    parsed.protocol === 'https:' || (allowInternalHttp && parsed.protocol === 'http:');
  if (!protocolAllowed || parsed.origin !== base.origin) {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }

  const expectedPrefix = `/storage/v1/object/public/produtos/${userId}/`;
  if (!parsed.pathname.startsWith(expectedPrefix)) {
    return false;
  }
  const rest = parsed.pathname.slice(expectedPrefix.length);
  return rest.length > 0 && !rest.startsWith('/');
}

export function normalizeImageMimeType(contentType: string | null): string | null {
  if (!contentType) return null;
  const baseType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_IMAGE_MIME_TYPES.has(baseType)) return null;
  return baseType === 'image/jpg' ? 'image/jpeg' : baseType;
}

/**
 * Lê o corpo em streaming respeitando o limite máximo de bytes antes de alocar em memória.
 */
export async function readBoundedImageBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (!Number.isFinite(parsedLength) || parsedLength <= 0 || parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
  }

  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > 0 && buf.byteLength <= maxBytes ? buf : null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) return null;

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function arrayBufferToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, len)));
  }
  return btoa(binary);
}

function rewriteOrigin(url: string, toBase: string): string {
  const parsed = new URL(url);
  const target = new URL(toBase.trim());
  parsed.protocol = target.protocol;
  parsed.host = target.host;
  return parsed.toString();
}

export async function downloadValidatedProductImages(
  fotos: string[],
  supabaseUrl: string,
  userId: string,
  fetchFn: typeof fetch = fetch,
  allowInternalHttp = false,
  publicStorageUrl = ''
): Promise<InlineImagePart[]> {
  const expectedBase = publicStorageUrl.trim() || supabaseUrl;
  const imageParts: InlineImagePart[] = [];
  let totalRawBytes = 0;

  for (const fotoUrl of fotos) {
    if (!isAllowedProductPhotoUrl(fotoUrl, expectedBase, userId, allowInternalHttp)) {
      console.warn('[enriquecer-produto] URL de foto rejeitada pela allowlist anti-SSRF.');
      continue;
    }

    const remainingTotal = MAX_TOTAL_IMAGE_BYTES - totalRawBytes;
    if (remainingTotal <= 0) break;

    // Split-horizon: URL pública (celular) -> origem interna Docker (evita hairpin NAT).
    const fetchUrl =
      allowInternalHttp && publicStorageUrl.trim()
        ? rewriteOrigin(fotoUrl.trim(), supabaseUrl)
        : fotoUrl;

    try {
      const res = await fetchFn(fetchUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        continue;
      }

      const mimeType = normalizeImageMimeType(res.headers.get('content-type'));
      if (!mimeType) {
        await res.body?.cancel().catch(() => {});
        continue;
      }

      const cap = Math.min(MAX_IMAGE_BYTES, remainingTotal);
      const bytes = await readBoundedImageBytes(res, cap);
      if (!bytes) continue;

      totalRawBytes += bytes.byteLength;
      imageParts.push({
        inlineData: {
          mimeType,
          data: arrayBufferToBase64(bytes),
        },
      });
    } catch (err) {
      console.warn('[enriquecer-produto] Falha ao carregar foto validada:', err);
    }
  }

  return imageParts;
}
