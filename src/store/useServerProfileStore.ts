import { runAppLogoutPurge } from '@/data/localPurge';
import {
  getActiveSupabaseUrl,
  getSupabaseClient,
  reconfigureSupabaseClient,
} from '@/lib/supabase';
import { createExpoSecureAuthStorage } from '@/lib/secureAuthStorage';

import { createServerProfileStore } from './createServerProfileStore';
import { useDraftStore } from './useDraftStore';
import { useProductStore } from './useProductStore';

export {
  SERVER_PROFILE_STORAGE_KEY,
  createServerProfileStore,
  originOf,
  type ServerProfileDeps,
  type ServerProfileState,
} from './createServerProfileStore';

/**
 * Instância de produção do `ServerProfile` (cifrado em `expo-secure-store`).
 * Troca de origem do Supabase => `signOut local` + purga (SQLite, `media_queue/`, cookies WebView).
 * Atualizar só o `workerUrl` preserva SQLite e sessão.
 */
export const useServerProfileStore = createServerProfileStore({
  storage: createExpoSecureAuthStorage(),
  getActiveSupabaseUrl,
  signOutLocal: async () => {
    await getSupabaseClient().auth.signOut({ scope: 'local' });
  },
  purgeLocalData: () =>
    runAppLogoutPurge(() => {
      useProductStore.getState().resetProdutos();
      useDraftStore.getState().clearDraft();
    }),
  reconfigureClient: (profile) => reconfigureSupabaseClient(profile),
});
