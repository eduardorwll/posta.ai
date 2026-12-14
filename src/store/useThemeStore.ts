import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type ThemeMode = 'dark' | 'light' | 'system';

interface ThemeState {
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  initTheme: () => Promise<void>;
}

const THEME_STORAGE_KEY = 'posta_ai_theme_mode';

async function readThemeMode(): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  }
  return SecureStore.getItemAsync(THEME_STORAGE_KEY);
}

async function writeThemeMode(mode: ThemeMode): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    return;
  }
  await SecureStore.setItemAsync(THEME_STORAGE_KEY, mode);
}

export const useThemeStore = create<ThemeState>((set) => ({
  themeMode: 'dark',
  setThemeMode: async (mode: ThemeMode) => {
    try {
      await writeThemeMode(mode);
      set({ themeMode: mode });
    } catch (error) {
      console.error('Erro ao salvar tema:', error);
      set({ themeMode: mode });
    }
  },
  initTheme: async () => {
    try {
      const stored = await readThemeMode();
      if (stored === 'dark' || stored === 'light' || stored === 'system') {
        set({ themeMode: stored });
      }
    } catch (error) {
      console.error('Erro ao carregar tema:', error);
    }
  },
}));
