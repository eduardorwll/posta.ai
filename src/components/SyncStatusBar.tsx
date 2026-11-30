import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  CloudIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/constants/theme';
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

  const isOffline = !network.isConnected || !network.isInternetReachable;

  // Oculta a barra quando tudo está online e sincronizado sem erros
  if (!isSyncing && unsyncedCount === 0 && !isOffline && !lastSyncError && !network.isCaptivePortal) {
    return null;
  }

  let bg = palette.pastelMint;
  let fg = palette.onPastelMint;
  let icon = CheckmarkCircle02Icon;
  let text = 'Sincronizado com a nuvem';

  if (network.isCaptivePortal) {
    bg = palette.dangerBg;
    fg = palette.dangerText;
    icon = Alert02Icon;
    text = 'Wi-Fi com Portal Cativo — alterne para 4G/5G ou autentique-se';
  } else if (lastSyncError) {
    bg = palette.dangerBg;
    fg = palette.dangerText;
    icon = Alert02Icon;
    text = `Pendência na fila (${unsyncedCount}): toque para ver detalhes`;
  } else if (isOffline) {
    bg = palette.warningBg;
    fg = palette.warningText;
    icon = CloudIcon;
    text =
      unsyncedCount > 0
        ? `Modo offline • ${unsyncedCount} item(ns) salvo(s) localmente`
        : 'Modo offline • visualizando catálogo local';
  } else if (isSyncing) {
    bg = palette.pastelLavender;
    fg = palette.onPastelLavender;
    icon = RefreshIcon;
    text = 'Sincronizando com o Supabase…';
  } else if (blockedReason === 'waiting_unmetered_wifi') {
    bg = palette.pastelPeach;
    fg = palette.onPastelPeach;
    icon = CloudIcon;
    text = `${unsyncedCount} envio(s) aguardando Wi-Fi (modo Híbrido/Wi-Fi)`;
  } else if (unsyncedCount > 0) {
    bg = palette.warningBg;
    fg = palette.warningText;
    icon = CloudIcon;
    text = `${unsyncedCount} alteração(ões) pendente(s) — toque para sincronizar`;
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
      accessibilityLabel={text}
      style={[styles.bar, { backgroundColor: bg, borderColor: palette.border }]}>
      <View style={styles.left}>
        {isSyncing ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          <HugeiconsIcon icon={icon} size={17} color={fg} strokeWidth={2.2} />
        )}
        <Text style={[styles.text, { color: fg }]} numberOfLines={2}>
          {text}
        </Text>
      </View>

      {!isSyncing && !isOffline ? (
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
