import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

export interface AppSwitchProps {
  value: boolean;
  onValueChange: (nextValue: boolean) => void;
  accessibilityLabel: string;
  disabled?: boolean;
}

export function AppSwitch({
  value,
  onValueChange,
  accessibilityLabel,
  disabled = false,
}: AppSwitchProps) {
  const { isDark, palette } = useAppTheme();

  const offTrackBg = isDark ? '#2B3F39' : '#D5E5DC';
  const offTrackBorder = isDark ? '#4F6E64' : '#7D9E90';
  const offThumbBg = isDark ? '#EDF5F1' : '#1F6F5B';

  const trackBg = value ? palette.primary : offTrackBg;
  const trackBorder = value ? palette.primary : offTrackBorder;
  const thumbBg = value ? palette.onPrimary : offThumbBg;

  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        haptic.selection();
        onValueChange(!value);
      }}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      style={[styles.switchHitArea, { opacity: disabled ? 0.55 : 1 }]}>
      <View
        style={[
          styles.switchTrack,
          {
            backgroundColor: trackBg,
            borderColor: trackBorder,
            justifyContent: value ? 'flex-end' : 'flex-start',
          },
        ]}>
        <View style={[styles.switchThumb, { backgroundColor: thumbBg }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  switchHitArea: {
    minWidth: 54,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchTrack: {
    width: 52,
    height: 30,
    borderRadius: Radii.pill,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  switchThumb: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
});
