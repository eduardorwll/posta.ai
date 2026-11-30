import { useReducedMotion, withSpring, withTiming } from 'react-native-reanimated';

import { useSettingsStore } from '@/store/useSettingsStore';

export const MotionTokens = {
  pressScale: 0.97,
  pressSpring: {
    damping: 18,
    stiffness: 340,
    mass: 0.6,
  },
  tabSpring: {
    damping: 22,
    stiffness: 260,
    mass: 0.8,
  },
  enterDurationMs: 240,
  staggerStepMs: 40,
  maxStaggerIndex: 5,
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

export function animateTransition(target: number, motionEnabled: boolean) {
  'worklet';
  if (!motionEnabled) return target;
  return withTiming(target, { duration: MotionTokens.enterDurationMs });
}
