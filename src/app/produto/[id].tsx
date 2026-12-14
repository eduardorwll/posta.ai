import {
  ArrowLeft01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  ShoppingBag01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { AppButton, AppInput, ErrorBanner, Surface } from '@/components/ui/primitives';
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

type DetailAction = 'idle' | 'saving' | 'approving' | 'enriching' | 'deleting';

export default function ProdutoDetalheScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const userId = useAuthStore((s) => s.user?.id);
  const isAuthInitialized = useAuthStore((s) => s.isInitialized);
  const produtos = useProductStore((s) => s.produtos);
  const atualizarProduto = useProductStore((s) => s.atualizarProduto);
  const aprovarProduto = useProductStore((s) => s.aprovarProduto);
  const removerProduto = useProductStore((s) => s.removerProduto);
  const enriquecerProduto = useProductStore((s) => s.enriquecerProduto);
  const syncNow = useProductStore((s) => s.syncNow);

  const storeProduto = id ? produtos.find((p) => p.id === id) : undefined;
  const [directLookup, setDirectLookup] = useState<{
    id: string;
    produto: Produto | null;
  } | null>(null);

  const [hydratedId, setHydratedId] = useState<string | null>(storeProduto?.id ?? null);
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

  const [activeAction, setActiveAction] = useState<DetailAction>('idle');
  const activeActionRef = useRef<DetailAction>('idle');
  const [submitted, setSubmitted] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);

  const setAction = useCallback((next: DetailAction) => {
    activeActionRef.current = next;
    setActiveAction(next);
  }, []);

  // Carrega do SQLite local caso aberto diretamente via deep link / reload
  useEffect(() => {
    let active = true;
    if (!id || storeProduto || !isAuthInitialized || !userId) {
      return;
    }

    getCatalogSyncService()
      .then((svc) => svc.getProduct(userId, id))
      .then((prod) => {
        if (!active) return;
        setDirectLookup({ id, produto: prod });
      })
      .catch(() => {
        if (active) setDirectLookup({ id, produto: null });
      });

    return () => {
      active = false;
    };
  }, [id, storeProduto, isAuthInitialized, userId]);

  const directProduto = directLookup && directLookup.id === id ? directLookup.produto : null;
  const produtoAtual = storeProduto ?? directProduto;

  // Hidrata os campos do formulário quando o produto alvo carrega ou quando `id` muda sem desmontar
  if (produtoAtual && hydratedId !== produtoAtual.id) {
    setHydratedId(produtoAtual.id);
    setNome(produtoAtual.nome || '');
    setPreco(produtoAtual.preco_usuario ? String(produtoAtual.preco_usuario) : '');
    setCondicao(produtoAtual.condicao);
    setCategoria(produtoAtual.categoria);
    setObservacoes(produtoAtual.observacoes_usuario || '');
    setDescricaoCurta(produtoAtual.descricao_curta || '');
    setDescricaoLonga(produtoAtual.descricao_longa || '');
    setSubmitted(false);
    setAiFeedback(null);
  }

  const isDirectLookupResolved = directLookup !== null && directLookup.id === id;
  const isFetchingDirect =
    Boolean(id) &&
    !storeProduto &&
    (!isAuthInitialized || (Boolean(userId) && !isDirectLookupResolved));

  const isProcessandoIa =
    activeAction === 'enriching' || produtoAtual?.status === 'processando_ia';
  const isSaving = activeAction === 'saving';
  const isApproving = activeAction === 'approving';
  const isDeleting = activeAction === 'deleting';
  const isBusy = activeAction !== 'idle' || isProcessandoIa;

  const precoValor = parsePrice(preco);
  const validation = validateProductInput({
    nome,
    preco: precoValor,
    condicao,
    categoria,
    fotosCount: produtoAtual?.fotos.length ?? 0,
    requirePhotos: false,
  });

  const handleAcionarIa = useCallback(async () => {
    if (!id || activeActionRef.current !== 'idle' || produtoAtual?.status === 'processando_ia') {
      return;
    }
    haptic.medium();
    setAiFeedback(null);
    setAction('enriching');
    try {
      const outcome = await enriquecerProduto(id);

      if (outcome.status === 'completed') {
        const atualizado = useProductStore.getState().produtos.find((p) => p.id === id);
        if (atualizado) {
          if (atualizado.nome) setNome(atualizado.nome);
          if (atualizado.descricao_curta) setDescricaoCurta(atualizado.descricao_curta);
          if (atualizado.descricao_longa) setDescricaoLonga(atualizado.descricao_longa);
        }
        haptic.success();
      } else if (outcome.status === 'blocked') {
        haptic.warning();
        setAiFeedback(outcome.message || 'IA indisponível para este item.');
      } else if (outcome.status === 'queued') {
        haptic.light();
        setAiFeedback(
          outcome.message ||
            'O pedido permanece na fila e será processado assim que a conexão e as fotos estiverem prontas.'
        );
      } else {
        haptic.error();
        setAiFeedback(
          outcome.message ||
            'Não foi possível gerar agora. O pedido permanece na fila e rodará ao restabelecer a conexão.'
        );
      }
    } finally {
      setAction('idle');
    }
  }, [id, produtoAtual?.status, enriquecerProduto, setAction]);

  const handleSalvar = async () => {
    if (activeActionRef.current !== 'idle' || isProcessandoIa) return;
    setSubmitted(true);
    if (!id || !produtoAtual) return;
    if (!validation.valid) {
      haptic.error();
      return;
    }

    setAction('saving');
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
      Alert.alert(
        'Alterações Salvas',
        'Produto atualizado localmente e sincronizado conforme sua rede.'
      );
    } catch (err: unknown) {
      haptic.error();
      Alert.alert(
        'Erro ao salvar',
        err instanceof Error ? err.message : 'Falha ao salvar alterações.'
      );
    } finally {
      setAction('idle');
    }
  };

  const handleAprovar = async () => {
    if (!id || activeActionRef.current !== 'idle' || isProcessandoIa) return;
    setAction('approving');
    try {
      await aprovarProduto(id);
      haptic.success();
      Alert.alert('Anúncio Aprovado!', 'Status atualizado para Pronto para Publicação.');
    } catch (err: unknown) {
      haptic.error();
      Alert.alert('Erro', err instanceof Error ? err.message : 'Não foi possível aprovar.');
    } finally {
      setAction('idle');
    }
  };

  const handleExcluir = () => {
    if (!id || !produtoAtual || activeActionRef.current !== 'idle' || isProcessandoIa) return;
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
            if (activeActionRef.current !== 'idle') return;
            setAction('deleting');
            try {
              await removerProduto(id);
              haptic.success();
              router.back();
            } catch (err: unknown) {
              haptic.error();
              Alert.alert(
                'Erro ao excluir',
                err instanceof Error ? err.message : 'Falha ao excluir.'
              );
              setAction('idle');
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
        <HugeiconsIcon
          icon={ShoppingBag01Icon}
          size={52}
          color={palette.textMuted}
          strokeWidth={1.6}
        />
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
  const isPublished = produtoAtual.status === 'publicado';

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
          disabled={isBusy}
          accessibilityRole="button"
          accessibilityLabel="Excluir produto"
          style={[
            styles.headerBtn,
            { backgroundColor: palette.dangerBg, opacity: isBusy ? 0.5 : 1 },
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
        <PhotoCarousel fotos={produtoAtual.fotos} />

        <View style={styles.body}>
          <AiEnrichmentCard
            isProcessing={isProcessandoIa}
            alreadyEnriched={jaTemIa}
            isPublished={isPublished}
            pendingMediaCount={produtoAtual.pending_media_count ?? 0}
            disabled={isBusy}
            onTriggerAi={handleAcionarIa}
            onForceUploadPhotos={() => {
              void syncNow({ manualTrigger: true, forceCellular: true });
            }}
          />

          {aiFeedback ? <ErrorBanner message={aiFeedback} /> : null}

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
                label={isApproving ? 'Aprovando Anúncio…' : 'Aprovar para Publicação'}
                variant="peach"
                loading={isApproving}
                disabled={isBusy}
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
              disabled={isBusy}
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
              disabled={isBusy}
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
    padding: 28,
    gap: 16,
  },
  centeredText: {
    fontSize: 14,
    fontWeight: '600',
    includeFontPadding: false,
  },
  notFoundTitle: {
    fontSize: 18,
    fontWeight: '800',
    includeFontPadding: false,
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
