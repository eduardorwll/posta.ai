import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radii, Spacing, useAppTheme } from '@/constants/theme';

export interface SurfaceProps {
  children: React.ReactNode;
  variant?: 'card' | 'subtle' | 'mint' | 'peach' | 'lavender' | 'danger';
  style?: StyleProp<ViewStyle>;
  padding?: number;
}

export function Surface({
  children,
  variant = 'card',
  style,
  padding = Spacing.three,
}: SurfaceProps) {
  const { palette } = useAppTheme();

  const surfaceMap: Record<NonNullable<SurfaceProps['variant']>, { bg: string; border: string }> = {
    card: { bg: palette.surface, border: palette.border },
    subtle: { bg: palette.surfaceSubtle, border: palette.border },
    mint: { bg: palette.pastelMint, border: palette.border },
    peach: { bg: palette.pastelPeach, border: palette.border },
    lavender: { bg: palette.pastelLavender, border: palette.border },
    danger: { bg: palette.dangerBg, border: palette.dangerText },
  };

  const colors = surfaceMap[variant];

  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: colors.bg,
          borderColor: colors.border,
          padding,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    borderRadius: Radii.xl,
    borderWidth: 1,
  },
});
