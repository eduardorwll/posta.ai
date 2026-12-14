import { Database01Icon, RefreshIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ProbeResultBanner } from '@/components/settings/ProbeResultBanner';
import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import type { TesteConexaoResult } from '@/lib/supabase';

interface CloudDiagnosticsCardProps {
  isConfigured: boolean;
  displayHost: string;
  testing: boolean;
  testResult: TesteConexaoResult | null;
  onTestConnection: () => void;
}

export function CloudDiagnosticsCard({
  isConfigured,
  displayHost,
  testing,
  testResult,
  onTestConnection,
}: CloudDiagnosticsCardProps) {
  const { palette } = useAppTheme();

  return (
    <Surface variant="card" style={styles.card}>
      <View style={styles.sectionHeaderBetween}>
        <View style={styles.sectionHeader}>
          <HugeiconsIcon
            icon={Database01Icon}
            size={20}
            color={palette.primary}
            strokeWidth={2.1}
          />
          <Text style={[styles.cardTitle, { color: palette.text }]}>Conexão com a Nuvem</Text>
        </View>
        <Badge
          label={isConfigured ? 'Configurado' : 'Pendente'}
          tone={isConfigured ? 'success' : 'warning'}
        />
      </View>

      {!isConfigured ? (
        <Text style={[styles.cardSub, { color: palette.warningText }]}>
          Credenciais pendentes no ambiente ({displayHost}).
        </Text>
      ) : null}

      <AppButton
        label={testing ? 'Testando…' : 'Testar Conexão'}
        variant="primary"
        compact
        loading={testing}
        icon={
          <HugeiconsIcon
            icon={RefreshIcon}
            size={18}
            color={palette.onPrimary}
            strokeWidth={2.2}
          />
        }
        onPress={onTestConnection}
      />

      {testResult ? (
        <ProbeResultBanner
          result={testResult}
          successTitle="Conexão Estabelecida"
          failureTitle="Falha na Conexão"
        />
      ) : null}
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
});
