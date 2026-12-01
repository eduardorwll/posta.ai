import { useLinkingURL } from 'expo-linking';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { useAppTheme } from '@/constants/theme';
import { subscribeNetworkSnapshot } from '@/data/networkMonitor';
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
    const unsubscribeNet = subscribeNetworkSnapshot((snapshot) => {
      const productStore = useProductStore.getState();
      productStore.setNetworkSnapshot(snapshot);
      if (snapshot.isConnected && snapshot.isInternetReachable && useAuthStore.getState().session) {
        void productStore.syncNow();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && useAuthStore.getState().session) {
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

    if (!session && !inAuthGroup) {
      router.replace('/(auth)/login' as never);
    } else if (session && inAuthGroup) {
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
