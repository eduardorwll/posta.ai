import { create } from 'zustand';

import { validateServerProfile, type ServerProfile } from '@/domain/serverProfile';
import type { KeyValueStorage } from '@/lib/secureChunkedStorage';

export const SERVER_PROFILE_STORAGE_KEY = 'posta.server-profile.v1';

/** Efeitos colaterais injetáveis (testáveis no Bun sem módulos nativos). */
export interface ServerProfileDeps {
  storage: KeyValueStorage;
  /** URL do backend atualmente ativo no cliente Supabase (`null` se nenhum). */
  getActiveSupabaseUrl: () => string | null;
  /** Encerra a sessão local do backend atual (antes de trocar de cliente). */
  signOutLocal: () => Promise<void>;
  /** Purga SQLite + `media_queue/` + cookies WebView (`runAppLogoutPurge`). */
  purgeLocalData: () => Promise<void>;
  /** Recria o cliente Supabase (`null` desconfigura). */
  reconfigureClient: (profile: ServerProfile | null) => void;
}

export interface ServerProfileState {
  profile: ServerProfile | null;
  isHydrated: boolean;
  isConfigured: boolean;

  hydrate: () => Promise<void>;
  /** `true` se aplicar `next` troca de backend (exige confirmação + purga). */
  willSwitchBackend: (next: Pick<ServerProfile, 'supabaseUrl'>) => boolean;
  applyProfile: (next: ServerProfile) => Promise<{ switchedBackend: boolean }>;
  /** Atualiza só o endpoint do worker: preserva SQLite e sessão. */
  updateWorkerUrl: (workerUrl: string | null) => Promise<boolean>;
  resetProfile: () => Promise<void>;
}

/** Origem (`scheme://host[:port]`) sem depender de `URL.origin` (incompleto no RN). */
export function originOf(url: string | null | undefined): string | null {
  const match = /^(https?):\/\/([^/?#]+)/i.exec((url ?? '').trim());
  return match ? `${match[1]!.toLowerCase()}://${match[2]!.toLowerCase()}` : null;
}

function parseStoredProfile(raw: string | null): ServerProfile | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<ServerProfile>;
    const result = validateServerProfile({
      mode: String(data.mode ?? ''),
      supabaseUrl: String(data.supabaseUrl ?? ''),
      supabaseAnonKey: String(data.supabaseAnonKey ?? ''),
      workerUrl: data.workerUrl ?? null,
    });
    return result.ok ? result.profile : null;
  } catch {
    return null;
  }
}

export function createServerProfileStore(deps: ServerProfileDeps) {
  let hydrating: Promise<void> | null = null;

  return create<ServerProfileState>((set, get) => {
    const persist = (profile: ServerProfile) =>
      deps.storage.setItem(SERVER_PROFILE_STORAGE_KEY, JSON.stringify(profile));

    const purgeForBackendChange = async () => {
      try {
        await deps.signOutLocal();
      } catch {
        // Sessão local do backend anterior é descartada de qualquer forma pela purga.
      }
      await deps.purgeLocalData();
    };

    return {
      profile: null,
      isHydrated: false,
      isConfigured: false,

      hydrate: () => {
        if (get().isHydrated) return Promise.resolve();
        hydrating ??= (async () => {
          let stored: ServerProfile | null = null;
          try {
            stored = parseStoredProfile(await deps.storage.getItem(SERVER_PROFILE_STORAGE_KEY));
          } catch {
            stored = null;
          }
          // Sem perfil salvo mantém o seed de desenvolvimento já ativo no cliente (se houver).
          if (stored) deps.reconfigureClient(stored);
          set({
            profile: stored,
            isHydrated: true,
            isConfigured: stored !== null || deps.getActiveSupabaseUrl() !== null,
          });
        })().finally(() => {
          hydrating = null;
        });
        return hydrating;
      },

      willSwitchBackend: (next) => {
        const current = originOf(get().profile?.supabaseUrl ?? deps.getActiveSupabaseUrl());
        return current !== null && current !== originOf(next.supabaseUrl);
      },

      applyProfile: async (next) => {
        const switchedBackend = get().willSwitchBackend(next);
        if (switchedBackend) await purgeForBackendChange();
        await persist(next);
        deps.reconfigureClient(next);
        set({ profile: next, isHydrated: true, isConfigured: true });
        return { switchedBackend };
      },

      updateWorkerUrl: async (workerUrl) => {
        const current = get().profile;
        if (!current) return false;
        const result = validateServerProfile({ ...current, workerUrl });
        if (!result.ok) return false;
        await persist(result.profile);
        set({ profile: result.profile });
        return true;
      },

      resetProfile: async () => {
        await purgeForBackendChange();
        try {
          await deps.storage.removeItem(SERVER_PROFILE_STORAGE_KEY);
        } catch {
          // Remoção best-effort: o estado em memória abaixo já desconfigura o app.
        }
        deps.reconfigureClient(null);
        set({ profile: null, isHydrated: true, isConfigured: false });
      },
    };
  });
}
