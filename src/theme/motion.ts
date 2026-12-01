import {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { useSettingsStore } from '@/store/useSettingsStore';

export const MotionTokens = {
  pressScale: 0.97,
  pressSpring: {
    damping: 18,
    stiffness: 340,
    mass: 0.6,
  },
} as const;

/**
 * Respeita tanto a acessibilidade do sistema operacional (`useReducedMotion`)
 * quanto a preferência manual do usuário em Configurações (`reduceMotion`).
 */
export function useMotionEnabled(): boolean {
  const osReduced = useReducedMotion();
  const userReduced = useSettingsStore((s) => s.reduceMotion);
  return !osReduced && !userReduced;
}

export function animatePressScale(target: number, motionEnabled: boolean) {
  'worklet';
  if (!motionEnabled) return target;
  return withSpring(target, MotionTokens.pressSpring);
}

/**
 * Hook único de feedback elástico de toque (60/120 FPS sem layout shift).
 * Substitui as cópias manuais em AppButton, Chip e ProductCard.
 */
export function usePressScale(disabled = false) {
  const motionEnabled = useMotionEnabled();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return {
    animatedStyle,
    onPressIn: () => {
      if (!disabled) {
        scale.set(animatePressScale(MotionTokens.pressScale, motionEnabled));
      }
    },
    onPressOut: () => {
      scale.set(animatePressScale(1, motionEnabled));
    },
  };
}
