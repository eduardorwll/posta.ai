import { Camera01Icon, Settings01Icon, ShoppingBag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Tabs } from 'expo-router';
import React from 'react';
import { Easing, StyleSheet, useWindowDimensions, View, type ColorValue } from 'react-native';

import { useAppTheme } from '@/constants/theme';
import { useMotionEnabled } from '@/theme/motion';
import { Radii } from '@/theme/tokens';

function TabPillIcon({
  focused,
  icon,
  color,
  size,
  pillBg,
}: {
  focused: boolean;
  icon: typeof Camera01Icon;
  color: ColorValue;
  size: number;
  pillBg: string;
}) {
  return (
    <View style={[styles.pill, focused ? { backgroundColor: pillBg } : null]}>
      <HugeiconsIcon
        icon={icon}
        size={size - 2}
        color={typeof color === 'string' ? color : undefined}
        strokeWidth={focused ? 2.2 : 1.8}
      />
    </View>
  );
}

export default function TabsLayout() {
  const { palette } = useAppTheme();
  const motionEnabled = useMotionEnabled();
  const { width: screenWidth } = useWindowDimensions();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: palette.background },
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.textMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
        },
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: 66,
          paddingBottom: 8,
          paddingTop: 6,
        },
        transitionSpec: {
          animation: 'timing',
          config: {
            duration: motionEnabled ? 220 : 1,
            easing: Easing.out(Easing.cubic),
          },
        },
        sceneStyleInterpolator: ({ current }) => ({
          sceneStyle: motionEnabled
            ? {
                transform: [
                  {
                    translateX: current.progress.interpolate({
                      inputRange: [-1, 0, 1],
                      outputRange: [-screenWidth, 0, screenWidth],
                    }),
                  },
                ],
              }
            : {},
        }),
      }}>
      <Tabs.Screen
        name="captura"
        options={{
          title: 'Capturar',
          tabBarIcon: ({ focused, color, size }) => (
            <TabPillIcon
              focused={focused}
              icon={Camera01Icon}
              color={color}
              size={size}
              pillBg={palette.pastelMint}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="produtos"
        options={{
          title: 'Meus Produtos',
          tabBarIcon: ({ focused, color, size }) => (
            <TabPillIcon
              focused={focused}
              icon={ShoppingBag01Icon}
              color={color}
              size={size}
              pillBg={palette.pastelMint}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="configuracao"
        options={{
          title: 'Configuração',
          tabBarIcon: ({ focused, color, size }) => (
            <TabPillIcon
              focused={focused}
              icon={Settings01Icon}
              color={color}
              size={size}
              pillBg={palette.pastelMint}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
