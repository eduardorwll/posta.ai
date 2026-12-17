import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  LockPasswordIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { AppButton, ErrorBanner } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, Radii, useAppTheme } from '@/constants/theme';
import type { ChannelCollectionSubPhase } from '@/domain/channelSessionMachine';
import {
  CHANNEL_LOGIN_SPECS,
  isAllowedWebViewUrl,
  isOAuthBlockedUrl,
} from '@/domain/channelSpecs';
import { RPA_CHANNELS, type CanalVenda } from '@/domain/rpaChannels';
import { haptic } from '@/lib/haptics';

interface InAppChannelLoginModalProps {
  visible: boolean;
  canal: CanalVenda | null;
  subPhase: ChannelCollectionSubPhase;
  modalNotice: string | null;
  onDismiss: () => void;
  onCandidateAuthUrl: (url: string) => void;
  onConfirmLogin: (currentUrl: string) => void;
  onOAuthBlocked: () => void;
  onRetrySync: () => void;
  onRetryLogin: () => void;
}

function extractSafeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
}

function shouldCheckUrlForAuth(canal: CanalVenda, rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const spec = CHANNEL_LOGIN_SPECS[canal];
    return !spec.blockedAuthPathPattern.test(parsed.pathname.toLowerCase());
  } catch {
    return false;
  }
}

interface ModalBodyProps {
  canal: CanalVenda;
  subPhase: ChannelCollectionSubPhase;
  modalNotice: string | null;
  onDismiss: () => void;
  onCandidateAuthUrl: (url: string) => void;
  onConfirmLogin: (currentUrl: string) => void;
  onOAuthBlocked: () => void;
  onRetrySync: () => void;
  onRetryLogin: () => void;
}

