import { Image } from 'expo-image';
import React, { useState } from 'react';
import { FlatList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useAppTheme } from '@/constants/theme';
import { MaxContentWidth, Radii } from '@/theme/tokens';

interface PhotoCarouselProps {
  fotos: string[];
}

/**
 * Carrossel responsivo usando `useWindowDimensions()` (sem Dimensions estático),
 * adaptando-se corretamente a rotação de tela, tablets e diferentes larguras.
 */
export function PhotoCarousel({ fotos }: PhotoCarouselProps) {
  const { width } = useWindowDimensions();
  const { palette } = useAppTheme();
  const [activeIndex, setActiveIndex] = useState(0);

  if (fotos.length === 0) return null;

  const slideWidth = Math.min(width, MaxContentWidth);
  const slideHeight = Math.min(300, Math.round(slideWidth * 0.68));

  return (
    <View style={styles.root}>
      <FlatList
        data={fotos}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(uri, index) => `${uri}-${index}`}
        onMomentumScrollEnd={(e) => {
          const next = Math.round(e.nativeEvent.contentOffset.x / slideWidth);
          setActiveIndex(Math.max(0, Math.min(fotos.length - 1, next)));
        }}
        renderItem={({ item, index }) => (
          <View
            style={[
              styles.slide,
              {
                width: slideWidth,
                height: slideHeight,
                backgroundColor: palette.surfaceSubtle,
              },
            ]}>
            <Image
              source={{ uri: item }}
              contentFit="cover"
              transition={180}
              cachePolicy="memory-disk"
              accessibilityLabel={`Foto ${index + 1} do produto`}
              style={styles.image}
            />
            {index === 0 ? (
              <View style={[styles.coverTag, { backgroundColor: palette.pastelPeach }]}>
                <Text style={[styles.coverTagText, { color: palette.onPastelPeach }]}>
                  Foto Principal (Capa)
                </Text>
              </View>
            ) : null}
          </View>
        )}
      />

      {fotos.length > 1 ? (
        <View style={styles.dotsRow}>
          {fotos.map((_, idx) => (
            <View
              key={`dot-${idx}`}
              style={[
                styles.dot,
                {
                  width: activeIndex === idx ? 20 : 6,
                  backgroundColor: activeIndex === idx ? palette.primary : palette.border,
                },
              ]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    marginBottom: 16,
  },
  slide: {
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  coverTag: {
    position: 'absolute',
    top: 12,
    left: 12,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  coverTagText: {
    fontSize: 11,
    fontWeight: '800',
    includeFontPadding: false,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  dot: {
    height: 6,
    borderRadius: 3,
  },
});
