import {
  AlarmClockIcon,
  Alert02Icon,
  CheckmarkCircle02Icon,
  CloudIcon,
  Loading03Icon,
  SparklesIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { Badge, type BadgeTone } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import { calcularCompetitividadePreco } from '@/domain/pricing';
import { formatBrl } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { animatePressScale, MotionTokens, useMotionEnabled } from '@/theme/motion';
import { Radii } from '@/theme/tokens';
import { CATEGORY_LABELS, CONDITION_LABELS, type Produto } from '@/types/product';

export const formatBRL = formatBrl;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function resolveDomainBadge(status: Produto['status']): {
  label: string;
  tone: BadgeTone;
  icon: typeof AlarmClockIcon;
} {
  switch (status) {
    case 'pendente':
      return { label: 'Pendente', tone: 'warning', icon: AlarmClockIcon };
    case 'processando_ia':
      return { label: 'Gerando IA…', tone: 'lavender', icon: Loading03Icon };
    case 'aguardando_aprovacao':
      return { label: 'Revisar IA', tone: 'lavender', icon: SparklesIcon };
    case 'pronto':
      return { label: 'Pronto', tone: 'success', icon: CheckmarkCircle02Icon };
    case 'publicado':
      return { label: 'Publicado', tone: 'mint', icon: CheckmarkCircle02Icon };
    case 'erro':
    default:
      return { label: 'Erro', tone: 'danger', icon: Alert02Icon };
  }
}

function resolveSyncBadge(produto: Produto): { label: string; tone: BadgeTone } | null {
  if (produto.sync_status === 'sync_error') {
    return { label: 'Erro sync', tone: 'danger' };
  }
  if ((produto.pending_media_count ?? 0) > 0) {
    return { label: 'Aguard. Wi-Fi', tone: 'peach' };
  }
  if (produto.sync_status === 'uploading_media' || produto.sync_status === 'syncing') {
    return { label: 'Enviando…', tone: 'mint' };
  }
  if (produto.sync_status === 'dirty') {
    return { label: 'Offline', tone: 'warning' };
  }
  return null;
}

interface ProductCardProps {
  produto: Produto;
  onPress?: () => void;
}

export const ProductCard = React.memo(function ProductCard({ produto, onPress }: ProductCardProps) {
  const { palette } = useAppTheme();
  const motionEnabled = useMotionEnabled();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const nome = produto.nome?.trim() || 'Produto sem título';
  const statusMeta = resolveDomainBadge(produto.status);
  const syncMeta = resolveSyncBadge(produto);
  const competitiveness = calcularCompetitividadePreco(
    produto.preco_usuario,
    produto.preco_sugerido
  );

  const iconColor =
    statusMeta.tone === 'success'
      ? palette.successText
      : statusMeta.tone === 'warning'
        ? palette.warningText
        : statusMeta.tone === 'danger'
          ? palette.dangerText
          : statusMeta.tone === 'lavender'
            ? palette.onPastelLavender
            : palette.onPastelMint;

  return (
    <AnimatedPressable
      onPress={() => {
        haptic.light();
        onPress?.();
      }}
      onPressIn={() => {
        if (onPress) scale.set(animatePressScale(MotionTokens.pressScale, motionEnabled));
      }}
      onPressOut={() => {
        scale.set(animatePressScale(1, motionEnabled));
      }}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={`Produto: ${nome}, preço ${formatBrl(produto.preco_usuario)}`}
      style={[
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
        },
        animatedStyle,
      ]}>
      <View style={styles.row}>
        <View style={[styles.thumbWrap, { backgroundColor: palette.surfaceSubtle }]}>
          <Image
            source={{ uri: produto.fotos[0] }}
            contentFit="cover"
            transition={180}
            cachePolicy="memory-disk"
            accessibilityLabel={`Foto de ${nome}`}
            style={styles.thumb}
          />
        </View>

        <View style={styles.body}>
          <View style={styles.topSection}>
            <View style={styles.titleRow}>
              <Text numberOfLines={1} style={[styles.title, { color: palette.text }]}>
                {nome}
              </Text>
              <Badge
                label={statusMeta.label}
                tone={statusMeta.tone}
                icon={
                  <HugeiconsIcon
                    icon={statusMeta.icon}
                    size={12}
                    color={iconColor}
                    strokeWidth={2.3}
                  />
                }
              />
            </View>

            <Text numberOfLines={1} style={[styles.subtitle, { color: palette.textMuted }]}>
              {[CONDITION_LABELS[produto.condicao], CATEGORY_LABELS[produto.categoria]]
                .filter(Boolean)
                .join(' • ')}
            </Text>

            {produto.descricao_curta ? (
              <View style={styles.aiPreviewRow}>
                <HugeiconsIcon
                  icon={SparklesIcon}
                  size={12}
                  color={palette.primary}
                  strokeWidth={2}
                />
                <Text numberOfLines={1} style={[styles.aiPreviewText, { color: palette.textMuted }]}>
                  {produto.descricao_curta}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.bottomRow}>
            <Text style={[styles.price, { color: palette.primary }]}>
              {formatBrl(produto.preco_usuario)}
            </Text>

            <View style={styles.footerBadges}>
              {syncMeta ? (
                <Badge
                  label={syncMeta.label}
                  tone={syncMeta.tone}
                  icon={
                    <HugeiconsIcon
                      icon={CloudIcon}
                      size={11}
                      color={
                        syncMeta.tone === 'danger'
                          ? palette.dangerText
                          : syncMeta.tone === 'peach'
                            ? palette.onPastelPeach
                            : palette.warningText
                      }
                      strokeWidth={2.2}
                    />
                  }
                />
              ) : null}

              {!syncMeta && competitiveness ? (
                <Badge
                  label={competitiveness.label}
                  tone={
                    competitiveness.zona === 'super_competitivo'
                      ? 'success'
                      : competitiveness.zona === 'preco_justo'
                        ? 'mint'
                        : 'peach'
                  }
                />
              ) : null}
            </View>
          </View>
        </View>
      </View>
    </AnimatedPressable>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: Radii.xl,
    borderWidth: 1,
    padding: 12,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  thumbWrap: {
    width: 90,
    height: 90,
    borderRadius: Radii.md,
    overflow: 'hidden',
    flexShrink: 0,
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  body: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 6,
  },
  topSection: {
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
    flex: 1,
    includeFontPadding: false,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 16,
    includeFontPadding: false,
  },
  aiPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  aiPreviewText: {
    fontSize: 12,
    flex: 1,
    includeFontPadding: false,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  price: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  footerBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
});
