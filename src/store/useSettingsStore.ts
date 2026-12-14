import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { createSafeAsyncStorage } from '@/lib/secureAuthStorage';
import type { AiVoiceTone, NetworkPolicy } from '@/types/product';

export interface SettingsState {
  networkPolicy: NetworkPolicy;
  reduceMotion: boolean;
  tomVoz: AiVoiceTone;
  sugestaoPreco: boolean;

  setNetworkPolicy: (policy: NetworkPolicy) => void;
  setReduceMotion: (enabled: boolean) => void;
  setTomVoz: (tone: AiVoiceTone) => void;
  setSugestaoPreco: (enabled: boolean) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      networkPolicy: 'hybrid',
      reduceMotion: false,
      tomVoz: 'Brechó',
      sugestaoPreco: true,

      setNetworkPolicy: (networkPolicy) => set({ networkPolicy }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
      setTomVoz: (tomVoz) => set({ tomVoz }),
      setSugestaoPreco: (sugestaoPreco) => set({ sugestaoPreco }),
    }),
    {
      name: 'posta_ai_settings_v2',
      storage: createJSONStorage(() => createSafeAsyncStorage()),
    }
  )
);
