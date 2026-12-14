import { Alert02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { Surface } from '@/components/ui/Surface';
import { Radii, useAppTheme } from '@/constants/theme';

export interface ErrorBannerProps {
  message: string;
  style?: StyleProp<ViewStyle>;
}

export function ErrorBanner({ message, style }: ErrorBannerProps) {
  const { palette } = useAppTheme();

  return (
    <Surface variant="danger" padding={12} style={[styles.errorBanner, style]}>
      <HugeiconsIcon
        icon={Alert02Icon}
        size={18}
        color={palette.dangerText}
        strokeWidth={2.2}
      />
      <Text style={[styles.errorBannerText, { color: palette.dangerText }]} accessibilityRole="alert">
        {message}
      </Text>
    </Surface>
  );
}

const styles = StyleSheet.create({
  errorBanner: {
    borderRadius: Radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    includeFontPadding: false,
  },
});
