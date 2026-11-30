import { Platform, useColorScheme } from 'react-native';

import { useThemeStore } from '@/store/useThemeStore';
import {
  BotanicoPalettes,
  MaxContentWidth,
  MIN_TOUCH_TARGET,
  Radii,
  Spacing,
  type AppPalette,
} from '@/theme/tokens';

export { BotanicoPalettes, MaxContentWidth, MIN_TOUCH_TARGET, Radii, Spacing, type AppPalette };

export const Palettes = BotanicoPalettes;
export const Palette = BotanicoPalettes.dark;

export const BottomTabInset = Platform.select({ ios: 56, android: 76 }) ?? 64;

export function useAppTheme() {
  const { themeMode } = useThemeStore();
  const systemColorScheme = useColorScheme();

  const isDark =
    themeMode === 'system'
      ? systemColorScheme === 'dark'
      : themeMode === 'dark';

  const palette = isDark ? BotanicoPalettes.dark : BotanicoPalettes.light;

  return {
    themeMode,
    isDark,
    palette,
  };
}
