import { CloudIcon, RefreshIcon, SparklesIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppButton, Badge, Surface } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import { Radii } from '@/theme/tokens';

interface AiEnrichmentCardProps {
  isProcessing: boolean;
  alreadyEnriched: boolean;
  isPublished?: boolean;
  pendingMediaCount: number;
  disabled?: boolean;
  onTriggerAi: () => void;
  onForceUploadPhotos?: () => void;
}

export function AiEnrichmentCard({
  isProcessing,
  alreadyEnriched,
  isPublished = false,
  pendingMediaCount,
  disabled = false,
  onTriggerAi,
  onForceUploadPhotos,
}: AiEnrichmentCardProps) {
  const { palette } = useAppTheme();
  const waitingPhotos = pendingMediaCount > 0;

  return (
    <Surface variant={isProcessing ? 'lavender' : 'card'} style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <View
            style={[
              styles.iconPill,
              { backgroundColor: palette.pastelLavender },
            ]}>
            <HugeiconsIcon
              icon={SparklesIcon}
              size={20}
              color={palette.onPastelLavender}
              strokeWidth={2.1}
            />
          </View>
          <View style={styles.titleTexts}>
            <Text
              style={[
                styles.title,
                { color: isProcessing ? palette.onPastelLavender : palette.text },
              ]}>
              Descrição e Preço com IA
            </Text>
          </View>
        </View>

        {alreadyEnriched && !isProcessing ? (
          <Badge label="Gerado" tone="success" />
        ) : null}
      </View>

      {isPublished || waitingPhotos || isProcessing ? (
        <Text
          style={[
            styles.description,
            { color: isProcessing ? palette.onPastelLavender : palette.textMuted },
          ]}>
          {isPublished
            ? 'Anúncio já publicado — regeneração bloqueada.'
            : waitingPhotos
              ? `Envie as ${pendingMediaCount} foto(s) pendente(s) antes de gerar com IA.`
              : 'Analisando fotos e estimando faixa de preço…'}
        </Text>
      ) : null}

      {isPublished ? null : waitingPhotos ? (
        onForceUploadPhotos ? (
          <AppButton
            label="Enviar Fotos Agora"
            variant="peach"
            compact
            disabled={disabled}
            icon={
              <HugeiconsIcon
                icon={CloudIcon}
                size={18}
                color={palette.onPastelPeach}
                strokeWidth={2.2}
              />
            }
            onPress={onForceUploadPhotos}
          />
        ) : null
      ) : (
        <AppButton
          label={
            isProcessing
              ? 'Gerando Anúncio com IA…'
              : alreadyEnriched
                ? 'Regenerar Anúncio e Preço com IA'
                : 'Gerar Anúncio e Preço com IA'
          }
          variant="lavender"
          loading={isProcessing}
          disabled={disabled || isProcessing}
          icon={
            <HugeiconsIcon
              icon={alreadyEnriched ? RefreshIcon : SparklesIcon}
              size={18}
              color={palette.onPastelLavender}
              strokeWidth={2.2}
            />
          }
          onPress={onTriggerAi}
        />
      )}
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
    gap: 10,
  },
  titleBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconPill: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleTexts: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    includeFontPadding: false,
  },
  subtitle: {
    fontSize: 12,
    includeFontPadding: false,
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    includeFontPadding: false,
  },
});
