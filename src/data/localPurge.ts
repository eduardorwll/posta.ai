import type { LocalDatabase } from '@/data/localDb';

export interface LogoutPurgeDeps {
  abortSyncs: () => void;
  clearImageCaches: () => Promise<void>;
  clearWebViewCookies?: () => Promise<void>;
  purgeMediaFiles: () => void;
  purgeDatabase: () => Promise<void>;
  resetStores: () => void;
}

/**
 * Executa a purga atômica ordenada no logout explícito do usuário:
 * 1. Aborta qualquer sincronização em andamento (evita race condition entre usuários).
 * 2. Limpa cache de memória e disco de imagens (`expo-image`).
 * 3. Limpa cookies HttpOnly/sessão do WebView nativo (`CookieBridge`).
 * 4. Remove recursivamente fotos locais em `media_queue/`.
 * 5. Apaga tabelas locais e executa `PRAGMA wal_checkpoint(TRUNCATE); VACUUM;`.
 * 6. Reseta stores Zustand em memória e rascunhos.
 */
export async function executeExplicitLogoutPurge(deps: LogoutPurgeDeps): Promise<void> {
  try {
    deps.abortSyncs();
  } catch {
    // Guarda defensiva
  }

  try {
    await deps.clearImageCaches();
  } catch {
    // Guarda defensiva
  }

  if (deps.clearWebViewCookies) {
    try {
      await deps.clearWebViewCookies();
    } catch {
      // Guarda defensiva
    }
  }

  try {
    deps.purgeMediaFiles();
  } catch {
    // Guarda defensiva
  }

  try {
    await deps.purgeDatabase();
  } catch {
    // Guarda defensiva
  }

  try {
    deps.resetStores();
  } catch {
    // Guarda defensiva
  }
}

export async function runAppLogoutPurge(
  resetStores: () => void,
  injectedDb?: LocalDatabase
): Promise<void> {
  const [
    { getCatalogSyncService },
    { getExpoLocalDatabase },
    { purgeMediaQueueDirectory },
    { Image },
    { clearAllWebViewCookies },
  ] = await Promise.all([
    import('@/data/catalogService'),
    import('@/data/expoSqlDriver'),
    import('@/data/mediaQueue'),
    import('expo-image'),
    import('../../modules/cookie-bridge/src'),
  ]);

  const service = await getCatalogSyncService().catch(() => null);
  const db = injectedDb ?? (await getExpoLocalDatabase().catch(() => null));

  await executeExplicitLogoutPurge({
    abortSyncs: () => service?.abortAllSyncs(),
    clearImageCaches: async () => {
      await Promise.allSettled([Image.clearMemoryCache(), Image.clearDiskCache()]);
    },
    clearWebViewCookies: () => clearAllWebViewCookies(),
    purgeMediaFiles: () => purgeMediaQueueDirectory(),
    purgeDatabase: async () => {
      if (db) {
        await db.purgeAllAndCheckpoint();
      }
    },
    resetStores,
  });
}
