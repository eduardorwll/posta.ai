import { CheckmarkCircle02Icon, Tag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';

import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { MIN_TOUCH_TARGET, useAppTheme } from '@/constants/theme';
import { calcularCompetitividadePreco, getCompetitivenessTone } from '@/domain/pricing';
import { formatBrl } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { Radii } from '@/theme/tokens';

interface MarketPriceGaugeProps {
  precoUsuario: number;
  precoSugerido?: number;
  precoMedioMercado?: number;
  precoMinimoMercado?: number;
  precoMaximoMercado?: number;
  justificativa?: string;
  onAdoptSuggestedPrice: (price: number) => void;
}

function computePriceFromX(
  x: number,
  width: number,
  minBound: number,
  maxBound: number,
  step: number
): number {
  const ratio = Math.max(0, Math.min(1, x / width));
  const raw = minBound + ratio * (maxBound - minBound);
  const rounded = Math.round(raw / step) * step;
  return Number(Math.max(minBound, Math.min(maxBound, rounded)).toFixed(2));
}

/**
 * Slider interativo de Inteligência de Mercado (`MarketPriceGauge`):
 * Compara e permite ajustar diretamente o preço desejado entre 0.6x e 1.4x
 * do valor sugerido, mantendo adoção em 1 toque.
 */
export function MarketPriceGauge({
  precoUsuario,
  precoSugerido,
  precoMedioMercado,
  precoMinimoMercado,
  precoMaximoMercado,
  justificativa,
  onAdoptSuggestedPrice,
}: MarketPriceGaugeProps) {
  const { isDark, palette } = useAppTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const lastEmittedRef = useRef<number | null>(null);

  const safeSuggested = precoSugerido && precoSugerido > 0 ? precoSugerido : 0;
  const minBound = safeSuggested * 0.6;
  const maxBound = safeSuggested * 1.4;
  const step = safeSuggested >= 100 ? 1 : 0.5;

  const updatePriceFromGesture = useCallback(
    (x: number) => {
      if (trackWidth <= 0 || safeSuggested <= 0) return;
      const nextPrice = computePriceFromX(x, trackWidth, minBound, maxBound, step);
      if (lastEmittedRef.current !== nextPrice) {
        lastEmittedRef.current = nextPrice;
        haptic.selection();
        onAdoptSuggestedPrice(nextPrice);
      }
    },
    [trackWidth, safeSuggested, minBound, maxBound, step, onAdoptSuggestedPrice]
  );

  const panGesture = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-8, 8],
    failOffsetY: [-14, 14],
    onActivate: (event) => {
      lastEmittedRef.current = null;
      updatePriceFromGesture(event.x);
    },
    onUpdate: (event) => {
      updatePriceFromGesture(event.x);
    },
    onDeactivate: () => {
      lastEmittedRef.current = null;
    },
  });

  const tapGesture = useTapGesture({
    runOnJS: true,
    maxDistance: 10,
    onDeactivate: (event) => {
      if (!event.canceled) {
        lastEmittedRef.current = null;
        updatePriceFromGesture(event.x);
      }
    },
  });

  const sliderGesture = useExclusiveGestures(panGesture, tapGesture);

  if (safeSuggested <= 0) {
    return null;
  }

  const comp = calcularCompetitividadePreco(precoUsuario, safeSuggested);
  const badgeTone = getCompetitivenessTone(comp?.zona);

  const clamped = Math.max(
    minBound,
    Math.min(maxBound, Number.isFinite(precoUsuario) ? precoUsuario : safeSuggested)
  );
  const markerPercent = Math.round(((clamped - minBound) / (maxBound - minBound)) * 100);
  const alreadyAdopted = Math.abs(precoUsuario - safeSuggested) < 0.01;

  // Cores distintas de alto contraste para as 3 zonas em Light e Dark (knob >= 3.0:1 em todas)
  const zoneCompetitiveBg = isDark ? '#237355' : '#94DFC0';
  const zoneFairBg = isDark ? '#17533E' : '#56B28F';
  const zoneAboveBg = isDark ? '#9A521D' : '#F7C297';
  const knobBg = isDark ? '#FFFFFF' : '#132A23';

  return (
    <Surface variant="subtle" style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <HugeiconsIcon icon={Tag01Icon} size={18} color={palette.primary} strokeWidth={2.2} />
          <Text style={[styles.title, { color: palette.text }]}>Inteligência de Mercado</Text>
        </View>
        {comp ? <Badge label={comp.label} tone={badgeTone} /> : null}
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metricCol}>
          <Text style={[styles.metricLabel, { color: palette.textMuted }]}>Sugerido</Text>
          <Text style={[styles.metricValue, { color: palette.primary }]}>
            {formatBrl(safeSuggested)}
          </Text>
        </View>

        {precoMedioMercado ? (
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>Média de mercado</Text>
            <Text style={[styles.metricValue, { color: palette.text }]}>
              {formatBrl(precoMedioMercado)}
            </Text>
          </View>
        ) : null}

        {precoMinimoMercado && precoMaximoMercado ? (
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>Faixa</Text>
            <Text style={[styles.metricRange, { color: palette.textMuted }]}>
              {formatBrl(precoMinimoMercado)} – {formatBrl(precoMaximoMercado)}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Slider interativo em 3 zonas com alvo >= 48dp */}
      <GestureDetector gesture={sliderGesture}>
        <View
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Ajustar preço desejado na régua de mercado"
          style={styles.trackWrap}>
          <View style={[styles.track, { borderColor: palette.border }]}>
            <View style={[styles.zone, { flex: 3, backgroundColor: zoneCompetitiveBg }]} />
            <View style={[styles.zone, { flex: 4, backgroundColor: zoneFairBg }]} />
            <View style={[styles.zone, { flex: 3, backgroundColor: zoneAboveBg }]} />
          </View>
          <View
            pointerEvents="none"
            style={[
              styles.marker,
              {
                left: `${markerPercent}%`,
                backgroundColor: knobBg,
                borderColor: palette.primary,
              },
            ]}
          />
        </View>
      </GestureDetector>

      {comp ? (
        <Text style={[styles.hint, { color: palette.textMuted }]}>{comp.hint}</Text>
      ) : null}

      {justificativa ? (
        <Text style={[styles.justification, { color: palette.textMuted }]}>{justificativa}</Text>
      ) : null}

      {!alreadyAdopted ? (
        <AppButton
          label={`Adotar Preço Sugerido (${formatBrl(safeSuggested)})`}
          variant="peach"
          compact
          icon={
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              size={17}
              color={palette.onPastelPeach}
              strokeWidth={2.2}
            />
          }
          onPress={() => {
            haptic.success();
            onAdoptSuggestedPrice(safeSuggested);
          }}
        />
      ) : null}
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '800',
    includeFontPadding: false,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  metricCol: {
    gap: 2,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
  },
  metricValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  metricRange: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  trackWrap: {
    height: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    position: 'relative',
  },
  track: {
    height: 12,
    borderRadius: Radii.pill,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  zone: {
    height: '100%',
  },
  marker: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 3,
    marginLeft: -12,
  },
  hint: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    includeFontPadding: false,
  },
  justification: {
    fontSize: 12,
    lineHeight: 17,
    includeFontPadding: false,
  },
});
