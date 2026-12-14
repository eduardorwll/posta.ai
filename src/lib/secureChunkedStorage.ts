export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface SecureChunkedStorageDeps {
  secure: KeyValueStorage;
  legacy?: KeyValueStorage;
  keyPrefix?: string;
  maxChunkBytes?: number;
}

interface ChunkMeta {
  v: 1;
  chunks: number;
}

const DEFAULT_MAX_CHUNK_BYTES = 1800;
const encoder = new TextEncoder();

export function createSsrNoopStorage(): KeyValueStorage {
  return {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  };
}

/**
 * Normaliza chave para o conjunto estrito permitido pelo `expo-secure-store` (`/^[\\w.-]+$/`).
 */
export function sanitizeSecureStoreKey(rawKey: string, prefix = 'posta_auth_'): string {
  const combined = `${prefix}${rawKey}`.replace(/[^\w.-]/g, '_');
  return combined || 'posta_auth_default';
}

/**
 * Divide string em blocos cujo tamanho em bytes UTF-8 não excede `maxBytes`,
 * preservando surrogate pairs (emojis/acentos).
 */
export function splitUtf8ByMaxBytes(
  value: string,
  maxBytes = DEFAULT_MAX_CHUNK_BYTES
): string[] {
  if (maxBytes < 4) {
    throw new Error('maxBytes deve ser >= 4 para acomodar qualquer caractere UTF-8.');
  }
  if (value.length === 0) return [''];

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const codePoint of value) {
    const cpBytes = encoder.encode(codePoint).byteLength;
    if (currentBytes + cpBytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = codePoint;
      currentBytes = cpBytes;
    } else {
      current += codePoint;
      currentBytes += cpBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function parseMeta(raw: string | null): ChunkMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ChunkMeta>;
    if (parsed.v === 1 && typeof parsed.chunks === 'number' && Number.isInteger(parsed.chunks) && parsed.chunks >= 1) {
      return { v: 1, chunks: parsed.chunks };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Adaptador de storage seguro com chunking UTF-8 e commit atômico do marcador `__meta`:
 * - Nunca trunca tokens JWT acima de 2048 bytes no iOS/Android.
 * - Migra sessões existentes do AsyncStorage sem deslogar o usuário.
 * - Limpa chunks órfãos quando o payload encolhe e apaga ambos backends no `removeItem`.
 */
export function createSecureChunkedStorage({
  secure,
  legacy,
  keyPrefix = 'posta_auth_',
  maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES,
}: SecureChunkedStorageDeps): KeyValueStorage {
  const keysFor = (rawKey: string) => {
    const base = sanitizeSecureStoreKey(rawKey, keyPrefix);
    return {
      metaKey: `${base}__meta`,
      chunkKey: (index: number) => `${base}__c${index}`,
    };
  };

  const setItem = async (rawKey: string, value: string): Promise<void> => {
    const { metaKey, chunkKey } = keysFor(rawKey);
    const prevMeta = parseMeta(await secure.getItem(metaKey).catch(() => null));
    const chunks = splitUtf8ByMaxBytes(value, maxChunkBytes);

    for (let i = 0; i < chunks.length; i += 1) {
      await secure.setItem(chunkKey(i), chunks[i]!);
    }

    const nextMeta: ChunkMeta = { v: 1, chunks: chunks.length };
    await secure.setItem(metaKey, JSON.stringify(nextMeta));

    if (prevMeta && prevMeta.chunks > chunks.length) {
      for (let i = chunks.length; i < prevMeta.chunks; i += 1) {
        await secure.removeItem(chunkKey(i)).catch(() => {});
      }
    }

    if (legacy) {
      await legacy.removeItem(rawKey).catch(() => {});
    }
  };

  const getItem = async (rawKey: string): Promise<string | null> => {
    const { metaKey, chunkKey } = keysFor(rawKey);

    let metaRaw: string | null = null;
    let secureErrored = false;
    try {
      metaRaw = await secure.getItem(metaKey);
    } catch (err) {
      secureErrored = true;
      console.warn('[secureAuthStorage] Falha transitória ao ler metadados do SecureStore:', err);
    }

    const meta = parseMeta(metaRaw);
    if (meta) {
      try {
        const parts: string[] = [];
        let complete = true;
        for (let i = 0; i < meta.chunks; i += 1) {
          const part = await secure.getItem(chunkKey(i));
          if (part === null) {
            complete = false;
            break;
          }
          parts.push(part);
        }
        if (complete) {
          return parts.join('');
        }
      } catch (err) {
        secureErrored = true;
        console.warn('[secureAuthStorage] Falha ao ler chunk do SecureStore:', err);
      }
    }

    if (legacy) {
      const legacyValue = await legacy.getItem(rawKey).catch(() => null);
      if (legacyValue !== null) {
        if (!secureErrored) {
          try {
            await setItem(rawKey, legacyValue);
          } catch (err) {
            console.warn('[secureAuthStorage] Migração para SecureStore adiada:', err);
          }
        }
        return legacyValue;
      }
    }

    if (secureErrored) {
      throw new Error('SecureStore temporariamente indisponível ao restaurar sessão.');
    }

    return null;
  };

  const removeItem = async (rawKey: string): Promise<void> => {
    const { metaKey, chunkKey } = keysFor(rawKey);
    const meta = parseMeta(await secure.getItem(metaKey).catch(() => null));

    if (meta) {
      for (let i = 0; i < meta.chunks; i += 1) {
        await secure.removeItem(chunkKey(i)).catch(() => {});
      }
    }
    await secure.removeItem(metaKey).catch(() => {});

    if (legacy) {
      await legacy.removeItem(rawKey).catch(() => {});
    }
  };

  return { getItem, setItem, removeItem };
}
