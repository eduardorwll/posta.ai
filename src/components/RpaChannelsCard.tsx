import { RefreshIcon, ShoppingBag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Surface } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, useAppTheme } from '@/constants/theme';
import {
  createDefaultChannelSessions,
  fetchChannelsAndWorkerStatus,
  getChannelStatusBadge,
  requestDynamicChannelSession,
  RPA_CHANNELS,
  type CanalSessaoInfo,
  type CanalVenda,
  type WorkerStatusInfo,
} from '@/data/rpaChannels';
import { haptic } from '@/lib/haptics';
import { Radii } from '@/theme/tokens';

function formatLastValidated(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RpaChannelsCard() {
  const { palette } = useAppTheme();

  const [workerStatus, setWorkerStatus] = useState<WorkerStatusInfo>({ online: false });
  const [channelSessions, setChannelSessions] = useState<Record<CanalVenda, CanalSessaoInfo>>(
    createDefaultChannelSessions
  );
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [connectingChannel, setConnectingChannel] = useState<CanalVenda | null>(null);

  const refreshStatus = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchChannelsAndWorkerStatus();
      setWorkerStatus(res.worker);
      setChannelSessions(res.sessions);
      setDiagnosticError(res.diagnosticError);
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Atualiza sempre que a aba volta ao foco
  useFocusEffect(
    useCallback(() => {
      void refreshStatus();
    }, [refreshStatus])
  );

  // Atualiza automaticamente ao retornar do navegador externo após concluir login
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshStatus();
      }
    });
    return () => sub.remove();
  }, [refreshStatus]);

  const handleConnectChannel = async (canal: CanalVenda) => {
    if (connectingChannel !== null) return;

    if (!workerStatus.online || !workerStatus.tailscaleUrl) {
      haptic.warning();
      Alert.alert(
        'Publicador Local Offline',
        'Ligue o serviço do publicador RPA no seu computador Linux (via Docker e Tailscale) para abrir o login seguro pelo celular.'
      );
      return;
    }

    if (workerStatus.activeChannels && !workerStatus.activeChannels.includes(canal)) {
      haptic.warning();
      Alert.alert(
        'Canal Desabilitado no Publicador',
        'Este canal opcional está desativado nas configurações do seu publicador local.'
      );
      return;
    }

    setConnectingChannel(canal);
    try {
      const { sessionUrl } = await requestDynamicChannelSession(canal, workerStatus.tailscaleUrl);
      const canOpen = await Linking.canOpenURL(sessionUrl);
      if (!canOpen) {
        throw new Error('Este aparelho não conseguiu abrir o link seguro da sessão.');
      }
      haptic.success();
      await Linking.openURL(sessionUrl);
    } catch (err: unknown) {
      haptic.error();
      Alert.alert(
        'Falha ao Conectar Canal',
        err instanceof Error
          ? err.message
          : 'Verifique se o seu computador está conectado à sua rede privada Tailscale.'
      );
    } finally {
      setConnectingChannel(null);
      void refreshStatus();
    }
  };

  return (
    <Surface variant="card" style={styles.card}>
      <View style={styles.headerBetween}>
        <View style={styles.headerLeft}>
          <HugeiconsIcon
            icon={ShoppingBag01Icon}
            size={20}
            color={palette.primary}
            strokeWidth={2.1}
          />
          <Text style={[styles.title, { color: palette.text }]}>Canais de Venda & Sessões</Text>
        </View>
        <View style={styles.headerRight}>
          <Badge
            label={workerStatus.online ? 'Worker Online' : 'Worker Offline'}
            tone={workerStatus.online ? 'success' : 'neutral'}
          />
          <Pressable
            onPress={() => {
              haptic.light();
              void refreshStatus();
            }}
            disabled={refreshing}
            accessibilityRole="button"
            accessibilityLabel="Atualizar status dos canais"
            style={[
              styles.refreshBtn,
              { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
            ]}>
            <HugeiconsIcon
              icon={RefreshIcon}
              size={18}
              color={refreshing ? palette.textMuted : palette.text}
              strokeWidth={2.1}
            />
          </Pressable>
        </View>
      </View>

      <Text style={[styles.sub, { color: palette.textMuted }]}>
        {workerStatus.online
          ? `Conectado a ${workerStatus.hostname || 'seu computador'} via Tailscale. Nenhum cookie é salvo na nuvem.`
          : 'Inicie o publicador local no seu computador Linux (Docker e Tailscale) para conectar sessões sem enviar cookies para a nuvem.'}
      </Text>

      {diagnosticError ? (
        <View
          style={[
            styles.errorBox,
            { backgroundColor: palette.dangerBg, borderColor: palette.danger },
          ]}>
          <Text style={[styles.errorText, { color: palette.dangerText }]}>{diagnosticError}</Text>
        </View>
      ) : null}

      <View style={styles.channelList}>
        {RPA_CHANNELS.map((canal) => {
          const sessionInfo = channelSessions[canal.id];
          const st = sessionInfo?.status ?? 'desconectado';
          const badge = getChannelStatusBadge(st);
          const validatedLabel = formatLastValidated(sessionInfo?.ultima_validacao_at ?? null);
          const isChannelDisabledOnWorker =
            workerStatus.online &&
            Array.isArray(workerStatus.activeChannels) &&
            !workerStatus.activeChannels.includes(canal.id);
          const isAnyConnecting = connectingChannel !== null;

          return (
            <Pressable
              key={canal.id}
              onPress={() => void handleConnectChannel(canal.id)}
              disabled={isAnyConnecting}
              accessibilityRole="button"
              accessibilityLabel={`Conectar ${canal.nome}`}
              style={[
                styles.channelRow,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: sessionInfo?.ultimo_erro ? palette.danger : palette.border,
                  opacity: isAnyConnecting && connectingChannel !== canal.id ? 0.6 : 1,
                },
              ]}>
              <View style={styles.flexOne}>
                <Text style={[styles.channelName, { color: palette.text }]}>{canal.nome}</Text>
                <Text style={[styles.sub, { color: palette.textMuted }]}>
                  {isChannelDisabledOnWorker
                    ? 'Desabilitado no publicador local'
                    : `${canal.modo} • Toque para ${st === 'conectado' ? 'revalidar' : 'conectar'}`}
                </Text>
                {validatedLabel ? (
                  <Text style={[styles.metaText, { color: palette.textMuted }]}>
                    Validado em {validatedLabel}
                  </Text>
                ) : null}
                {sessionInfo?.ultimo_erro ? (
                  <Text style={[styles.metaText, { color: palette.dangerText }]}>
                    {sessionInfo.ultimo_erro}
                  </Text>
                ) : null}
              </View>
              <Badge
                label={connectingChannel === canal.id ? 'Abrindo…' : badge.label}
                tone={badge.tone}
              />
            </Pressable>
          );
        })}
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    gap: 12,
  },
  headerBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  refreshBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    includeFontPadding: false,
  },
  sub: {
    fontSize: 12,
    lineHeight: 17,
    includeFontPadding: false,
  },
  metaText: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
    includeFontPadding: false,
  },
  errorBox: {
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: 10,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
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
  flexOne: {
    flex: 1,
    gap: 2,
  },
  channelName: {
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
});
