import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { animatePressScale, MotionTokens, useMotionEnabled } from '@/theme/motion';
import { MIN_TOUCH_TARGET, Radii, Spacing } from '@/theme/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/* -------------------------------------------------------------------------- */
/* 1. Surface (Card / Bloco Pastel Elevado)                                   */
/* -------------------------------------------------------------------------- */
interface SurfaceProps {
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

  const bgMap: Record<NonNullable<SurfaceProps['variant']>, string> = {
    card: palette.surface,
    subtle: palette.surfaceSubtle,
    mint: palette.pastelMint,
    peach: palette.pastelPeach,
    lavender: palette.pastelLavender,
    danger: palette.dangerBg,
  };

  const borderColor = variant === 'danger' ? palette.dangerText : palette.border;

  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: bgMap[variant],
          borderColor,
          padding,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. AppButton (Alvo >= 48dp + Press Spring sem Layout Shift)                */
/* -------------------------------------------------------------------------- */
export type ButtonVariant = 'primary' | 'soft' | 'lavender' | 'peach' | 'danger' | 'ghost';

interface AppButtonProps extends Omit<PressableProps, 'style' | 'children'> {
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
  const motionEnabled = useMotionEnabled();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const paletteMap: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
    primary: { bg: palette.primary, fg: palette.onPrimary },
    soft: { bg: palette.surfaceSubtle, fg: palette.text, border: palette.border },
    lavender: { bg: palette.pastelLavender, fg: palette.onPastelLavender },
    peach: { bg: palette.pastelPeach, fg: palette.onPastelPeach },
    danger: { bg: palette.dangerBg, fg: palette.dangerText, border: palette.dangerText },
    ghost: { bg: 'transparent', fg: palette.text, border: palette.border },
  };

  const colors = paletteMap[variant];
  const isDisabled = Boolean(disabled || loading);

  return (
    <AnimatedPressable
      {...rest}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      onPressIn={() => {
        if (!isDisabled) {
          scale.set(animatePressScale(MotionTokens.pressScale, motionEnabled));
        }
      }}
      onPressOut={() => {
        scale.set(animatePressScale(1, motionEnabled));
      }}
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
        icon
      )}
      <Text
        style={[
          styles.buttonLabel,
          { color: colors.fg },
        ]}
        numberOfLines={1}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. AppInput (Campo acessível >= 48dp com foco semântico e erro inline)     */
/* -------------------------------------------------------------------------- */
interface AppInputProps extends TextInputProps {
  label: string;
  required?: boolean;
  error?: string | null;
  helperText?: string;
  rightElement?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export function AppInput({
  label,
  required = false,
  error,
  helperText,
  rightElement,
  multiline = false,
  containerStyle,
  style,
  onFocus,
  onBlur,
  ...rest
}: AppInputProps) {
  const { palette } = useAppTheme();
  const [focused, setFocused] = useState(false);

  const borderColor = error
    ? palette.dangerText
    : focused
      ? palette.primary
      : palette.border;

  return (
    <View style={[styles.inputGroup, containerStyle]}>
      <Text style={[styles.inputLabel, { color: palette.text }]}>
        {label}
        {required ? <Text style={{ color: palette.primary }}> *</Text> : null}
      </Text>

      <View
        style={[
          styles.inputBox,
          {
            backgroundColor: palette.surface,
            borderColor,
            borderWidth: focused || error ? 1.5 : 1,
            minHeight: multiline ? 112 : MIN_TOUCH_TARGET,
            alignItems: multiline ? 'flex-start' : 'center',
          },
        ]}>
        <TextInput
          {...rest}
          multiline={multiline}
          placeholderTextColor={palette.textMuted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.inputField,
            {
              color: palette.text,
              textAlignVertical: multiline ? 'top' : 'center',
              minHeight: multiline ? 90 : undefined,
              paddingTop: multiline ? 6 : 0,
            },
            style,
          ]}
        />
        {rightElement}
      </View>

      {error ? (
        <Text style={[styles.inputError, { color: palette.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : helperText ? (
        <Text style={[styles.inputHelper, { color: palette.textMuted }]}>{helperText}</Text>
      ) : null}
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Badge (Pílula Semântica Pastel — Contraste AA/AAA Garantido)            */
/* -------------------------------------------------------------------------- */
export type BadgeTone =
  | 'mint'
  | 'peach'
  | 'lavender'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral';

interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Badge({ label, tone = 'neutral', icon, style }: BadgeProps) {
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
      {icon}
      <Text style={[styles.badgeText, { color: colors.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Chip (Seletor Interativo >= 48dp com Feedback Elástico)                 */
/* -------------------------------------------------------------------------- */
interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Chip({ label, selected, onPress, style }: ChipProps) {
  const { palette } = useAppTheme();
  const motionEnabled = useMotionEnabled();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      onPress={() => {
        haptic.selection();
        onPress();
      }}
      onPressIn={() => {
        scale.set(animatePressScale(0.96, motionEnabled));
      }}
      onPressOut={() => {
        scale.set(animatePressScale(1, motionEnabled));
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? palette.primary : palette.surface,
          borderColor: selected ? palette.primary : palette.border,
        },
        animatedStyle,
        style,
      ]}>
      <Text
        style={[
          styles.chipText,
          { color: selected ? palette.onPrimary : palette.text },
        ]}
        numberOfLines={1}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  surface: {
    borderRadius: Radii.xl,
    borderWidth: 1,
  },
  button: {
    borderRadius: Radii.lg,
    paddingHorizontal: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  buttonLabel: {
    fontSize: 15,
    fontWeight: '700',
    includeFontPadding: false,
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
  inputBox: {
    borderRadius: Radii.lg,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    gap: Spacing.two,
  },
  inputField: {
    flex: 1,
    fontSize: 15,
    includeFontPadding: false,
  },
  inputError: {
    fontSize: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  inputHelper: {
    fontSize: 12,
    includeFontPadding: false,
  },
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
  chip: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: Radii.pill,
    borderWidth: 1.25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
