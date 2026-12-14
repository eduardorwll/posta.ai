import '@/lib/cryptoBootstrap';
import { useLinkingURL } from 'expo-linking';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { useAppTheme } from '@/constants/theme';
import { subscribeNetworkSnapshot } from '@/data/networkMonitor';
import type { NetworkSnapshot } from '@/domain/syncPolicy';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import { useThemeStore } from '@/store/useThemeStore';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const { isDark, palette } = useAppTheme();
  const initTheme = useThemeStore((state) => state.initTheme);
  const segments = useSegments();
  const router = useRouter();

  const isInitialized = useAuthStore((state) => state.isInitialized);
  const authPhase = useAuthStore((state) => state.authPhase);
  const session = useAuthStore((state) => state.session);
  const initAuth = useAuthStore((state) => state.initAuth);
  const handleDeepLink = useAuthStore((state) => state.handleDeepLink);
  const linkingUrl = useLinkingURL();

  useEffect(() => {
    void initTheme();
    const cleanupPromise = initAuth();
    return () => {
      void cleanupPromise.then((cleanup) => cleanup?.());
    };
  }, [initTheme, initAuth]);

  // Monitoramento reativo de conectividade (Wi-Fi / 4G / Offline) + foreground resume
  useEffect(() => {
    const isUsableNetwork = (net: NetworkSnapshot) =>
      net.isConnected &&
      net.isInternetReachable &&
      net.transport !== 'none' &&
      !net.isCaptivePortal;

    let prevSnapshot: NetworkSnapshot | null = null;

    const unsubscribeNet = subscribeNetworkSnapshot((snapshot) => {
      const productStore = useProductStore.getState();
      productStore.setNetworkSnapshot(snapshot);

      const previous = prevSnapshot;
      prevSnapshot = snapshot;

      const isUsable = isUsableNetwork(snapshot);
      if (!isUsable) return;

      const shouldTriggerSync =
        previous === null ||
        !isUsableNetwork(previous) ||
        (previous.isMetered && !snapshot.isMetered);

      const authState = useAuthStore.getState();
      if (
        shouldTriggerSync &&
        authState.authPhase === 'authenticated' &&
        authState.session
      ) {
        void productStore.syncNow();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const authState = useAuthStore.getState();
      if (
        nextState === 'active' &&
        authState.authPhase === 'authenticated' &&
        authState.session
      ) {
        void useProductStore.getState().syncNow();
      }
    });

    return () => {
      unsubscribeNet();
      appStateSub.remove();
    };
  }, []);

  useEffect(() => {
    if (linkingUrl) {
      void handleDeepLink(linkingUrl);
    }
  }, [linkingUrl, handleDeepLink]);

  useEffect(() => {
    // Aguarda inicialização e nunca redireciona no meio da purga de `signing_out`
    if (!isInitialized || authPhase === 'signing_out') return;

    SplashScreen.hideAsync().catch(() => {});

    const inAuthGroup = segments[0] === '(auth)';

    if (authPhase === 'password_recovery') {
      if (!inAuthGroup || segments[1] !== 'redefinir-senha') {
        router.replace('/(auth)/redefinir-senha' as never);
      }
      return;
    }

    if (!session && !inAuthGroup) {
      router.replace('/(auth)/login' as never);
    } else if (session && authPhase === 'authenticated' && inAuthGroup) {
      router.replace('/(tabs)/captura' as never);
    }
  }, [isInitialized, authPhase, session, segments, router]);

  const baseTheme = isDark ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: palette.background,
      card: palette.surface,
      border: palette.border,
      primary: palette.primary,
      text: palette.text,
    },
  };

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: palette.background }}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false }} />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
