import React, { useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';

export interface AppInputProps extends TextInputProps {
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

const styles = StyleSheet.create({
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
});
