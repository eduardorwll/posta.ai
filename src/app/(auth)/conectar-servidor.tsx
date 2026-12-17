import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { ServerPairingForm } from '@/components/ServerPairingForm';
import { MaxContentWidth, Spacing, useAppTheme } from '@/constants/theme';
import { useServerProfileStore } from '@/store/useServerProfileStore';

export default function ConectarServidorScreen() {
  const { palette } = useAppTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ pair?: string | string[] }>();
  const profile = useServerProfileStore((s) => s.profile);
  const isConfigured = useServerProfileStore((s) => s.isConfigured);

  const pair = Array.isArray(params.pair) ? params.pair[0] : params.pair;

  function handlePaired(switchedBackend: boolean) {
    if (switchedBackend) {
      router.replace('/(auth)/login' as never);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace('/(auth)/login' as never);
  }

  return (
    <ScrollView
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + Spacing.three, paddingBottom: insets.bottom + Spacing.five },
      ]}
      keyboardShouldPersistTaps="handled">
      <View style={styles.inner}>
        <AppHeader subtitle="Conectar servidor" />
        <Text style={[styles.lead, { color: palette.textMuted }]}>
          O posta.ai usa o seu próprio backend Supabase. Escaneie o QR Code do worker ou informe os
          dados manualmente. Nada é aplicado sem a sua confirmação.
        </Text>
        <ServerPairingForm
          // Remonta o formulário se um novo deep link chegar com a tela já aberta.
          key={pair ?? 'manual'}
          initialPairUri={pair ?? null}
          currentProfile={profile}
          onPaired={handlePaired}
          onCancel={isConfigured ? () => handlePaired(false) : undefined}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: Spacing.three },
  inner: { width: '100%', maxWidth: MaxContentWidth, gap: Spacing.three },
  lead: { fontSize: 14, lineHeight: 20, includeFontPadding: false },
});
