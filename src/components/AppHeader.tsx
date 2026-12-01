import { Image } from 'expo-image';
import { StyleSheet, Text as RNText, View } from 'react-native';

import { useAppTheme } from '@/constants/theme';

type AppHeaderProps = { subtitle?: string };

/** Cabeçalho das telas principais: isotipo + título "posta.ai". */
export function AppHeader({ subtitle }: AppHeaderProps) {
  const { palette } = useAppTheme();

  return (
    <View style={styles.root}>
      <View style={styles.brandRow}>
        <Image
          source={require('@/assets/images/isotipo.png')}
          contentFit="contain"
          accessibilityLabel="Isotipo posta.ai"
          style={styles.logo}
        />
        <RNText style={[styles.title, { color: palette.text }]}>posta.ai</RNText>
      </View>
      {subtitle ? (
        <RNText style={[styles.subtitle, { color: palette.textMuted }]}>{subtitle}</RNText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logo: {
    width: 44,
    height: 44,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    lineHeight: 34,
    includeFontPadding: false,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    includeFontPadding: false,
  },
});
