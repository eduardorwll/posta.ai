import { Camera01Icon, Delete02Icon, Image01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Image } from 'expo-image';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { MIN_TOUCH_TARGET, Radii } from '@/theme/tokens';

export type GridPhoto = { id: string; uri: string };

type PhotoGridProps = {
  photos: GridPhoto[];
  maxPhotos: number;
  isProcessing?: boolean;
  onAddFromCamera: () => void;
  onAddFromLibrary: () => void;
  onRemove: (id: string) => void;
};

const TILE = 104;

/**
 * Grid de 1 a `maxPhotos` fotos com:
 * - Destaque Botânico Pastel na Foto de Capa (índice 0)
 * - Botão de exclusão posicionado FORA do container com `overflow: 'hidden'`
 *   garantindo área de toque >= 48x48dp no Android sem clipping.
 */
export function PhotoGrid({
  photos,
  maxPhotos,
  isProcessing = false,
  onAddFromCamera,
  onAddFromLibrary,
  onRemove,
}: PhotoGridProps) {
  const { palette } = useAppTheme();
  const canAdd = photos.length < maxPhotos;

  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: palette.text }]}>Fotos do Produto</Text>
        <Text style={[styles.counter, { color: palette.textMuted }]}>
          {photos.length} de {maxPhotos} adicionadas
        </Text>
      </View>

      <View style={styles.grid}>
        {photos.map((photo, index) => {
          const isCover = index === 0;

          return (
            <View key={photo.id} style={styles.tileWrapper}>
              <View
                style={[
                  styles.imageFrame,
                  {
                    borderWidth: isCover ? 2 : 1,
                    borderColor: isCover ? palette.primary : palette.border,
                    backgroundColor: palette.surfaceSubtle,
                  },
                ]}>
                <Image
                  source={{ uri: photo.uri }}
                  contentFit="cover"
                  transition={180}
                  cachePolicy="memory-disk"
                  accessibilityLabel={`Foto ${index + 1}`}
                  style={styles.image}
                />

                {isCover ? (
                  <View style={[styles.coverBadge, { backgroundColor: palette.pastelPeach }]}>
                    <Text style={[styles.coverBadgeText, { color: palette.onPastelPeach }]}>
                      CAPA
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Área clicável >= 48x48dp sem recorte de overflow */}
              <Pressable
                onPress={() => {
                  haptic.warning();
                  onRemove(photo.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Remover foto ${index + 1}`}
                style={styles.deleteHitArea}>
                <View
                  style={[
                    styles.deleteVisual,
                    {
                      backgroundColor: palette.dangerBg,
                      borderColor: palette.dangerText,
                    },
                  ]}>
                  <HugeiconsIcon
                    icon={Delete02Icon}
                    size={15}
                    color={palette.dangerText}
                    strokeWidth={2.2}
                  />
                </View>
              </Pressable>
            </View>
          );
        })}

        {canAdd ? (
          <>
            <AddTile
              label="Câmera"
              icon={Camera01Icon}
              onPress={() => {
                haptic.light();
                onAddFromCamera();
              }}
              disabled={isProcessing}
            />
            <AddTile
              label="Galeria"
              icon={Image01Icon}
              onPress={() => {
                haptic.light();
                onAddFromLibrary();
              }}
              disabled={isProcessing}
            />
          </>
        ) : null}
      </View>

      {isProcessing ? (
        <View style={styles.processingRow}>
          <ActivityIndicator color={palette.primary} size="small" />
          <Text style={[styles.processingText, { color: palette.textMuted }]}>
            Salvando foto na fila segura…
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function AddTile({
  label,
  icon,
  onPress,
  disabled,
}: {
  label: string;
  icon: typeof Camera01Icon;
  onPress: () => void;
  disabled: boolean;
}) {
  const { palette } = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Adicionar foto por ${label}`}
      style={({ pressed }) => [
        styles.addTile,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          opacity: disabled ? 0.5 : pressed ? 0.78 : 1,
        },
      ]}>
      <HugeiconsIcon icon={icon} size={22} color={palette.primary} strokeWidth={1.9} />
      <Text style={[styles.addTileLabel, { color: palette.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    includeFontPadding: false,
  },
  counter: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  tileWrapper: {
    width: TILE,
    height: TILE,
    position: 'relative',
  },
  imageFrame: {
    width: TILE,
    height: TILE,
    borderRadius: Radii.lg,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  coverBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
  },
  coverBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
    includeFontPadding: false,
  },
  deleteHitArea: {
    position: 'absolute',
    top: -10,
    right: -10,
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteVisual: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTile: {
    width: TILE,
    height: TILE,
    borderRadius: Radii.lg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  addTileLabel: {
    fontSize: 12,
    fontWeight: '700',
    includeFontPadding: false,
  },
  processingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  processingText: {
    fontSize: 12,
    includeFontPadding: false,
  },
});