function InAppChannelLoginModalBody({
  canal,
  subPhase,
  modalNotice,
  onDismiss,
  onCandidateAuthUrl,
  onConfirmLogin,
  onOAuthBlocked,
  onRetrySync,
  onRetryLogin,
}: ModalBodyProps) {
  const { palette } = useAppTheme();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView<Record<string, unknown>>>(null);

  const spec = CHANNEL_LOGIN_SPECS[canal];
  const channelLabel = RPA_CHANNELS.find((c) => c.id === canal)?.nome ?? canal;

  const [currentUrl, setCurrentUrl] = useState(spec.loginUrl);
  const [canGoBack, setCanGoBack] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isLoadingPage, setIsLoadingPage] = useState(true);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (subPhase === 'awaiting_user_login' && canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      onDismiss();
      return true;
    });
    return () => sub.remove();
  }, [subPhase, canGoBack, onDismiss]);

  const activeUrl = currentUrl || spec.loginUrl;
  const displayHost = extractSafeHost(activeUrl) || extractSafeHost(spec.loginUrl);
  const showOverlay = subPhase !== 'awaiting_user_login';

  const handleShouldStartLoad = (request: ShouldStartLoadRequest): boolean => {
    const targetUrl = request.url;
    if (isOAuthBlockedUrl(targetUrl)) {
      haptic.warning();
      onOAuthBlocked();
      return false;
    }
    if (!isAllowedWebViewUrl(targetUrl)) {
      return false;
    }
    return true;
  };

  const handleNavigationChange = (navState: WebViewNavigation) => {
    if (navState.url) {
      setCurrentUrl(navState.url);
    }
    setCanGoBack(Boolean(navState.canGoBack));
    setIsLoadingPage(Boolean(navState.loading));

    if (
      !navState.loading &&
      navState.url &&
      subPhase === 'awaiting_user_login' &&
      shouldCheckUrlForAuth(canal, navState.url)
    ) {
      onCandidateAuthUrl(navState.url);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[
        styles.container,
        {
          backgroundColor: palette.background,
          paddingTop: Platform.OS === 'android' ? insets.top : 0,
          paddingBottom: insets.bottom,
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Header compacto estilo popup in-app (Gmail) */}
      <View
        style={[
          styles.header,
          { backgroundColor: palette.surface, borderBottomColor: palette.border },
        ]}>
        <Pressable
          onPress={() => {
            haptic.light();
            onDismiss();
          }}
          accessibilityRole="button"
          accessibilityLabel="Fechar janela de login"
          style={[styles.iconBtn, { backgroundColor: palette.surfaceSubtle }]}>
          <HugeiconsIcon icon={Cancel01Icon} size={20} color={palette.text} strokeWidth={2.2} />
        </Pressable>

        <View style={styles.titleBlock}>
          <Text numberOfLines={1} style={[styles.headerTitle, { color: palette.text }]}>
            Conectar {channelLabel}
          </Text>
          <View style={styles.urlRow}>
            <HugeiconsIcon
              icon={LockPasswordIcon}
              size={12}
              color={palette.primary}
              strokeWidth={2.2}
            />
            <Text numberOfLines={1} style={[styles.urlText, { color: palette.textMuted }]}>
              {displayHost}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={() => {
            haptic.medium();
            onConfirmLogin(activeUrl);
          }}
          disabled={subPhase !== 'awaiting_user_login'}
          accessibilityRole="button"
          accessibilityLabel="Confirmar login concluído"
          style={[
            styles.confirmBtn,
            {
              backgroundColor: palette.pastelMint,
              borderColor: palette.primary,
              opacity: subPhase === 'awaiting_user_login' ? 1 : 0.45,
            },
          ]}>
          <HugeiconsIcon
            icon={CheckmarkCircle02Icon}
            size={16}
            color={palette.onPastelMint}
            strokeWidth={2.2}
          />
          <Text style={[styles.confirmText, { color: palette.onPastelMint }]}>Confirmar</Text>
        </Pressable>
      </View>

      {/* Barra fina de progresso */}
      <View style={[styles.progressTrack, { backgroundColor: palette.surfaceSubtle }]}>
        {isLoadingPage && progress < 1 ? (
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: palette.primary,
                width: `${Math.max(8, Math.round(progress * 100))}%`,
              },
            ]}
          />
        ) : null}
      </View>

      {modalNotice && subPhase === 'awaiting_user_login' ? (
        <View style={styles.noticeWrap}>
          <ErrorBanner message={modalNotice} />
        </View>
      ) : null}

      <View style={styles.webWrap}>
        {Platform.OS !== 'web' && subPhase !== 'clearing_jar' ? (
          <WebView<Record<string, unknown>>
            ref={webViewRef}
            source={{ uri: spec.loginUrl }}
            incognito={false}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            javaScriptEnabled
            domStorageEnabled
            originWhitelist={['https://*']}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onOpenWindow={(event) => {
              const targetUrl = event.nativeEvent?.targetUrl;
              if (targetUrl && isOAuthBlockedUrl(targetUrl)) {
                haptic.warning();
                onOAuthBlocked();
              }
            }}
            onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
            onNavigationStateChange={handleNavigationChange}
            onLoadEnd={(event) => {
              setIsLoadingPage(false);
              const nav = event.nativeEvent;
              if (
                'url' in nav &&
                nav.url &&
                subPhase === 'awaiting_user_login' &&
                shouldCheckUrlForAuth(canal, nav.url)
              ) {
                onCandidateAuthUrl(nav.url);
              }
            }}
            style={styles.webview}
          />
        ) : null}

        {showOverlay ? (
          <View style={[styles.overlay, { backgroundColor: palette.background }]}>
            <View
              style={[
                styles.overlayCard,
                { backgroundColor: palette.surface, borderColor: palette.border },
              ]}>
              {subPhase === 'clearing_jar' ||
              subPhase === 'extracting_cookies' ||
              subPhase === 'syncing_to_worker' ? (
                <>
                  <ActivityIndicator size="large" color={palette.primary} />
                  <Text style={[styles.overlayTitle, { color: palette.text }]}>
                    {subPhase === 'clearing_jar'
                      ? 'Preparando sessão segura…'
                      : subPhase === 'extracting_cookies'
                        ? 'Verificando sessão no celular…'
                        : 'Validando com seu computador…'}
                  </Text>
                  <Text style={[styles.overlayDesc, { color: palette.textMuted }]}>
                    {subPhase === 'syncing_to_worker'
                      ? 'Os cookies estão sendo enviados diretamente para o seu PC via Tailscale.'
                      : 'Aguarde um instante.'}
                  </Text>
                </>
              ) : null}

              {subPhase === 'sync_failed' ? (
                <>
                  <HugeiconsIcon
                    icon={Alert02Icon}
                    size={32}
                    color={palette.dangerText}
                    strokeWidth={2}
                  />
                  <Text style={[styles.overlayTitle, { color: palette.text }]}>
                    Falha ao enviar para o computador
                  </Text>
                  <Text style={[styles.overlayDesc, { color: palette.textMuted }]}>
                    {modalNotice ||
                      'O seu login no celular foi mantido. Confira se o Tailscale e o publicador estão ativos no PC e tente reenviar sem refazer o login.'}
                  </Text>
                  <View style={styles.overlayActions}>
                    <AppButton label="Tentar enviar novamente" onPress={onRetrySync} />
                    <AppButton label="Fechar" variant="soft" onPress={onDismiss} />
                  </View>
                </>
              ) : null}

              {subPhase === 'verification_failed' ? (
                <>
                  <HugeiconsIcon
                    icon={Alert02Icon}
                    size={32}
                    color={palette.warningText}
                    strokeWidth={2}
                  />
                  <Text style={[styles.overlayTitle, { color: palette.text }]}>
                    Sessão não confirmada
                  </Text>
                  <Text style={[styles.overlayDesc, { color: palette.textMuted }]}>
                    {modalNotice ||
                      'O site pediu uma etapa extra no computador. Tente concluir o login novamente na tela do canal.'}
                  </Text>
                  <View style={styles.overlayActions}>
                    <AppButton label="Voltar para o login" onPress={onRetryLogin} />
                    <AppButton label="Fechar" variant="soft" onPress={onDismiss} />
                  </View>
                </>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

export function InAppChannelLoginModal(props: InAppChannelLoginModalProps) {
  const { visible, canal, onDismiss } = props;
  if (!visible || !canal) {
    return null;
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onDismiss}>
      <InAppChannelLoginModalBody key={canal} {...props} canal={canal} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  iconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '800',
    includeFontPadding: false,
  },
  urlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  urlText: {
    fontSize: 12,
    includeFontPadding: false,
  },
  confirmBtn: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  confirmText: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
  progressTrack: {
    height: 3,
    width: '100%',
  },
  progressFill: {
    height: 3,
  },
  noticeWrap: {
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  webWrap: {
    flex: 1,
    position: 'relative',
  },
  webview: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    padding: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  overlayCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  overlayTitle: {
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  overlayDesc: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    includeFontPadding: false,
  },
  overlayActions: {
    width: '100%',
    gap: 8,
    marginTop: 6,
  },
});
