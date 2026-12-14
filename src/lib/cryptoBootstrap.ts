import * as Crypto from 'expo-crypto';

/**
 * Garante `globalThis.crypto.randomUUID` e `getRandomValues` no runtime Hermes
 * (React Native / Expo Go) sem acoplar `src/domain/` a pacotes do Expo.
 */
export function ensureWebCrypto(): void {
  const existing = globalThis.crypto;
  if (
    existing &&
    typeof existing.randomUUID === 'function' &&
    typeof existing.getRandomValues === 'function'
  ) {
    return;
  }

  const polyfill = {
    randomUUID: () => Crypto.randomUUID(),
    getRandomValues: ((array: Parameters<typeof Crypto.getRandomValues>[0]) =>
      Crypto.getRandomValues(array)) as Crypto['getRandomValues'],
  };

  if (!existing) {
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: polyfill,
        configurable: true,
        writable: true,
      });
    } catch {
      // Fallback caso o runtime restrinja redefinição de globalThis.crypto
    }
    return;
  }

  try {
    if (typeof existing.randomUUID !== 'function') {
      Object.defineProperty(existing, 'randomUUID', {
        value: polyfill.randomUUID,
        configurable: true,
        writable: true,
      });
    }
    if (typeof existing.getRandomValues !== 'function') {
      Object.defineProperty(existing, 'getRandomValues', {
        value: polyfill.getRandomValues,
        configurable: true,
        writable: true,
      });
    }
  } catch {
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: { ...existing, ...polyfill },
        configurable: true,
        writable: true,
      });
    } catch {
      // Runtime bloqueou sobrescrita
    }
  }
}

ensureWebCrypto();
