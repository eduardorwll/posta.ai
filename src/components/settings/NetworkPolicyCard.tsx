import { CheckmarkCircle02Icon, CloudIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton, Surface } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';
import { formatNetworkStatus, type NetworkSnapshot } from '@/domain/syncPolicy';
import { haptic } from '@/lib/haptics';
import { NETWORK_POLICY_LABELS, type NetworkPolicy } from '@/types/product';

const NETWORK_POLICIES: NetworkPolicy[] = [
  'hybrid',
  'wifi_only',
  'wifi_and_cellular',
  'manual',
];

interface NetworkPolicyCardProps {
  networkPolicy: NetworkPolicy;
  network: NetworkSnapshot;
  unsyncedCount: number;
  onSelectPolicy: (policy: NetworkPolicy) => void;
  onOpenQueueSheet: () => void;
}

export function NetworkPolicyCard({
  networkPolicy,
  network,
  unsyncedCount,
  onSelectPolicy,
  onOpenQueueSheet,
}: NetworkPolicyCardProps) {
  const { palette } = useAppTheme();

  return (
    <Surface variant="card" style={styles.card}>
      <View style={styles.sectionHeader}>
        <HugeiconsIcon icon={CloudIcon} size={20} color={palette.primary} strokeWidth={2.1} />
        <Text style={[styles.cardTitle, { color: palette.text }]}>
          Sincronização & Dados Móveis
        </Text>
      </View>
      <Text style={[styles.cardSub, { color: palette.textMuted }]}>
        {formatNetworkStatus(network)} • {unsyncedCount} pendência(s) na fila
      </Text>

      <View style={styles.policyList}>
        {NETWORK_POLICIES.map((policy) => {
          const selected = networkPolicy === policy;
          const info = NETWORK_POLICY_LABELS[policy];
          return (
            <Pressable
              key={policy}
              onPress={() => {
                haptic.selection();
                onSelectPolicy(policy);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                styles.policyOption,
                {
                  backgroundColor: selected ? palette.pastelMint : palette.surfaceSubtle,
                  borderColor: selected ? palette.primary : palette.border,
                },
              ]}>
              <View style={styles.flexOne}>
                <Text
                  style={[
                    styles.policyTitle,
                    { color: selected ? palette.onPastelMint : palette.text },
                  ]}>
                  {info.title}
                </Text>
                <Text
                  style={[
                    styles.policyDesc,
                    { color: selected ? palette.onPastelMint : palette.textMuted },
                  ]}>
                  {info.description}
                </Text>
              </View>
              {selected ? (
                <HugeiconsIcon
                  icon={CheckmarkCircle02Icon}
                  size={20}
                  color={palette.onPastelMint}
                  strokeWidth={2.3}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <AppButton
        label={`Abrir Diagnóstico da Fila (${unsyncedCount})`}
        variant="soft"
        compact
        onPress={onOpenQueueSheet}
      />
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    includeFontPadding: false,
  },
  cardSub: {
    fontSize: 12,
    lineHeight: 17,
    includeFontPadding: false,
  },
  policyList: {
    gap: 8,
  },
  policyOption: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1.25,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  policyTitle: {
    fontSize: 13,
    fontWeight: '800',
    includeFontPadding: false,
  },
  policyDesc: {
    fontSize: 12,
    lineHeight: 16,
    includeFontPadding: false,
  },
});
