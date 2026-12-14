import { router } from 'expo-router';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { haptic } from '@/lib/haptics';

/** Ordem canônica das abas principais (fonte única para navegação por swipe). */
export const TAB_ORDER = ['captura', 'produtos', 'configuracao'] as const;
export type MainTabName = (typeof TAB_ORDER)[number];

interface SwipeableTabScreenProps {
  children: React.ReactNode;
  currentTab: MainTabName;
  style?: StyleProp<ViewStyle>;
}

/**
 * Envolve a tela de aba com detecção de gesto de deslize lateral (swipe)
 * para transição rápida entre abas com feedback tátil (haptics).
 */
export function SwipeableTabScreen({ children, currentTab, style }: SwipeableTabScreenProps) {
  const currentIndex = TAB_ORDER.indexOf(currentTab);
  const previousTab = currentIndex > 0 ? `/(tabs)/${TAB_ORDER[currentIndex - 1]}` : null;
  const nextTab =
    currentIndex >= 0 && currentIndex < TAB_ORDER.length - 1
      ? `/(tabs)/${TAB_ORDER[currentIndex + 1]}`
      : null;

  const panGesture = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-30, 30],
    failOffsetY: [-18, 18],
    onDeactivate: (event) => {
      if (event.canceled) return;
      const distanceThreshold = 45;
      const velocityThreshold = 250;

      if (
        (event.translationX < -distanceThreshold || event.velocityX < -velocityThreshold) &&
        nextTab
      ) {
        haptic.selection();
        router.navigate(nextTab as never);
      } else if (
        (event.translationX > distanceThreshold || event.velocityX > velocityThreshold) &&
        previousTab
      ) {
        haptic.selection();
        router.navigate(previousTab as never);
      }
    },
  });

  return (
    <GestureDetector gesture={panGesture}>
      <View style={[styles.container, style]}>{children}</View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
