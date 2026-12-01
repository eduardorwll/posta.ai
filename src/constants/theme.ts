import { useColorScheme } from 'react-native';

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
