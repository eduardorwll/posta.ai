import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';

import { MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { usePressScale } from '@/theme/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type ButtonVariant = 'primary' | 'soft' | 'lavender' | 'peach' | 'danger';

export interface AppButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  label: string;
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  fullWidth?: boolean;
  compact?: boolean;
}

export function AppButton({
  label,
  variant = 'primary',
  loading = false,
  icon,
  disabled,
  onPress,
  style,
  fullWidth = true,
  compact = false,
  ...rest
}: AppButtonProps) {
  const { palette } = useAppTheme();
  const isDisabled = Boolean(disabled || loading);
  const { animatedStyle, onPressIn, onPressOut } = usePressScale(isDisabled);

  const paletteMap: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
    primary: { bg: palette.primary, fg: palette.onPrimary },
    soft: { bg: palette.surfaceSubtle, fg: palette.text, border: palette.border },
    lavender: { bg: palette.pastelLavender, fg: palette.onPastelLavender },
    peach: { bg: palette.pastelPeach, fg: palette.onPastelPeach },
    danger: { bg: palette.dangerBg, fg: palette.dangerText, border: palette.dangerText },
  };

  const colors = paletteMap[variant];

  return (
    <AnimatedPressable
      {...rest}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      onPress={(e) => {
        if (!isDisabled) {
          haptic.light();
          onPress?.(e);
        }
      }}
      style={[
        styles.button,
        {
          backgroundColor: colors.bg,
          borderColor: colors.border ?? 'transparent',
          borderWidth: colors.border ? 1 : 0,
          minHeight: compact ? MIN_TOUCH_TARGET : 52,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          opacity: isDisabled ? 0.55 : 1,
        },
        animatedStyle,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator size="small" color={colors.fg} />
      ) : (
        <>
          {icon}
          <Text style={[styles.buttonLabel, { color: colors.fg }]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: Radii.lg,
    paddingHorizontal: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonLabel: {
    fontSize: 15,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
