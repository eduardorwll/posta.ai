import {
  Logout03Icon,
  Settings01Icon,
  SparklesIcon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React, { useReducer, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { RpaChannelsCard } from '@/components/RpaChannelsCard';
import { ServerConnectionCard } from '@/components/settings/ServerConnectionCard';
import { CloudDiagnosticsCard } from '@/components/settings/CloudDiagnosticsCard';
import { NetworkPolicyCard } from '@/components/settings/NetworkPolicyCard';
import { ProbeResultBanner } from '@/components/settings/ProbeResultBanner';
import { SwipeableTabScreen } from '@/components/SwipeableTabScreen';
import { SyncQueueSheet } from '@/components/SyncQueueSheet';
import { AppButton, AppSwitch, Badge, Chip, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import {
  getActiveSupabaseUrl,
  isSupabaseConfigured,
  testarConexaoApi,
  verificarChaveGemini,
  type TesteConexaoResult,
} from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import { useServerProfileStore } from '@/store/useServerProfileStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useThemeStore, type ThemeMode } from '@/store/useThemeStore';
import { createInitialProbeState, transitionProbeState } from '@/domain/probeMachine';
import type { AiVoiceTone, NetworkPolicy } from '@/types/product';

const THEME_OPTIONS: { label: string; value: ThemeMode }[] = [
  { label: 'Claro', value: 'light' },
  { label: 'Escuro', value: 'dark' },
  { label: 'Automático', value: 'system' },
];

const VOICE_TONES: AiVoiceTone[] = ['Direto', 'Brechó', 'Detalhado'];

export default function ConfiguracaoScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const { themeMode, setThemeMode } = useThemeStore();
  const {
    networkPolicy,
    reduceMotion,
    tomVoz,
    sugestaoPreco,
    setNetworkPolicy,
    setReduceMotion,
    setTomVoz,
    setSugestaoPreco,
  } = useSettingsStore();

  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const getPendingUnsyncedCount = useAuthStore((s) => s.getPendingUnsyncedCount);
  const isAuthLoading = useAuthStore((s) => s.isLoading);

  const unsyncedCount = useProductStore((s) => s.unsyncedCount);
  const network = useProductStore((s) => s.networkSnapshot);
  const syncNow = useProductStore((s) => s.syncNow);

  const [cloudProbe, dispatchCloudProbe] = useReducer(
    transitionProbeState<TesteConexaoResult>,
    undefined,
    createInitialProbeState
  );
  const [aiProbe, dispatchAiProbe] = useReducer(
    transitionProbeState<TesteConexaoResult>,
    undefined,
    createInitialProbeState
  );
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  const handleLogout = async () => {
    haptic.warning();
    const pending = await getPendingUnsyncedCount();
    const warningMsg =
      pending > 0
        ? `Atenção: você possui ${pending} item(ns)/foto(s) ainda não sincronizados no SQLite local. Ao encerrar a sessão, esses dados locais serão apagados por segurança.`
        : 'Deseja realmente sair da sua conta de vendedor? Todos os dados locais serão limpos.';

    Alert.alert('Encerrar Sessão', warningMsg, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: pending > 0 ? 'Sair e Apagar Pendências' : 'Sair da Conta',
        style: 'destructive',
        onPress: async () => {
          haptic.light();
          await signOut();
        },
      },
    ]);
  };

  const handleSelectPolicy = (policy: NetworkPolicy) => {
    setNetworkPolicy(policy);
    void syncNow();
  };

  const handleTest = async () => {
    if (cloudProbe.phase === 'running') return;
    const reqSeq = cloudProbe.requestSeq + 1;
    dispatchCloudProbe({ type: 'START' });
    const result = await testarConexaoApi();
    dispatchCloudProbe({
      type: 'RESOLVED',
      requestSeq: reqSeq,
      ok: result.success,
      result,
    });
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
    }
  };

  const handleTestAi = async () => {
    if (aiProbe.phase === 'running') return;
    const reqSeq = aiProbe.requestSeq + 1;
    dispatchAiProbe({ type: 'START' });
    const result = await verificarChaveGemini();
    dispatchAiProbe({
      type: 'RESOLVED',
      requestSeq: reqSeq,
      ok: result.success,
      result,
    });
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
    }
  };

  const testing = cloudProbe.phase === 'running';
  const testResult =
    cloudProbe.phase === 'succeeded' || cloudProbe.phase === 'failed' ? cloudProbe.result : null;
  const testingAi = aiProbe.phase === 'running';
  const aiTestResult =
    aiProbe.phase === 'succeeded' || aiProbe.phase === 'failed' ? aiProbe.result : null;

  // Assina o perfil para re-renderizar quando o servidor for trocado.
  useServerProfileStore((state) => state.profile);
  const supabaseUrl = getActiveSupabaseUrl();
  const displayHost = supabaseUrl
    ? supabaseUrl.replace(/^https?:\/\//, '')
    : 'Nenhum servidor conectado';

  return (
    <SwipeableTabScreen currentTab="configuracao" style={{ backgroundColor: palette.background }}>
      <View style={[styles.root, { backgroundColor: palette.background }]}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: insets.top + Spacing.three,
              paddingBottom: insets.bottom + Spacing.five,
            },
          ]}
          showsVerticalScrollIndicator={false}>
          <AppHeader />

          {/* Perfil do Vendedor */}
          <Surface variant="card" style={styles.card}>
            <View style={styles.profileRow}>
              <View style={[styles.avatar, { backgroundColor: palette.pastelMint }]}>
                <HugeiconsIcon
                  icon={UserIcon}
                  size={20}
                  color={palette.onPastelMint}
                  strokeWidth={2.2}
                />
              </View>
              <View style={styles.flexOne}>
                <Text numberOfLines={1} style={[styles.cardTitle, { color: palette.text }]}>
                  {user?.email || 'Vendedor Conectado'}
                </Text>
              </View>
              <Badge label="Ativo" tone="success" />
            </View>

            <AppButton
              label="Encerrar Sessão"
              variant="danger"
              compact
              loading={isAuthLoading}
              icon={
                <HugeiconsIcon
                  icon={Logout03Icon}
                  size={18}
                  color={palette.dangerText}
                  strokeWidth={2.2}
                />
              }
              onPress={handleLogout}
            />
          </Surface>

          <NetworkPolicyCard
            networkPolicy={networkPolicy}
            network={network}
            unsyncedCount={unsyncedCount}
            onSelectPolicy={handleSelectPolicy}
            onOpenQueueSheet={() => setIsQueueOpen(true)}
          />

          {/* Aparência & Acessibilidade */}
          <Surface variant="card" style={styles.card}>
            <View style={styles.sectionHeader}>
              <HugeiconsIcon
                icon={Settings01Icon}
                size={20}
                color={palette.primary}
                strokeWidth={2.1}
              />
              <Text style={[styles.cardTitle, { color: palette.text }]}>Aparência</Text>
            </View>

            <View style={styles.chipRow}>
              {THEME_OPTIONS.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  selected={themeMode === opt.value}
                  onPress={() => void setThemeMode(opt.value)}
                />
              ))}
            </View>

            <View style={[styles.switchRow, { borderTopColor: palette.borderSubtle }]}>
              <View style={styles.flexOne}>
                <Text style={[styles.switchTitle, { color: palette.text }]}>
                  Reduzir Animações
                </Text>
              </View>
              <AppSwitch
                value={reduceMotion}
                onValueChange={setReduceMotion}
                accessibilityLabel="Reduzir Animações"
              />
            </View>
          </Surface>

          {/* Criação de Anúncios & IA */}
          <Surface variant="card" style={styles.card}>
            <View style={styles.sectionHeader}>
              <HugeiconsIcon
                icon={SparklesIcon}
                size={20}
                color={palette.primary}
                strokeWidth={2.1}
              />
              <Text style={[styles.cardTitle, { color: palette.text }]}>Anúncios & IA</Text>
            </View>

            <Text style={[styles.cardSub, { color: palette.textMuted }]}>Tom dos anúncios:</Text>

            <View style={styles.chipRow}>
              {VOICE_TONES.map((tom) => (
                <Chip
                  key={tom}
                  label={tom}
                  selected={tomVoz === tom}
                  onPress={() => setTomVoz(tom)}
                />
              ))}
            </View>

            <View style={[styles.switchRow, { borderTopColor: palette.borderSubtle }]}>
              <View style={styles.flexOne}>
                <Text style={[styles.switchTitle, { color: palette.text }]}>
                  Sugestão de Preço
                </Text>
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                  Mostrar faixa recomendada por condição
                </Text>
              </View>
              <AppSwitch
                value={sugestaoPreco}
                onValueChange={setSugestaoPreco}
                accessibilityLabel="Sugestão de Preço"
              />
            </View>

            <AppButton
              label={testingAi ? 'Verificando IA…' : 'Testar IA'}
              variant="lavender"
              compact
              loading={testingAi}
              icon={
                <HugeiconsIcon
                  icon={SparklesIcon}
                  size={18}
                  color={palette.onPastelLavender}
                  strokeWidth={2.2}
                />
              }
              onPress={handleTestAi}
            />

            {aiTestResult ? (
              <ProbeResultBanner
                result={aiTestResult}
                successTitle="IA Operacional"
                failureTitle="Falha na Chave Gemini"
              />
            ) : null}
          </Surface>

          <ServerConnectionCard />

          <RpaChannelsCard />

          <CloudDiagnosticsCard
            isConfigured={isSupabaseConfigured()}
            displayHost={displayHost}
            testing={testing}
            testResult={testResult}
            onTestConnection={handleTest}
          />

          <Text style={[styles.versionFooter, { color: palette.textMuted }]}>posta.ai v2.0</Text>
        </ScrollView>

        <SyncQueueSheet visible={isQueueOpen} onClose={() => setIsQueueOpen(false)} />
      </View>
    </SwipeableTabScreen>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: Spacing.three,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    gap: Spacing.three,
  },
  card: {
    gap: 12,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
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
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 12,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
  versionFooter: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    marginVertical: 4,
    includeFontPadding: false,
  },
});
