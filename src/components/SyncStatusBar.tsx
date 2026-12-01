import { Alert02Icon, CloudIcon, RefreshIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/constants/theme';
import { deriveSyncBannerState } from '@/domain/syncPolicy';
import { haptic } from '@/lib/haptics';
import { useProductStore } from '@/store/useProductStore';
import { MIN_TOUCH_TARGET, Radii } from '@/theme/tokens';

interface SyncStatusBarProps {
  onOpenDiagnostics?: () => void;
}

export function SyncStatusBar({ onOpenDiagnostics }: SyncStatusBarProps) {
  const { palette } = useAppTheme();
  const isSyncing = useProductStore((s) => s.isSyncing);
  const unsyncedCount = useProductStore((s) => s.unsyncedCount);
  const blockedReason = useProductStore((s) => s.blockedReason);
  const lastSyncError = useProductStore((s) => s.lastSyncError);
  const network = useProductStore((s) => s.networkSnapshot);
  const syncNow = useProductStore((s) => s.syncNow);

  const banner = deriveSyncBannerState({
    isSyncing,
    unsyncedCount,
    blockedReason,
    lastSyncError,
    network,
  });

  if (banner.kind === 'hidden') {
    return null;
  }

  let bg: string;
  let fg: string;
  let icon = CloudIcon;
  let showRefreshIcon = false;

  switch (banner.kind) {
    case 'captive_portal':
    case 'sync_error':
      bg = palette.dangerBg;
      fg = palette.dangerText;
      icon = Alert02Icon;
      showRefreshIcon = banner.kind === 'sync_error';
      break;
    case 'syncing':
      bg = palette.pastelLavender;
      fg = palette.onPastelLavender;
      icon = RefreshIcon;
      showRefreshIcon = false;
      break;
    case 'offline':
      bg = palette.warningBg;
      fg = palette.warningText;
      icon = CloudIcon;
      showRefreshIcon = false;
      break;
    case 'waiting_wifi':
      bg = palette.pastelPeach;
      fg = palette.onPastelPeach;
      icon = CloudIcon;
      showRefreshIcon = true;
      break;
    case 'pending':
      bg = palette.warningBg;
      fg = palette.warningText;
      icon = CloudIcon;
      showRefreshIcon = true;
      break;
  }

  return (
    <Pressable
      onPress={() => {
        haptic.light();
        if (onOpenDiagnostics) {
          onOpenDiagnostics();
        } else {
          void syncNow({ manualTrigger: true });
        }
      }}
      accessibilityRole="button"
      accessibilityLabel={banner.message}
      style={[styles.bar, { backgroundColor: bg, borderColor: palette.border }]}>
      <View style={styles.left}>
        {banner.kind === 'syncing' ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          <HugeiconsIcon icon={icon} size={17} color={fg} strokeWidth={2.2} />
        )}
        <Text style={[styles.text, { color: fg }]} numberOfLines={2}>
          {banner.message}
        </Text>
      </View>

      {showRefreshIcon ? (
        <HugeiconsIcon icon={RefreshIcon} size={16} color={fg} strokeWidth={2.2} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  text: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
    includeFontPadding: false,
  },
});
