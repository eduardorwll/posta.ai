import { Alert02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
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
import Animated from 'react-native-reanimated';

import { MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { usePressScale } from '@/theme/motion';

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

/* -------------------------------------------------------------------------- */
/* 2. AppButton (Alvo >= 48dp + Press Spring sem Layout Shift)                */
/* -------------------------------------------------------------------------- */
export type ButtonVariant = 'primary' | 'soft' | 'lavender' | 'peach' | 'danger';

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

/* -------------------------------------------------------------------------- */
/* 3. AppInput (Campo Tipográfico Limpo sem Truncamento + Foco Semântico)     */
/* -------------------------------------------------------------------------- */
interface AppInputProps extends TextInputProps {
  label?: string;
  required?: boolean;
  error?: string | null;
  rightElement?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export function AppInput({
  label,
  required,
  error,
  rightElement,
  containerStyle,
  multiline,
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
      {label ? (
        <Text style={[styles.inputLabel, { color: palette.text }]}>
          {label}
          {required ? <Text style={{ color: palette.primary }}> *</Text> : null}
        </Text>
      ) : null}

      <View
        style={[
          styles.inputBox,
          {
            backgroundColor: palette.surfaceSubtle,
            borderColor,
            minHeight: multiline ? 104 : MIN_TOUCH_TARGET,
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
            multiline && styles.inputMultiline,
            { color: palette.text },
            style,
          ]}
        />
        {rightElement ? <View style={styles.inputRight}>{rightElement}</View> : null}
      </View>

      {error ? (
        <Text style={[styles.errorText, { color: palette.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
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
  const { animatedStyle, onPressIn, onPressOut } = usePressScale();

  return (
    <AnimatedPressable
      onPress={() => {
        haptic.selection();
        onPress();
      }}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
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

/* -------------------------------------------------------------------------- */
/* 6. ErrorBanner (Caixa de Erro Padronizada — Substitui 5 Cópias)            */
/* -------------------------------------------------------------------------- */
interface ErrorBannerProps {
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

/* -------------------------------------------------------------------------- */
/* 7. AppSwitch (Contraste garantido ON/OFF em Light & Dark sem alpha Android)*/
/* -------------------------------------------------------------------------- */
interface AppSwitchProps {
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
    gap: 8,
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
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
  inputBox: {
    borderRadius: Radii.md,
    borderWidth: 1.25,
    flexDirection: 'row',
    paddingHorizontal: 14,
  },
  inputField: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 12,
    includeFontPadding: false,
  },
  inputMultiline: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  inputRight: {
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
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
    paddingHorizontal: 14,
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
