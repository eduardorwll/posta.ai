import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  CloudIcon,
  Database01Icon,
  Logout03Icon,
  RefreshIcon,
  Settings01Icon,
  SparklesIcon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { RpaChannelsCard } from '@/components/RpaChannelsCard';
import { SwipeableTabScreen } from '@/components/SwipeableTabScreen';
import { SyncQueueSheet } from '@/components/SyncQueueSheet';
import { AppButton, AppSwitch, Badge, Chip, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { formatNetworkStatus } from '@/domain/syncPolicy';
import { haptic } from '@/lib/haptics';
import {
  isSupabaseConfigured,
  supabaseUrl,
  testarConexaoApi,
  verificarChaveGemini,
  type TesteConexaoResult,
} from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useThemeStore, type ThemeMode } from '@/store/useThemeStore';
import {
  NETWORK_POLICY_LABELS,
  type AiVoiceTone,
  type NetworkPolicy,
} from '@/types/product';

const THEME_OPTIONS: { label: string; value: ThemeMode }[] = [
  { label: 'Claro', value: 'light' },
  { label: 'Escuro', value: 'dark' },
  { label: 'Automático', value: 'system' },
];

const VOICE_TONES: AiVoiceTone[] = ['Direto', 'Brechó', 'Detalhado'];

const NETWORK_POLICIES: NetworkPolicy[] = [
  'hybrid',
  'wifi_only',
  'wifi_and_cellular',
  'manual',
];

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

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TesteConexaoResult | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<TesteConexaoResult | null>(null);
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

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const result = await testarConexaoApi();
    setTestResult(result);
    setTesting(false);
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestResult(null);
    const result = await verificarChaveGemini();
    setAiTestResult(result);
    setTestingAi(false);
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
    }
  };

  const displayHost = supabaseUrl
    ? supabaseUrl.replace(/^https?:\/\//, '')
    : 'Não configurado (.env)';

  const renderProbeResult = (
    result: TesteConexaoResult,
    successTitle: string,
    failureTitle: string
  ) => {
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
  };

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

          {/* Sincronização & Política de Rede (Wi-Fi / Dados Móveis) */}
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
                      setNetworkPolicy(policy);
                      void syncNow();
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
              onPress={() => setIsQueueOpen(true)}
            />
          </Surface>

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

          {/* Criação de Anúncios & IA (Persistido em useSettingsStore) */}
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

            {aiTestResult
              ? renderProbeResult(aiTestResult, 'IA Operacional', 'Falha na Chave Gemini')
              : null}
          </Surface>

          {/* Canais de Venda Integrados & Coleta Dinâmica de Sessão */}
          <RpaChannelsCard />

          {/* Conexão com a Nuvem */}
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
                label={isSupabaseConfigured ? 'Configurado' : 'Pendente'}
                tone={isSupabaseConfigured ? 'success' : 'warning'}
              />
            </View>

            {!isSupabaseConfigured ? (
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
              onPress={handleTest}
            />

            {testResult
              ? renderProbeResult(testResult, 'Conexão Estabelecida', 'Falha na Conexão')
              : null}
          </Surface>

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
  endpointBox: {
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  endpointLabel: {
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
  },
  endpointValue: {
    fontSize: 12,
    fontWeight: '700',
    includeFontPadding: false,
  },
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
  versionFooter: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    marginVertical: 4,
    includeFontPadding: false,
  },
});
