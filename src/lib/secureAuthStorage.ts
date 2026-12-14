import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  createSecureChunkedStorage,
  createSsrNoopStorage,
  type KeyValueStorage,
} from './secureChunkedStorage';

function isWebSsr(): boolean {
  return Platform.OS === 'web' && typeof window === 'undefined';
}

/**
 * Wrapper SSR-safe para `AsyncStorage` (evita `ReferenceError: window is not defined`
 * no `expo export -p web`).
 */
export function createSafeAsyncStorage(): KeyValueStorage {
  const noop = createSsrNoopStorage();
  return {
    getItem: (key) => (isWebSsr() ? noop.getItem(key) : AsyncStorage.getItem(key)),
    setItem: (key, value) => (isWebSsr() ? noop.setItem(key, value) : AsyncStorage.setItem(key, value)),
    removeItem: (key) => (isWebSsr() ? noop.removeItem(key) : AsyncStorage.removeItem(key)),
  };
}

/**
 * Storage cifrado para tokens de sessão do Supabase no Android/iOS (Keychain / Keystore)
 * com chunking UTF-8 e migração transparente a partir do `AsyncStorage` legado.
 */
export function createExpoSecureAuthStorage(): KeyValueStorage {
  const safeAsync = createSafeAsyncStorage();

  if (Platform.OS === 'web') {
    return safeAsync;
  }

  const secureOptions: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };

  return createSecureChunkedStorage({
    secure: {
      getItem: (key) => SecureStore.getItemAsync(key, secureOptions),
      setItem: (key, value) => SecureStore.setItemAsync(key, value, secureOptions),
      removeItem: (key) => SecureStore.deleteItemAsync(key, secureOptions),
    },
    legacy: safeAsync,
  });
}
