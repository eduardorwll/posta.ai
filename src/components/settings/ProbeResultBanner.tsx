import { Alert02Icon, CheckmarkCircle02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Radii, useAppTheme } from '@/constants/theme';
import type { TesteConexaoResult } from '@/lib/supabase';

interface ProbeResultBannerProps {
  result: TesteConexaoResult;
  successTitle: string;
  failureTitle: string;
}

export function ProbeResultBanner({
  result,
  successTitle,
  failureTitle,
}: ProbeResultBannerProps) {
  const { palette } = useAppTheme();
  const bg = result.success ? palette.successBg : palette.dangerBg;
  const fg = result.success ? palette.successText : palette.dangerText;

  return (
    <View style={[styles.probeBox, { backgroundColor: bg, borderColor: fg }]}>
      <View style={styles.probeHeader}>
        <HugeiconsIcon
          icon={result.success ? CheckmarkCircle02Icon : Alert02Icon}
          size={16}
          color={fg}
          strokeWidth={2.2}
        />
        <Text style={[styles.probeTitle, { color: fg }]}>
          {result.success ? successTitle : failureTitle} ({result.latencyMs} ms)
        </Text>
      </View>
      <Text style={[styles.probeMsg, { color: fg }]}>{result.message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  probeBox: {
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  probeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  probeTitle: {
    fontSize: 13,
    fontWeight: '800',
    includeFontPadding: false,
  },
  probeMsg: {
    fontSize: 12,
    lineHeight: 17,
    includeFontPadding: false,
  },
});
