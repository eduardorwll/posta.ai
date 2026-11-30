import {
  ArrowLeft01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  ShoppingBag01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { AppButton, AppInput, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import { getCatalogSyncService } from '@/data/catalogService';
import { parsePrice, validateProductInput } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  type ProductCategory,
  type ProductCondition,
  type Produto,
} from '@/types/product';

export default function ProdutoDetalheScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const userId = useAuthStore((s) => s.user?.id);
  const produtos = useProductStore((s) => s.produtos);
  const atualizarProduto = useProductStore((s) => s.atualizarProduto);
  const aprovarProduto = useProductStore((s) => s.aprovarProduto);
  const removerProduto = useProductStore((s) => s.removerProduto);
  const enriquecerProduto = useProductStore((s) => s.enriquecerProduto);
  const syncNow = useProductStore((s) => s.syncNow);

  const storeProduto = produtos.find((p) => p.id === id);
  const [localProduto, setLocalProduto] = useState<Produto | null>(storeProduto || null);
  const [isLoadingDirect, setIsLoadingDirect] = useState(!storeProduto);

  const [nome, setNome] = useState(storeProduto?.nome || '');
  const [preco, setPreco] = useState(
    storeProduto?.preco_usuario ? String(storeProduto.preco_usuario) : ''
  );
  const [condicao, setCondicao] = useState<ProductCondition>(
    storeProduto?.condicao || 'como_novo'
  );
  const [categoria, setCategoria] = useState<ProductCategory>(
    storeProduto?.categoria || 'diversos'
  );
  const [observacoes, setObservacoes] = useState(storeProduto?.observacoes_usuario || '');
  const [descricaoCurta, setDescricaoCurta] = useState(storeProduto?.descricao_curta || '');
  const [descricaoLonga, setDescricaoLonga] = useState(storeProduto?.descricao_longa || '');

  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Carrega do SQLite local caso aberto diretamente via deep link / reload
  useEffect(() => {
    let active = true;
    if (!storeProduto && id && userId) {
      getCatalogSyncService()
        .then((svc) => svc.getProduct(userId, id))
        .then((prod) => {
          if (!active) return;
          setLocalProduto(prod);
          setIsLoadingDirect(false);
          if (prod) {
            setNome(prod.nome || '');
            setPreco(prod.preco_usuario ? String(prod.preco_usuario) : '');
            setCondicao(prod.condicao);
            setCategoria(prod.categoria);
            setObservacoes(prod.observacoes_usuario || '');
            setDescricaoCurta(prod.descricao_curta || '');
            setDescricaoLonga(prod.descricao_longa || '');
          }
        })
        .catch(() => {
          if (active) setIsLoadingDirect(false);
        });
    }
    return () => {
      active = false;
    };
  }, [id, storeProduto, userId]);

  const produtoAtual = storeProduto || localProduto;
  const isFetchingDirect = !storeProduto && isLoadingDirect;
  const isProcessandoIa = produtoAtual?.status === 'processando_ia';
  const precoValor = parsePrice(preco);
  const validation = validateProductInput({
    nome,
    preco: precoValor,
    condicao,
    categoria,
    fotosCount: Math.max(1, produtoAtual?.fotos.length ?? 1),
  });

  const handleAcionarIa = useCallback(async () => {
    if (!id || isProcessandoIa) return;
    haptic.medium();
    try {
      await enriquecerProduto(id);
      const atualizado = useProductStore.getState().produtos.find((p) => p.id === id);
      if (atualizado) {
        if (atualizado.nome) setNome(atualizado.nome);
        if (atualizado.descricao_curta) setDescricaoCurta(atualizado.descricao_curta);
        if (atualizado.descricao_longa) setDescricaoLonga(atualizado.descricao_longa);
      }
      haptic.success();
    } catch {
      haptic.error();
      Alert.alert(
        'IA em Fila',
        'Não foi possível concluir agora. O pedido permanece na fila e rodará ao restabelecer a conexão.'
      );
    }
  }, [id, isProcessandoIa, enriquecerProduto]);

  const handleSalvar = async () => {
    setSubmitted(true);
    if (!id || !produtoAtual) return;
    if (!validation.valid) {
      haptic.error();
      return;
    }

    setIsSaving(true);
    try {
      await atualizarProduto(id, {
        nome: nome.trim(),
        preco_usuario: precoValor,
        condicao,
        categoria,
        observacoes_usuario: observacoes.trim(),
        descricao_curta: descricaoCurta.trim() || undefined,
        descricao_longa: descricaoLonga.trim() || undefined,
      });
      haptic.success();
      Alert.alert('Alterações Salvas', 'Produto atualizado localmente e sincronizado conforme sua rede.');
    } catch (err: unknown) {
      haptic.error();
      Alert.alert('Erro ao salvar', err instanceof Error ? err.message : 'Falha ao salvar alterações.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAprovar = async () => {
    if (!id) return;
    setIsSaving(true);
    try {
      await aprovarProduto(id);
      haptic.success();
      Alert.alert('Anúncio Aprovado!', 'Status atualizado para Pronto para Publicação.');
    } catch (err: unknown) {
      haptic.error();
      Alert.alert('Erro', err instanceof Error ? err.message : 'Não foi possível aprovar.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExcluir = () => {
    if (!id || !produtoAtual) return;
    haptic.warning();

    Alert.alert(
      'Excluir Produto',
      `Deseja excluir "${produtoAtual.nome || 'este produto'}"? O item será removido do catálogo e do Storage.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Excluir',
          style: 'destructive',
          onPress: async () => {
            setIsDeleting(true);
            try {
              await removerProduto(id, produtoAtual.fotos);
              haptic.success();
              router.back();
            } catch (err: unknown) {
              haptic.error();
              Alert.alert('Erro ao excluir', err instanceof Error ? err.message : 'Falha ao excluir.');
              setIsDeleting(false);
            }
          },
        },
      ]
    );
  };

  if (isFetchingDirect) {
    return (
      <View style={[styles.centered, { backgroundColor: palette.background }]}>
        <ActivityIndicator size="large" color={palette.primary} />
        <Text style={[styles.centeredText, { color: palette.textMuted }]}>
          Carregando produto…
        </Text>
      </View>
    );
  }

  if (!produtoAtual) {
    return (
      <View style={[styles.centered, { backgroundColor: palette.background }]}>
        <HugeiconsIcon icon={ShoppingBag01Icon} size={52} color={palette.textMuted} strokeWidth={1.6} />
        <Text style={[styles.notFoundTitle, { color: palette.text }]}>Produto não encontrado</Text>
        <AppButton
          label="Voltar ao Catálogo"
          variant="primary"
          fullWidth={false}
          onPress={() => router.back()}
        />
      </View>
    );
  }

  const jaTemIa = Boolean(produtoAtual.descricao_curta || produtoAtual.descricao_longa);
  const podeAprovar = produtoAtual.status === 'aguardando_aprovacao';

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
          onPress={handleExcluir}
          disabled={isDeleting}
          accessibilityRole="button"
          accessibilityLabel="Excluir produto"
          style={[styles.headerBtn, { backgroundColor: palette.dangerBg }]}>
          <HugeiconsIcon icon={Delete02Icon} size={20} color={palette.dangerText} strokeWidth={2.2} />
        </Pressable>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + Spacing.five },
        ]}
        showsVerticalScrollIndicator={false}>
        <PhotoCarousel fotos={produtoAtual.fotos} />

        <View style={styles.body}>
          <AiEnrichmentCard
            isProcessing={isProcessandoIa}
            alreadyEnriched={jaTemIa}
            pendingMediaCount={produtoAtual.pending_media_count ?? 0}
            disabled={isSaving || isDeleting}
            onTriggerAi={handleAcionarIa}
            onForceUploadPhotos={() => {
              void syncNow({ manualTrigger: true, forceCellular: true });
            }}
          />

          <MarketPriceGauge
            precoUsuario={precoValor}
            precoSugerido={produtoAtual.preco_sugerido}
            precoMedioMercado={produtoAtual.preco_medio_mercado}
            precoMinimoMercado={produtoAtual.preco_minimo_mercado}
            precoMaximoMercado={produtoAtual.preco_maximo_mercado}
            justificativa={produtoAtual.justificativa_preco}
            onAdoptSuggestedPrice={(suggested) => setPreco(String(suggested))}
          />

          <Surface variant="card" style={styles.formCard}>
            <AppInput
              label="Título do Produto"
              required
              value={nome}
              onChangeText={setNome}
              placeholder="Ex.: Teclado Mecânico RGB Wireless"
              error={submitted ? validation.errors.nome : null}
            />

            <AppInput
              label="Preço Desejado (R$)"
              required
              value={preco}
              onChangeText={setPreco}
              placeholder="0,00"
              keyboardType="decimal-pad"
              error={submitted ? validation.errors.preco : null}
            />

            <View style={styles.group}>
              <Text style={[styles.label, { color: palette.text }]}>Condição do Item</Text>
              <ChipSelector options={CONDITION_LABELS} value={condicao} onChange={setCondicao} />
            </View>

            <View style={styles.group}>
              <Text style={[styles.label, { color: palette.text }]}>Categoria</Text>
              <ChipSelector options={CATEGORY_LABELS} value={categoria} onChange={setCategoria} />
            </View>

            <AppInput
              label="Observações Originais"
              value={observacoes}
              onChangeText={setObservacoes}
              placeholder="Detalhes sobre defeitos, tempo de uso, acessórios…"
              multiline
            />

            <AppInput
              label="Descrição Curta (Gancho de Venda)"
              value={descricaoCurta}
              onChangeText={setDescricaoCurta}
              placeholder="Resumo chamativo para prévia de busca…"
              multiline
            />

            <AppInput
              label="Descrição Completa para Marketplaces"
              value={descricaoLonga}
              onChangeText={setDescricaoLonga}
              placeholder="Texto rico com especificações e apelo comercial…"
              multiline
            />
          </Surface>

          <View style={styles.actions}>
            {podeAprovar ? (
              <AppButton
                label="Aprovar para Publicação"
                variant="peach"
                disabled={isSaving || isProcessandoIa || isDeleting}
                icon={
                  <HugeiconsIcon
                    icon={CheckmarkCircle02Icon}
                    size={20}
                    color={palette.onPastelPeach}
                    strokeWidth={2.2}
                  />
                }
                onPress={handleAprovar}
              />
            ) : null}

            <AppButton
              label={isSaving ? 'Salvando Alterações…' : 'Salvar Alterações'}
              variant="primary"
              loading={isSaving}
              disabled={isProcessandoIa || isDeleting}
              icon={
                <HugeiconsIcon
                  icon={CheckmarkCircle02Icon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={handleSalvar}
            />

            <AppButton
              label={isDeleting ? 'Excluindo Produto…' : 'Excluir Este Anúncio'}
              variant="danger"
              loading={isDeleting}
              disabled={isSaving}
              icon={
                <HugeiconsIcon
                  icon={Delete02Icon}
                  size={18}
                  color={palette.dangerText}
                  strokeWidth={2.2}
                />
              }
              onPress={handleExcluir}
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
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  centeredText: {
    fontSize: 14,
    includeFontPadding: false,
  },
  notFoundTitle: {
    fontSize: 18,
    fontWeight: '800',
    includeFontPadding: false,
  },
  header: {
    paddingBottom: 10,
    paddingHorizontal: Spacing.three,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: MIN_TOUCH_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    includeFontPadding: false,
  },
  headerSub: {
    fontSize: 11,
    fontWeight: '600',
    includeFontPadding: false,
  },
  scroll: {
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
  },
  body: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.three,
  },
  formCard: {
    gap: 16,
  },
  group: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
  actions: {
    gap: 10,
    marginTop: 4,
  },
});
