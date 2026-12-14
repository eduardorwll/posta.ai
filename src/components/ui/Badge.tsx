import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radii, useAppTheme } from '@/constants/theme';

export type BadgeTone =
  | 'mint'
  | 'peach'
  | 'lavender'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
  renderIcon?: (color: string) => React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Badge({ label, tone = 'neutral', icon, renderIcon, style }: BadgeProps) {
  const { palette } = useAppTheme();

  const toneMap: Record<BadgeTone, { bg: string; fg: string }> = {
    mint: { bg: palette.pastelMint, fg: palette.onPastelMint },
    peach: { bg: palette.pastelPeach, fg: palette.onPastelPeach },
    lavender: { bg: palette.pastelLavender, fg: palette.onPastelLavender },
    success: { bg: palette.successBg, fg: palette.successText },
    warning: { bg: palette.warningBg, fg: palette.warningText },
    danger: { bg: palette.dangerBg, fg: palette.dangerText },
    neutral: { bg: palette.surfaceSubtle, fg: palette.text },
  };

  const colors = toneMap[tone];

  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }, style]}>
      {renderIcon ? renderIcon(colors.fg) : icon}
      <Text style={[styles.badgeText, { color: colors.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.pill,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
