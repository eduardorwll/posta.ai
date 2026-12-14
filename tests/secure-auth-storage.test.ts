import { describe, expect, it } from 'bun:test';

import {
  createSecureChunkedStorage,
  createSsrNoopStorage,
  sanitizeSecureStoreKey,
  splitUtf8ByMaxBytes,
  type KeyValueStorage,
} from '@/lib/secureChunkedStorage';

function createMemoryStorage(initial: Record<string, string> = {}): {
  storage: KeyValueStorage;
  map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    storage: {
      getItem: async (key) => map.get(key) ?? null,
      setItem: async (key, value) => {
        map.set(key, value);
      },
      removeItem: async (key) => {
        map.delete(key);
      },
    },
  };
}

describe('secureChunkedStorage', () => {
  it('gera chaves válidas para SecureStore e respeita limite de bytes UTF-8 com acentos e emojis', async () => {
    const { storage: secure, map: secureMap } = createMemoryStorage();
    const { storage: legacy } = createMemoryStorage();
    const authStorage = createSecureChunkedStorage({ secure, legacy, maxChunkBytes: 1800 });

    const rawKey = 'sb-proj:auth/token#1';
    expect(sanitizeSecureStoreKey(rawKey)).toMatch(/^[\w.-]+$/);

    const payload = JSON.stringify({
      access_token: 'tok_'.repeat(1200),
      user: {
        email: 'vendedor@posta.ai',
        nome: 'Brechó São José da Conceição 🌿✨👗',
      },
    });

    await authStorage.setItem(rawKey, payload);

    for (const [k, v] of secureMap.entries()) {
      expect(k).toMatch(/^[\w.-]+$/);
      expect(new TextEncoder().encode(v).byteLength).toBeLessThanOrEqual(1800);
    }

    expect(await authStorage.getItem(rawKey)).toBe(payload);
  });

  it('remove chunks obsoletos ao encolher payload e mantém atomicidade via __meta', async () => {
    const { storage: secure, map: secureMap } = createMemoryStorage();
    const authStorage = createSecureChunkedStorage({ secure, maxChunkBytes: 100 });

    await authStorage.setItem('sb-session', 'a'.repeat(350)); // 4 chunks
    expect(secureMap.has('posta_auth_sb-session__c3')).toBe(true);

    await authStorage.setItem('sb-session', 'b'.repeat(120)); // 2 chunks
    expect(await authStorage.getItem('sb-session')).toBe('b'.repeat(120));
    expect(secureMap.has('posta_auth_sb-session__c2')).toBe(false);
    expect(secureMap.has('posta_auth_sb-session__c3')).toBe(false);
  });

  it('migra sessão legada do AsyncStorage sem deslogar e mantém fallback se SecureStore falhar na escrita', async () => {
    const legacySession = JSON.stringify({ refresh_token: 'rt_legado', user: { id: 'u1' } });
    const { storage: legacy, map: legacyMap } = createMemoryStorage({
      'sb-auth': legacySession,
    });
    const { storage: secureOk, map: secureMap } = createMemoryStorage();

    const migratedStorage = createSecureChunkedStorage({ secure: secureOk, legacy });
    expect(await migratedStorage.getItem('sb-auth')).toBe(legacySession);
    expect(legacyMap.has('sb-auth')).toBe(false);
    expect(secureMap.has('posta_auth_sb-auth__meta')).toBe(true);

    // Simula falha de escrita durante migração
    const { storage: legacy2, map: legacyMap2 } = createMemoryStorage({
      'sb-auth': legacySession,
    });
    const failingWriteSecure: KeyValueStorage = {
      getItem: async () => null,
      setItem: async () => {
        throw new Error('Keychain locked');
      },
      removeItem: async () => {},
    };
    const fallbackStorage = createSecureChunkedStorage({
      secure: failingWriteSecure,
      legacy: legacy2,
    });
    expect(await fallbackStorage.getItem('sb-auth')).toBe(legacySession);
    expect(legacyMap2.get('sb-auth')).toBe(legacySession);
  });

  it('removeItem limpa SecureStore e AsyncStorage legado evitando ressurreição da sessão', async () => {
    const { storage: secure, map: secureMap } = createMemoryStorage();
    const { storage: legacy, map: legacyMap } = createMemoryStorage({
      'sb-auth': 'legacy-token',
    });
    const authStorage = createSecureChunkedStorage({ secure, legacy, maxChunkBytes: 50 });

    await authStorage.setItem('sb-auth', 'x'.repeat(120));
    legacyMap.set('sb-auth', 'stale-legacy'); // força presença residual

    await authStorage.removeItem('sb-auth');
    expect(secureMap.size).toBe(0);
    expect(legacyMap.size).toBe(0);
    expect(await authStorage.getItem('sb-auth')).toBeNull();
  });

  it('splitUtf8ByMaxBytes nunca quebra surrogate pairs e createSsrNoopStorage não lança', async () => {
    const chunks = splitUtf8ByMaxBytes('🌿✨👗🚀', 5);
    expect(chunks.join('')).toBe('🌿✨👗🚀');
    for (const c of chunks) {
      expect(new TextEncoder().encode(c).byteLength).toBeLessThanOrEqual(5);
    }

    const noop = createSsrNoopStorage();
    await noop.setItem('k', 'v');
    expect(await noop.getItem('k')).toBeNull();
    await noop.removeItem('k');
  });
});
