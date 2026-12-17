import { Edit02Icon, Logout01Icon, ServerStack01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { ProbeResultBanner } from '@/components/settings/ProbeResultBanner';
import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { Spacing, useAppTheme } from '@/constants/theme';
import { probeWorker } from '@/data/serverProbe';
import { CONNECT_SERVER_ROUTE, maskHost } from '@/domain/serverPairingRoute';
import { haptic } from '@/lib/haptics';
import type { TesteConexaoResult } from '@/lib/supabase';
import { getActiveSupabaseUrl } from '@/lib/supabase';
import { useServerProfileStore } from '@/store/useServerProfileStore';

const MODE_LABEL = { supabase_cloud: 'Nuvem', supabase_local: 'Local' } as const;

/** Servidor BYOS ativo: modo, host mascarado, worker e ações de editar/escanear ou desconectar. */
export function ServerConnectionCard() {
  const { palette } = useAppTheme();
  const router = useRouter();
  const profile = useServerProfileStore((s) => s.profile);
  const resetProfile = useServerProfileStore((s) => s.resetProfile);
  const [workerResult, setWorkerResult] = useState<TesteConexaoResult | null>(null);
  const [testingWorker, setTestingWorker] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const activeUrl = profile?.supabaseUrl ?? getActiveSupabaseUrl();
  const modeLabel = profile ? MODE_LABEL[profile.mode] : activeUrl ? 'Dev (.env)' : 'Nenhum';

  async function testWorker() {
    if (!profile?.workerUrl) return;
    setTestingWorker(true);
    try {
      setWorkerResult(await probeWorker(profile.workerUrl));
    } finally {
      setTestingWorker(false);
    }
  }

  function confirmDisconnect() {
    haptic.warning();
    Alert.alert(
      'Desconectar servidor?',
      'Os dados locais (catálogo, fila de mídia, rascunhos) e os cookies dos canais serão apagados deste aparelho. Os dados na nuvem não são afetados.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Desconectar',
          style: 'destructive',
          onPress: () => {
            setDisconnecting(true);
            void resetProfile().finally(() => setDisconnecting(false));
          },
        },
      ]
    );
  }

  return (
    <Surface variant="card" style={styles.card}>
      <View style={styles.header}>
        <View style={styles.title}>
          <HugeiconsIcon icon={ServerStack01Icon} size={20} color={palette.primary} strokeWidth={2.1} />
          <Text style={[styles.titleText, { color: palette.text }]}>Servidor</Text>
        </View>
        <Badge label={modeLabel} tone={activeUrl ? 'mint' : 'warning'} />
      </View>

      <Text style={[styles.line, { color: palette.textMuted }]}>
        Supabase: <Text style={{ color: palette.text }}>{maskHost(activeUrl)}</Text>
      </Text>
      <Text style={[styles.line, { color: palette.textMuted }]}>
        Worker:{' '}
        <Text style={{ color: palette.text }}>
          {profile?.workerUrl ? maskHost(profile.workerUrl) : 'não configurado'}
        </Text>
      </Text>

      {profile?.workerUrl ? (
        <AppButton
          label={testingWorker ? 'Testando…' : 'Testar worker'}
          variant="soft"
          compact
          loading={testingWorker}
          onPress={() => void testWorker()}
        />
      ) : null}
      {workerResult ? (
        <ProbeResultBanner result={workerResult} successTitle="Worker OK" failureTitle="Worker inacessível" />
      ) : null}

      <AppButton
        label="Editar / Escanear QR"
        variant="lavender"
        compact
        icon={<HugeiconsIcon icon={Edit02Icon} size={18} color={palette.text} strokeWidth={2.2} />}
        onPress={() => router.push(CONNECT_SERVER_ROUTE as never)}
      />
      {activeUrl ? (
        <AppButton
          label="Desconectar servidor"
          variant="danger"
          compact
          loading={disconnecting}
          icon={<HugeiconsIcon icon={Logout01Icon} size={18} color={palette.dangerText} strokeWidth={2.2} />}
          onPress={confirmDisconnect}
        />
      ) : null}
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  titleText: { fontSize: 16, fontWeight: '800', includeFontPadding: false },
  line: { fontSize: 13, lineHeight: 18, includeFontPadding: false },
});
