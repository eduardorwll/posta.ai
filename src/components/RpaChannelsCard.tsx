import { RefreshIcon, ShoppingBag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { InAppChannelLoginModal } from '@/components/InAppChannelLoginModal';
import { Badge, ErrorBanner, Surface } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';
import {
  fetchChannelsAndWorkerStatus,
  importDynamicChannelCookies,
  verifyDynamicChannelSession,
} from '@/data/rpaChannels';
import {
  INITIAL_CHANNEL_PANEL_STATE,
  transitionChannelPanelState,
} from '@/domain/channelSessionMachine';
import { isAuthenticatedChannelSession } from '@/domain/channelSpecs';
import {
  getChannelStatusBadge,
  RPA_CHANNELS,
  type CanalVenda,
} from '@/domain/rpaChannels';
import { haptic } from '@/lib/haptics';
import {
  clearChannelCookies,
  getChannelCookies,
  isNativeCookieBridgeAvailable,
} from '../../modules/cookie-bridge/src';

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
  const [state, dispatch] = useReducer(transitionChannelPanelState, INITIAL_CHANNEL_PANEL_STATE);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const statusAbortRef = useRef<AbortController | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);

  const runPassiveStatusCheck = useCallback(async (requestSeq: number) => {
    statusAbortRef.current?.abort();
    const controller = new AbortController();
    statusAbortRef.current = controller;

    try {
      const res = await fetchChannelsAndWorkerStatus(controller.signal);
      if (controller.signal.aborted) return;
      dispatch({
        type: 'STATUS_LOADED',
        requestSeq,
        worker: res.worker,
        sessions: res.sessions,
        diagnosticError: res.diagnosticError,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      dispatch({
        type: 'STATUS_LOAD_FAILED',
        requestSeq,
        error:
          err instanceof Error ? err.message : 'Não foi possível consultar o status dos canais.',
      });
    }
  }, []);

  const triggerRefresh = useCallback(() => {
    const cur = stateRef.current;
    if (cur.phase === 'collecting' || cur.phase === 'verifying_channel') {
      return;
    }
    const nextSeq = cur.requestSeq + 1;
    dispatch({ type: 'REFRESH_REQUESTED' });
    void runPassiveStatusCheck(nextSeq);
  }, [runPassiveStatusCheck]);

  // Verifica passivamente ao focar a aba de Configurações (nunca inicia coleta sozinha)
  useFocusEffect(
    useCallback(() => {
      triggerRefresh();
      return () => {
        statusAbortRef.current?.abort();
      };
    }, [triggerRefresh])
  );

  // Atualiza apenas quando em idle/error (nunca interrompe login/2FA em curso)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const cur = stateRef.current;
      if (cur.phase === 'collecting' || cur.phase === 'verifying_channel') {
        return;
      }
      const nextSeq = cur.requestSeq + 1;
      dispatch({ type: 'APP_FOREGROUND' });
      void runPassiveStatusCheck(nextSeq);
    });
    return () => sub.remove();
  }, [runPassiveStatusCheck]);

  // Preparação do modal: checa suporte nativo e limpa cookies antigos do canal antes de abrir
  useEffect(() => {
    if (state.phase !== 'collecting' || state.subPhase !== 'clearing_jar') {
      return;
    }
    const canal = state.canal;
    let cancelled = false;

    void (async () => {
      if (!isNativeCookieBridgeAvailable()) {
        if (!cancelled) {
          haptic.warning();
          dispatch({
            type: 'COLLECTION_BLOCKED',
            error:
              'A coleta nativa de cookies no celular requer um Development Build (npx expo run:android ou eas build --profile development) em vez do Expo Go.',
          });
        }
        return;
      }
      await clearChannelCookies(canal);
      if (!cancelled) {
        dispatch({ type: 'MODAL_READY' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state]);

  // Envio de cookies para o worker via Tailscale quando `subPhase === 'syncing_to_worker'`
  useEffect(() => {
    if (
      state.phase !== 'collecting' ||
      state.subPhase !== 'syncing_to_worker' ||
      !state.pendingCookies
    ) {
      return;
    }

    const canal = state.canal;
    const cookies = state.pendingCookies;
    const tailscaleUrl = state.worker.tailscaleUrl;
    if (!tailscaleUrl) {
      dispatch({
        type: 'IMPORT_NETWORK_ERROR',
        error: 'Endereço Tailscale do publicador indisponível.',
      });
      return;
    }

    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;

    void (async () => {
      try {
        const outcome = await importDynamicChannelCookies(
          canal,
          cookies,
          tailscaleUrl,
          undefined,
          controller.signal
        );
        if (controller.signal.aborted) return;

        if (outcome.status === 'connected') {
          haptic.success();
          await clearChannelCookies(canal);
          const nextSeq = stateRef.current.requestSeq + 1;
          dispatch({ type: 'IMPORT_SUCCEEDED', validatedAt: new Date().toISOString() });
          void runPassiveStatusCheck(nextSeq);
          return;
        }

        haptic.warning();
        dispatch({
          type: 'IMPORT_VERIFICATION_FAILED',
          error: outcome.error,
        });
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        haptic.error();
        dispatch({
          type: 'IMPORT_NETWORK_ERROR',
          error:
            err instanceof Error
              ? err.message
              : 'Falha ao enviar cookies para o publicador via Tailscale.',
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [state, runPassiveStatusCheck]);

  const extractAndValidateCookies = useCallback(
    async (canal: CanalVenda, url: string, manualTrigger: boolean) => {
      try {
        const cookies = await getChannelCookies(canal);
        if (isAuthenticatedChannelSession(canal, url, cookies)) {
          dispatch({ type: 'COOKIES_CAPTURED', cookies });
          return;
        }
        dispatch({
          type: 'COOKIES_NOT_READY',
          notice: manualTrigger
            ? 'Login ainda não detectado para este canal. Conclua a entrada e tente confirmar novamente.'
            : undefined,
        });
      } catch {
        dispatch({
          type: 'COOKIES_NOT_READY',
          notice: manualTrigger ? 'Não foi possível ler os cookies agora. Tente novamente.' : undefined,
        });
      }
    },
    []
  );

  const handleCandidateAuthUrl = useCallback(
    (url: string) => {
      const cur = stateRef.current;
      if (cur.phase !== 'collecting' || cur.subPhase !== 'awaiting_user_login') return;
      dispatch({ type: 'AUTH_CANDIDATE_DETECTED' });
      void extractAndValidateCookies(cur.canal, url, false);
    },
    [extractAndValidateCookies]
  );

  const handleConfirmLogin = useCallback(
    (url: string) => {
      const cur = stateRef.current;
      if (cur.phase !== 'collecting' || cur.subPhase !== 'awaiting_user_login') return;
      dispatch({ type: 'USER_CONFIRMED_LOGIN' });
      void extractAndValidateCookies(cur.canal, url, true);
    },
    [extractAndValidateCookies]
  );

  const handleChannelPress = async (canal: CanalVenda, mode: 'connect' | 'verify') => {
    const cur = stateRef.current;
    if (cur.phase !== 'idle' && cur.phase !== 'error') return;

    if (!cur.worker.online || !cur.worker.tailscaleUrl) {
      haptic.warning();
      dispatch({
        type: 'COLLECTION_BLOCKED',
        error: 'Publicador offline. Inicie o serviço no computador (bun run dev:all) para conectar.',
      });
      return;
    }

    if (cur.worker.activeChannels && !cur.worker.activeChannels.includes(canal)) {
      haptic.warning();
      dispatch({
        type: 'COLLECTION_BLOCKED',
        error: 'Este canal está desativado nas configurações do publicador.',
      });
      return;
    }

    haptic.light();
    dispatch({ type: 'USER_TAPPED_CHANNEL', canal, mode });

    if (mode === 'verify') {
      try {
        const res = await verifyDynamicChannelSession(canal, cur.worker.tailscaleUrl);
        if (res.authenticated) {
          haptic.success();
        } else {
          haptic.warning();
        }
        dispatch({
          type: 'VERIFY_COMPLETED',
          canal,
          status: res.status,
          error: res.authenticated
            ? null
            : res.status === 'expirado'
              ? 'Sessão expirada no canal. Toque para conectar novamente.'
              : 'Nenhum perfil conectado encontrado no computador.',
        });
      } catch (err: unknown) {
        haptic.error();
        dispatch({
          type: 'VERIFY_COMPLETED',
          canal,
          status: cur.sessions[canal].status,
          error: err instanceof Error ? err.message : 'Falha ao revalidar sessão no computador.',
        });
      }
    }
  };

  const isRefreshing = state.phase === 'checking_status';
  const isBusy = state.phase === 'collecting' || state.phase === 'verifying_channel';
  const visibleError = state.actionError || state.diagnosticError;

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
            label={state.worker.online ? 'Online' : 'Offline'}
            tone={state.worker.online ? 'success' : 'neutral'}
          />
          <Pressable
            onPress={() => {
              haptic.light();
              triggerRefresh();
            }}
            disabled={isRefreshing || isBusy}
            accessibilityRole="button"
            accessibilityLabel="Atualizar status dos canais"
            style={[
              styles.refreshBtn,
              { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
            ]}>
            <HugeiconsIcon
              icon={RefreshIcon}
              size={18}
              color={isRefreshing ? palette.textMuted : palette.text}
              strokeWidth={2.1}
            />
          </Pressable>
        </View>
      </View>

      {!state.worker.online ? (
        <Text style={[styles.sub, { color: palette.textMuted }]}>
          Inicie o publicador no computador para conectar suas contas.
        </Text>
      ) : null}

      {visibleError ? <ErrorBanner message={visibleError} /> : null}

      <View style={styles.channelList}>
        {RPA_CHANNELS.map((canal) => {
          const sessionInfo = state.sessions[canal.id];
          const badge = getChannelStatusBadge(sessionInfo.status);
          const validatedLabel = formatLastValidated(sessionInfo.ultima_validacao_at);
          const isChannelDisabledOnWorker =
            state.worker.online &&
            Array.isArray(state.worker.activeChannels) &&
            !state.worker.activeChannels.includes(canal.id);

          const isThisVerifying =
            state.phase === 'verifying_channel' && state.canal === canal.id;
          const isThisCollecting = state.phase === 'collecting' && state.canal === canal.id;

          return (
            <View
              key={canal.id}
              style={[
                styles.channelRowWrap,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: sessionInfo.ultimo_erro ? palette.dangerText : palette.border,
                  opacity: isBusy && !isThisVerifying && !isThisCollecting ? 0.6 : 1,
                },
              ]}>
              <Pressable
                onPress={() => void handleChannelPress(canal.id, 'connect')}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={
                  sessionInfo.status === 'conectado'
                    ? `Reconectar ${canal.nome}`
                    : `Conectar ${canal.nome}`
                }
                style={styles.channelMainPress}>
                <View style={styles.flexOne}>
                  <Text style={[styles.channelName, { color: palette.text }]}>{canal.nome}</Text>
                  <Text style={[styles.sub, { color: palette.textMuted }]}>
                    {isChannelDisabledOnWorker
                      ? 'Desativado no publicador'
                      : sessionInfo.status === 'conectado'
                        ? 'Toque para trocar conta ou reconectar'
                        : 'Toque para conectar no celular'}
                  </Text>
                  {validatedLabel ? (
                    <Text style={[styles.metaText, { color: palette.textMuted }]}>
                      Validado em {validatedLabel}
                    </Text>
                  ) : null}
                  {sessionInfo.ultimo_erro ? (
                    <Text style={[styles.metaText, { color: palette.dangerText }]}>
                      {sessionInfo.ultimo_erro}
                    </Text>
                  ) : null}
                </View>
                <Badge
                  label={
                    isThisCollecting
                      ? 'Conectando…'
                      : isThisVerifying
                        ? 'Verificando…'
                        : badge.label
                  }
                  tone={badge.tone}
                />
              </Pressable>

              {sessionInfo.status === 'conectado' && state.worker.online ? (
                <Pressable
                  onPress={() => void handleChannelPress(canal.id, 'verify')}
                  disabled={isBusy}
                  accessibilityRole="button"
                  accessibilityLabel={`Verificar sessão ${canal.nome}`}
                  style={[
                    styles.verifyBtn,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.border,
                    },
                  ]}>
                  <Text style={[styles.verifyBtnText, { color: palette.text }]}>Verificar</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>

      <InAppChannelLoginModal
        visible={state.phase === 'collecting'}
        canal={state.phase === 'collecting' ? state.canal : null}
        subPhase={state.phase === 'collecting' ? state.subPhase : 'awaiting_user_login'}
        modalNotice={state.phase === 'collecting' ? state.modalNotice : null}
        onDismiss={() => {
          importAbortRef.current?.abort();
          dispatch({ type: 'MODAL_DISMISSED' });
        }}
        onCandidateAuthUrl={handleCandidateAuthUrl}
        onConfirmLogin={handleConfirmLogin}
        onOAuthBlocked={() =>
          dispatch({
            type: 'OAUTH_BLOCKED_DETECTED',
            notice:
              'Login com Google/Apple não é permitido nesta janela. Entre usando seu e-mail, senha ou código de verificação.',
          })
        }
        onRetrySync={() => dispatch({ type: 'RETRY_IMPORT_TAPPED' })}
        onRetryLogin={() => dispatch({ type: 'RETRY_LOGIN_IN_MODAL' })}
      />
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
  verifyBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyBtnText: {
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
