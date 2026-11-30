import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  CloudIcon,
  Database01Icon,
  Logout03Icon,
  RefreshIcon,
  Settings01Icon,
  ShoppingBag01Icon,
  SparklesIcon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { SwipeableTabScreen } from '@/components/SwipeableTabScreen';
import { SyncQueueSheet } from '@/components/SyncQueueSheet';
import { AppButton, Badge, Chip, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import {
  fetchChannelsAndWorkerStatus,
  requestDynamicChannelSession,
  type CanalSessaoInfo,
  type CanalVenda,
  type WorkerStatusInfo,
} from '@/data/rpaChannels';
import { testarConexaoApi, type TesteConexaoResult } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { isSupabaseConfigured, supabaseUrl } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useThemeStore, type ThemeMode } from '@/store/useThemeStore';
import { Radii } from '@/theme/tokens';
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

const CANAIS_CONFIG: { id: CanalVenda; nome: string; modo: string }[] = [
  { id: 'mercado_livre', nome: 'Mercado Livre', modo: 'API Oficial OAuth2' },
  { id: 'enjoei', nome: 'Enjoei', modo: 'Sessão Persistente Worker' },
  { id: 'olx', nome: 'OLX', modo: 'Sessão Persistente Worker' },
  { id: 'facebook_marketplace', nome: 'Facebook Marketplace', modo: 'Sessão Persistente Worker' },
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
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatusInfo>({ online: false });
  const [channelSessions, setChannelSessions] = useState<Record<CanalVenda, CanalSessaoInfo> | null>(
    null
  );
  const [connectingChannel, setConnectingChannel] = useState<CanalVenda | null>(null);

  useEffect(() => {
    let active = true;
    fetchChannelsAndWorkerStatus()
      .then((res) => {
        if (!active) return;
        setWorkerStatus(res.worker);
        setChannelSessions(res.sessions);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleConnectChannel = async (canal: CanalVenda) => {
    if (canal === 'mercado_livre') {
      Alert.alert(
        'Mercado Livre (OAuth2)',
        'A integração oficial OAuth2 do Mercado Livre será ativada na Task R23 sem necessidade de cookies/RPA.'
      );
      return;
    }

    if (!workerStatus.tailscaleUrl) {
      Alert.alert(
        'Worker RPA Offline',
        'Inicie `services/rpa-worker` via Docker + `tailscale serve` na sua máquina Linux para abrir o login dinâmico integrado.'
      );
      return;
    }

    setConnectingChannel(canal);
    try {
      const { sessionUrl } = await requestDynamicChannelSession(canal, workerStatus.tailscaleUrl);
      haptic.success();
      await Linking.openURL(sessionUrl);
    } catch (err: unknown) {
      haptic.error();
      Alert.alert(
        'Falha ao Conectar Canal',
        err instanceof Error ? err.message : 'Não foi possível comunicar com o worker via Tailscale.'
      );
    } finally {
      setConnectingChannel(null);
    }
  };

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

  const displayHost = supabaseUrl
    ? supabaseUrl.replace(/^https?:\/\//, '')
    : 'Não configurado (.env)';

  return (
    <SwipeableTabScreen
      previousTab="/(tabs)/produtos"
      style={{ backgroundColor: palette.background }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.root, { backgroundColor: palette.background }]}>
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
          <AppHeader subtitle="Preferências, sincronização offline-first e canais" />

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
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                  Isolamento local SQLite + RLS ativo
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
              Rede atual: {network.isConnected ? network.transport.toUpperCase() : 'OFFLINE'}
              {network.isMetered ? ' (medida)' : ''} • {unsyncedCount} pendência(s) na fila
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
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                Aparência (Botânico Pastel)
              </Text>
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
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                  Desativa springs e transições laterais
                </Text>
              </View>
              <Switch
                value={reduceMotion}
                onValueChange={(val) => {
                  haptic.selection();
                  setReduceMotion(val);
                }}
                trackColor={{ false: palette.border, true: palette.primary }}
                thumbColor={palette.surface}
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
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                Criação de Anúncios & IA
              </Text>
            </View>

            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              Tom de voz enviado ao Gemini 3.5 Flash-Lite:
            </Text>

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
                  Sugestão de Preço de Mercado
                </Text>
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                  Exibir régua C2C e depreciação por condição
                </Text>
              </View>
              <Switch
                value={sugestaoPreco}
                onValueChange={(val) => {
                  haptic.selection();
                  setSugestaoPreco(val);
                }}
                trackColor={{ false: palette.border, true: palette.primary }}
                thumbColor={palette.surface}
              />
            </View>
          </Surface>

          {/* Canais de Venda Integrados & Coleta Dinâmica de Sessão */}
          <Surface variant="card" style={styles.card}>
            <View style={styles.sectionHeaderBetween}>
              <View style={styles.sectionHeader}>
                <HugeiconsIcon
                  icon={ShoppingBag01Icon}
                  size={20}
                  color={palette.primary}
                  strokeWidth={2.1}
                />
                <Text style={[styles.cardTitle, { color: palette.text }]}>
                  Canais de Venda & Sessões
                </Text>
              </View>
              <Badge
                label={workerStatus.online ? 'Worker Online' : 'Worker Offline'}
                tone={workerStatus.online ? 'success' : 'neutral'}
              />
            </View>

            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              {workerStatus.online
                ? `Conectado a ${workerStatus.hostname || 'PC Local'} via Tailscale. Cookies ficam apenas no seu PC.`
                : 'Suba `services/rpa-worker` via Docker + Tailscale para conectar sessões sem armazenar cookies na nuvem.'}
            </Text>

            <View style={styles.channelList}>
              {CANAIS_CONFIG.map((canal) => {
                const sessionInfo = channelSessions?.[canal.id];
                const st = sessionInfo?.status ?? 'desconectado';
                const tone =
                  st === 'conectado'
                    ? 'success'
                    : st === 'expirado'
                      ? 'danger'
                      : st === 'aguardando_login'
                        ? 'warning'
                        : 'lavender';
                const statusLabel =
                  st === 'conectado'
                    ? 'Conectado'
                    : st === 'expirado'
                      ? 'Expirado'
                      : st === 'aguardando_login'
                        ? 'Aguardando…'
                        : 'Desconectado';

                return (
                  <Pressable
                    key={canal.id}
                    onPress={() => void handleConnectChannel(canal.id)}
                    disabled={connectingChannel === canal.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Conectar ${canal.nome}`}
                    style={[
                      styles.channelRow,
                      { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
                    ]}>
                    <View style={styles.flexOne}>
                      <Text style={[styles.channelName, { color: palette.text }]}>{canal.nome}</Text>
                      <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                        {canal.modo} • Toque para {st === 'conectado' ? 'revalidar' : 'conectar'}
                      </Text>
                    </View>
                    <Badge
                      label={connectingChannel === canal.id ? 'Abrindo…' : statusLabel}
                      tone={tone}
                    />
                  </Pressable>
                );
              })}
            </View>
          </Surface>

          {/* Diagnóstico Supabase Cloud */}
          <Surface variant="card" style={styles.card}>
            <View style={styles.sectionHeaderBetween}>
              <View style={styles.sectionHeader}>
                <HugeiconsIcon
                  icon={Database01Icon}
                  size={20}
                  color={palette.primary}
                  strokeWidth={2.1}
                />
                <Text style={[styles.cardTitle, { color: palette.text }]}>Supabase Cloud</Text>
              </View>
              <Badge
                label={isSupabaseConfigured ? 'Configurado' : 'Pendente'}
                tone={isSupabaseConfigured ? 'success' : 'warning'}
              />
            </View>

            <View
              style={[
                styles.endpointBox,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
              ]}>
              <Text style={[styles.endpointLabel, { color: palette.textMuted }]}>Endpoint Ativo</Text>
              <Text style={[styles.endpointValue, { color: palette.text }]} selectable>
                {displayHost}
              </Text>
            </View>

            <AppButton
              label={testing ? 'Testando Conexão…' : 'Testar Conexão Cloud'}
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

            {testResult ? (
              <View
                style={[
                  styles.probeBox,
                  {
                    backgroundColor: testResult.success ? palette.successBg : palette.dangerBg,
                    borderColor: testResult.success ? palette.successText : palette.dangerText,
                  },
                ]}>
                <View style={styles.probeHeader}>
                  <HugeiconsIcon
                    icon={testResult.success ? CheckmarkCircle02Icon : Alert02Icon}
                    size={16}
                    color={testResult.success ? palette.successText : palette.dangerText}
                    strokeWidth={2.2}
                  />
                  <Text
                    style={[
                      styles.probeTitle,
                      { color: testResult.success ? palette.successText : palette.dangerText },
                    ]}>
                    {testResult.success ? 'Conexão Estabelecida' : 'Falha na Conexão'} (
                    {testResult.latencyMs} ms)
                  </Text>
                </View>
                <Text
                  style={[
                    styles.probeMsg,
                    { color: testResult.success ? palette.successText : palette.dangerText },
                  ]}>
                  {testResult.message}
                </Text>
              </View>
            ) : null}
          </Surface>

          <Text style={[styles.versionFooter, { color: palette.textMuted }]}>
            posta.ai v2.0 • Expo Limpo + SQLite WAL + Botânico Pastel
          </Text>
        </ScrollView>

        <SyncQueueSheet visible={isQueueOpen} onClose={() => setIsQueueOpen(false)} />
      </KeyboardAvoidingView>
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
  channelList: {
    gap: 8,
  },
  channelRow: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  channelName: {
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
