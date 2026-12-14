import { RefreshIcon, ShoppingBag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, ErrorBanner, Surface } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';
import {
  cancelDynamicChannelSession,
  fetchChannelsAndWorkerStatus,
  requestDynamicChannelSession,
  type WorkerStatusInfo,
} from '@/data/rpaChannels';
import {
  createDefaultChannelSessions,
  getChannelStatusBadge,
  RPA_CHANNELS,
  type CanalSessaoInfo,
  type CanalVenda,
} from '@/domain/rpaChannels';
import { haptic } from '@/lib/haptics';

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
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [connectingChannel, setConnectingChannel] = useState<CanalVenda | null>(null);
  const [cancellingChannel, setCancellingChannel] = useState<CanalVenda | null>(null);
  const connectSeqRef = useRef(0);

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
    if (connectingChannel !== null || cancellingChannel !== null) return;
    const reqSeq = ++connectSeqRef.current;
    setActionError(null);

    if (!workerStatus.online || !workerStatus.tailscaleUrl) {
      haptic.warning();
      setActionError(
        'Publicador offline. Inicie o serviço no computador (bun run dev:all) para conectar.'
      );
      return;
    }

    if (workerStatus.activeChannels && !workerStatus.activeChannels.includes(canal)) {
      haptic.warning();
      setActionError('Este canal está desativado nas configurações do publicador.');
      return;
    }

    setConnectingChannel(canal);
    try {
      const result = await requestDynamicChannelSession(canal, workerStatus.tailscaleUrl);
      haptic.success();
      if (!result.alreadyAuthenticated) {
        await WebBrowser.openBrowserAsync(result.sessionUrl, {
          showTitle: true,
          toolbarColor: palette.surface,
          controlsColor: palette.text,
          dismissButtonStyle: 'close',
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        });
      }
    } catch (err: unknown) {
      haptic.error();
      if (reqSeq === connectSeqRef.current) {
        setActionError(
          err instanceof Error
            ? err.message
            : 'Não foi possível conectar. Verifique se o computador e o celular estão no Tailscale.'
        );
      }
    } finally {
      setConnectingChannel(null);
      void refreshStatus();
    }
  };

  const handleCancelChannel = async (canal: CanalVenda) => {
    if (connectingChannel !== null || cancellingChannel !== null) return;
    const reqSeq = ++connectSeqRef.current;
    setActionError(null);

    if (!workerStatus.online || !workerStatus.tailscaleUrl) {
      haptic.warning();
      setActionError('Publicador offline para cancelar a sessão.');
      return;
    }

    setCancellingChannel(canal);
    try {
      await cancelDynamicChannelSession(canal, workerStatus.tailscaleUrl);
      haptic.light();
    } catch (err: unknown) {
      haptic.error();
      if (reqSeq === connectSeqRef.current) {
        setActionError(
          err instanceof Error ? err.message : 'Não foi possível cancelar a sessão em andamento.'
        );
      }
    } finally {
      setCancellingChannel(null);
      void refreshStatus();
    }
  };

  const visibleError = actionError || diagnosticError;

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
          <Text style={[styles.title, { color: palette.text }]}>Canais de Venda</Text>
        </View>
        <View style={styles.headerRight}>
          <Badge
            label={workerStatus.online ? 'Online' : 'Offline'}
            tone={workerStatus.online ? 'success' : 'neutral'}
          />
          <Pressable
            onPress={() => {
              haptic.light();
              setActionError(null);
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

      {!workerStatus.online ? (
        <Text style={[styles.sub, { color: palette.textMuted }]}>
          Inicie o publicador no computador para conectar suas contas.
        </Text>
      ) : null}

      {visibleError ? <ErrorBanner message={visibleError} /> : null}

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
          const isAnyBusy = connectingChannel !== null || cancellingChannel !== null;
          const isAwaitingLogin = st === 'aguardando_login';

          return (
            <View
              key={canal.id}
              style={[
                styles.channelRowWrap,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: sessionInfo?.ultimo_erro ? palette.dangerText : palette.border,
                  opacity: isAnyBusy && connectingChannel !== canal.id && cancellingChannel !== canal.id ? 0.6 : 1,
                },
              ]}>
              <Pressable
                onPress={() => void handleConnectChannel(canal.id)}
                disabled={isAnyBusy}
                accessibilityRole="button"
                accessibilityLabel={isAwaitingLogin ? `Reabrir ${canal.nome}` : `Conectar ${canal.nome}`}
                style={styles.channelMainPress}>
                <View style={styles.flexOne}>
                  <Text style={[styles.channelName, { color: palette.text }]}>{canal.nome}</Text>
                  <Text style={[styles.sub, { color: palette.textMuted }]}>
                    {isChannelDisabledOnWorker
                      ? 'Desativado no publicador'
                      : isAwaitingLogin
                        ? 'Toque para reabrir'
                        : st === 'conectado'
                          ? 'Toque para revalidar'
                          : 'Toque para conectar'}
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
                  label={
                    connectingChannel === canal.id
                      ? 'Abrindo…'
                      : cancellingChannel === canal.id
                        ? 'Cancelando…'
                        : badge.label
                  }
                  tone={badge.tone}
                />
              </Pressable>

              {isAwaitingLogin && workerStatus.online ? (
                <Pressable
                  onPress={() => void handleCancelChannel(canal.id)}
                  disabled={isAnyBusy}
                  accessibilityRole="button"
                  accessibilityLabel={`Cancelar conexão ${canal.nome}`}
                  style={[
                    styles.cancelBtn,
                    {
                      backgroundColor: palette.dangerBg,
                      borderColor: palette.dangerText,
                    },
                  ]}>
                  <Text style={[styles.cancelBtnText, { color: palette.dangerText }]}>Cancelar</Text>
                </Pressable>
              ) : null}
            </View>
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
  channelRowWrap: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  channelMainPress: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cancelBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: '700',
    includeFontPadding: false,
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
