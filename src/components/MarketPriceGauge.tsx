import { CheckmarkCircle02Icon, Tag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import { calcularCompetitividadePreco } from '@/domain/pricing';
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

/**
 * Etapa 3 — Régua Visual de Inteligência de Mercado (`MarketPriceGauge`):
 * Compara o preço desejado pelo vendedor com o preço sugerido ponderado por condição
 * e oferece adoção em 1 toque com feedback tátil.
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
  const { palette } = useAppTheme();

  if (!precoSugerido || precoSugerido <= 0) {
    return null;
  }

  const comp = calcularCompetitividadePreco(precoUsuario, precoSugerido);
  const badgeTone =
    comp?.zona === 'super_competitivo'
      ? 'success'
      : comp?.zona === 'preco_justo'
        ? 'mint'
        : 'peach';

  // Posição relativa (0% a 100%) do preço do vendedor na régua [0.6x .. 1.4x] do sugerido
  const minBound = precoSugerido * 0.6;
  const maxBound = precoSugerido * 1.4;
  const clamped = Math.max(minBound, Math.min(maxBound, Number.isFinite(precoUsuario) ? precoUsuario : precoSugerido));
  const markerPercent = Math.round(((clamped - minBound) / (maxBound - minBound)) * 100);

  const alreadyAdopted = Math.abs(precoUsuario - precoSugerido) < 0.01;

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
          <Text style={[styles.metricLabel, { color: palette.textMuted }]}>Sugerido (condição)</Text>
          <Text style={[styles.metricValue, { color: palette.primary }]}>
            {formatBrl(precoSugerido)}
          </Text>
        </View>

        {precoMedioMercado ? (
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>Média C2C</Text>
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

      {/* Régua visual em 3 zonas pastel */}
      <View style={styles.trackWrap}>
        <View style={styles.track}>
          <View style={[styles.zone, { flex: 3, backgroundColor: palette.successBg }]} />
          <View style={[styles.zone, { flex: 4, backgroundColor: palette.pastelMint }]} />
          <View style={[styles.zone, { flex: 3, backgroundColor: palette.pastelPeach }]} />
        </View>
        <View
          style={[
            styles.marker,
            {
              left: `${markerPercent}%`,
              backgroundColor: palette.primary,
              borderColor: palette.surface,
            },
          ]}
        />
      </View>

      {comp ? (
        <Text style={[styles.hint, { color: palette.textMuted }]}>{comp.hint}</Text>
      ) : null}

      {justificativa ? (
        <Text style={[styles.justification, { color: palette.textMuted }]}>{justificativa}</Text>
      ) : null}

      {!alreadyAdopted ? (
        <AppButton
          label={`Adotar Preço Sugerido (${formatBrl(precoSugerido)})`}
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
            onAdoptSuggestedPrice(precoSugerido);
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
    height: 18,
    justifyContent: 'center',
    position: 'relative',
  },
  track: {
    height: 10,
    borderRadius: Radii.pill,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  zone: {
    height: '100%',
  },
  marker: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2.5,
    marginLeft: -8,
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
