import {
  ArrowLeft01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useRouter } from 'expo-router';
import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AiEnrichmentCard } from '@/components/AiEnrichmentCard';
import { ChipSelector } from '@/components/ChipSelector';
import { MarketPriceGauge } from '@/components/MarketPriceGauge';
import { PhotoCarousel } from '@/components/PhotoCarousel';
import { AppButton, AppInput, ErrorBanner, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import { useProductEditor } from '@/hooks/useProductEditor';
import { haptic } from '@/lib/haptics';
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  type Produto,
} from '@/types/product';

interface ProductEditFormProps {
  produto: Produto;
}

export function ProductEditForm({ produto }: ProductEditFormProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();
  const editor = useProductEditor(produto);

  const jaTemIa = Boolean(produto.descricao_curta || produto.descricao_longa);
  const podeAprovar = produto.status === 'aguardando_aprovacao';
  const isPublished = produto.status === 'publicado';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: palette.background }]}>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + Spacing.two,
            backgroundColor: palette.surface,
            borderBottomColor: palette.border,
          },
        ]}>
        <Pressable
          onPress={() => {
            haptic.light();
            router.back();
          }}
          accessibilityRole="button"
          accessibilityLabel="Voltar ao catálogo"
          style={[styles.headerBtn, { backgroundColor: palette.surfaceSubtle }]}>
          <HugeiconsIcon icon={ArrowLeft01Icon} size={20} color={palette.text} strokeWidth={2.2} />
        </Pressable>

        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: palette.text }]}>Editar Produto</Text>
          <Text style={[styles.headerSub, { color: palette.textMuted }]}>
            {jaTemIa ? 'Enriquecido com IA' : 'Edição manual e IA'}
          </Text>
        </View>

        <Pressable
          onPress={editor.handleExcluir}
          disabled={editor.isBusy}
          accessibilityRole="button"
          accessibilityLabel="Excluir produto"
          style={[
            styles.headerBtn,
            { backgroundColor: palette.dangerBg, opacity: editor.isBusy ? 0.5 : 1 },
          ]}>
          <HugeiconsIcon
            icon={Delete02Icon}
            size={20}
            color={palette.dangerText}
            strokeWidth={2.2}
          />
        </Pressable>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + Spacing.five },
        ]}
        showsVerticalScrollIndicator={false}>
        <PhotoCarousel fotos={produto.fotos} />

        <View style={styles.body}>
          <AiEnrichmentCard
            isProcessing={editor.isProcessandoIa}
            alreadyEnriched={jaTemIa}
            isPublished={isPublished}
            pendingMediaCount={produto.pending_media_count ?? 0}
            disabled={editor.isBusy}
            onTriggerAi={editor.handleAcionarIa}
            onForceUploadPhotos={editor.handleForceUploadPhotos}
          />

          {editor.aiFeedback ? <ErrorBanner message={editor.aiFeedback} /> : null}

          <MarketPriceGauge
            precoUsuario={editor.precoValor}
            precoSugerido={produto.preco_sugerido}
            precoMedioMercado={produto.preco_medio_mercado}
            precoMinimoMercado={produto.preco_minimo_mercado}
            precoMaximoMercado={produto.preco_maximo_mercado}
            justificativa={produto.justificativa_preco}
            onAdoptSuggestedPrice={(suggested) => editor.setPreco(String(suggested))}
          />

          <Surface variant="card" style={styles.formCard}>
            <AppInput
              label="Título do Produto"
              required
              value={editor.nome}
              onChangeText={editor.setNome}
              placeholder="Ex.: Teclado Mecânico RGB Wireless"
              error={editor.submitted ? editor.validation.errors.nome : null}
            />

            <AppInput
              label="Preço Desejado (R$)"
              required
              value={editor.preco}
              onChangeText={editor.setPreco}
              placeholder="0,00"
              keyboardType="decimal-pad"
              error={editor.submitted ? editor.validation.errors.preco : null}
            />

            <View style={styles.group}>
              <Text style={[styles.label, { color: palette.text }]}>Condição do Item</Text>
              <ChipSelector
                options={CONDITION_LABELS}
                value={editor.condicao}
                onChange={editor.setCondicao}
              />
            </View>

            <View style={styles.group}>
              <Text style={[styles.label, { color: palette.text }]}>Categoria</Text>
              <ChipSelector
                options={CATEGORY_LABELS}
                value={editor.categoria}
                onChange={editor.setCategoria}
              />
            </View>

            <AppInput
              label="Observações Originais"
              value={editor.observacoes}
              onChangeText={editor.setObservacoes}
              placeholder="Detalhes sobre defeitos, tempo de uso, acessórios…"
              multiline
            />

            <AppInput
              label="Descrição Curta (Gancho de Venda)"
              value={editor.descricaoCurta}
              onChangeText={editor.setDescricaoCurta}
              placeholder="Resumo chamativo para prévia de busca…"
              multiline
            />

            <AppInput
              label="Descrição Completa para Marketplaces"
              value={editor.descricaoLonga}
              onChangeText={editor.setDescricaoLonga}
              placeholder="Texto rico com especificações e apelo comercial…"
              multiline
            />
          </Surface>

          <View style={styles.actions}>
            {podeAprovar ? (
              <AppButton
                label={editor.isApproving ? 'Aprovando Anúncio…' : 'Aprovar para Publicação'}
                variant="peach"
                loading={editor.isApproving}
                disabled={editor.isBusy}
                icon={
                  <HugeiconsIcon
                    icon={CheckmarkCircle02Icon}
                    size={20}
                    color={palette.onPastelPeach}
                    strokeWidth={2.2}
                  />
                }
                onPress={editor.handleAprovar}
              />
            ) : null}

            <AppButton
              label={editor.isSaving ? 'Salvando Alterações…' : 'Salvar Alterações'}
              variant="primary"
              loading={editor.isSaving}
              disabled={editor.isBusy}
              icon={
                <HugeiconsIcon
                  icon={CheckmarkCircle02Icon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={editor.handleSalvar}
            />

            <AppButton
              label={editor.isDeleting ? 'Excluindo Produto…' : 'Excluir Este Anúncio'}
              variant="danger"
              loading={editor.isDeleting}
              disabled={editor.isBusy}
              icon={
                <HugeiconsIcon
                  icon={Delete02Icon}
                  size={18}
                  color={palette.dangerText}
                  strokeWidth={2.2}
                />
              }
              onPress={editor.handleExcluir}
            />
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 12,
  },
  headerBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    includeFontPadding: false,
  },
  headerSub: {
    fontSize: 12,
    fontWeight: '500',
    includeFontPadding: false,
  },
  scroll: {
    gap: Spacing.three,
  },
  body: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    gap: Spacing.three,
  },
  formCard: {
    padding: 16,
    gap: 16,
  },
  group: {
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
  actions: {
    gap: 10,
    marginTop: 4,
  },
});
