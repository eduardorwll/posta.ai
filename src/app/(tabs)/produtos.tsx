import {
  Cancel01Icon,
  PackageIcon,
  PlusSignIcon,
  Search01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { ProductCard } from '@/components/ProductCard';
import { SwipeableTabScreen } from '@/components/SwipeableTabScreen';
import { SyncQueueSheet } from '@/components/SyncQueueSheet';
import { SyncStatusBar } from '@/components/SyncStatusBar';
import { AppButton, Chip, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { useProductStore } from '@/store/useProductStore';
import { Radii } from '@/theme/tokens';
import { CATEGORY_LABELS, CONDITION_LABELS, type Produto } from '@/types/product';

type FilterStatus = 'todos' | 'pendentes_sync' | 'revisar_ia' | 'prontos';

const FILTER_OPTIONS: { key: FilterStatus; label: string }[] = [
  { key: 'todos', label: 'Todos' },
  { key: 'pendentes_sync', label: 'Fila Sync' },
  { key: 'revisar_ia', label: 'Revisar IA' },
  { key: 'prontos', label: 'Prontos' },
];

export default function ProdutosScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { palette } = useAppTheme();

  const produtos = useProductStore((s) => s.produtos);
  const isLoading = useProductStore((s) => s.isLoading);
  const error = useProductStore((s) => s.error);
  const fetchProdutos = useProductStore((s) => s.fetchProdutos);
  const syncNow = useProductStore((s) => s.syncNow);

  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('todos');
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  const numColumns = width >= 1024 ? 3 : width >= 640 ? 2 : 1;

  useEffect(() => {
    fetchProdutos().catch(() => {});
  }, [fetchProdutos]);

  const onRefresh = useCallback(async () => {
    haptic.light();
    setRefreshing(true);
    try {
      await syncNow({ manualTrigger: true });
    } finally {
      setRefreshing(false);
    }
  }, [syncNow]);

  const filteredProdutos = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return produtos.filter((p) => {
      if (statusFilter === 'pendentes_sync') {
        const isPending =
          p.sync_status !== 'synced' || (p.pending_media_count ?? 0) > 0;
        if (!isPending) return false;
      } else if (statusFilter === 'revisar_ia') {
        if (p.status !== 'aguardando_aprovacao' && p.status !== 'processando_ia') return false;
      } else if (statusFilter === 'prontos') {
        if (p.status !== 'pronto' && p.status !== 'publicado') return false;
      }

      if (!query) return true;
      return Boolean(
        p.nome?.toLowerCase().includes(query) ||
          p.descricao_curta?.toLowerCase().includes(query) ||
          p.observacoes_usuario?.toLowerCase().includes(query) ||
          CATEGORY_LABELS[p.categoria]?.toLowerCase().includes(query) ||
          CONDITION_LABELS[p.condicao]?.toLowerCase().includes(query)
      );
    });
  }, [produtos, searchQuery, statusFilter]);

  const handleOpenProduct = useCallback((id: string) => {
    router.push(`/produto/${id}` as never);
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: Produto }) => (
      <View style={numColumns > 1 ? styles.gridCell : styles.listCell}>
        <ProductCard produto={item} onPress={() => handleOpenProduct(item.id)} />
      </View>
    ),
    [handleOpenProduct, numColumns]
  );

  return (
    <SwipeableTabScreen
      previousTab="/(tabs)/captura"
      nextTab="/(tabs)/configuracao"
      style={{ backgroundColor: palette.background }}>
      <View style={[styles.container, { backgroundColor: palette.background }]}>
        <FlashList
          key={`cols-${numColumns}`}
          data={filteredProdutos}
          numColumns={numColumns}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <AppHeader subtitle="Catálogo offline-first sincronizado com o Supabase" />

              <SyncStatusBar onOpenDiagnostics={() => setIsQueueOpen(true)} />

              {produtos.length > 0 || searchQuery.length > 0 ? (
                <View style={styles.searchGroup}>
                  <View
                    style={[
                      styles.searchBox,
                      { backgroundColor: palette.surface, borderColor: palette.border },
                    ]}>
                    <HugeiconsIcon
                      icon={Search01Icon}
                      size={18}
                      color={palette.textMuted}
                      strokeWidth={2}
                    />
                    <TextInput
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder="Buscar por título, categoria ou detalhe…"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.searchInput, { color: palette.text }]}
                      returnKeyType="search"
                    />
                    {searchQuery.length > 0 ? (
                      <Pressable
                        onPress={() => {
                          haptic.light();
                          setSearchQuery('');
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Limpar busca"
                        style={styles.clearBtn}>
                        <HugeiconsIcon
                          icon={Cancel01Icon}
                          size={18}
                          color={palette.text}
                          strokeWidth={2.2}
                        />
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={styles.filterRow}>
                    {FILTER_OPTIONS.map((opt) => (
                      <Chip
                        key={opt.key}
                        label={opt.label}
                        selected={statusFilter === opt.key}
                        onPress={() => setStatusFilter(opt.key)}
                      />
                    ))}
                  </View>

                  {searchQuery.length > 0 || statusFilter !== 'todos' ? (
                    <Text style={[styles.countHint, { color: palette.textMuted }]}>
                      Exibindo {filteredProdutos.length} de {produtos.length} produto(s)
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            isLoading && !refreshing ? (
              <View style={styles.skeletonList}>
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </View>
            ) : error ? (
              <Surface variant="card" style={styles.emptyCard}>
                <HugeiconsIcon
                  icon={PackageIcon}
                  size={52}
                  color={palette.dangerText}
                  strokeWidth={1.6}
                />
                <Text style={[styles.emptyTitle, { color: palette.text }]}>
                  Erro ao carregar catálogo
                </Text>
                <Text style={[styles.emptySub, { color: palette.textMuted }]}>{error}</Text>
                <AppButton
                  label="Tentar Novamente"
                  variant="primary"
                  fullWidth={false}
                  compact
                  onPress={onRefresh}
                />
              </Surface>
            ) : searchQuery.length > 0 || statusFilter !== 'todos' ? (
              <Surface variant="card" style={styles.emptyCard}>
                <HugeiconsIcon
                  icon={Search01Icon}
                  size={46}
                  color={palette.textMuted}
                  strokeWidth={1.6}
                />
                <Text style={[styles.emptyTitle, { color: palette.text }]}>
                  Nenhum produto encontrado
                </Text>
                <Text style={[styles.emptySub, { color: palette.textMuted }]}>
                  Ajuste a busca ou o filtro selecionado para ver todos os itens.
                </Text>
                <AppButton
                  label="Limpar filtros"
                  variant="soft"
                  fullWidth={false}
                  compact
                  onPress={() => {
                    setSearchQuery('');
                    setStatusFilter('todos');
                  }}
                />
              </Surface>
            ) : (
              <Surface variant="card" style={styles.emptyCard}>
                <HugeiconsIcon
                  icon={PackageIcon}
                  size={56}
                  color={palette.primary}
                  strokeWidth={1.6}
                />
                <Text style={[styles.emptyTitle, { color: palette.text }]}>
                  Nenhum produto cadastrado
                </Text>
                <Text style={[styles.emptySub, { color: palette.textMuted }]}>
                  Fotografe suas peças e gere anúncios com IA e referência de preço de mercado.
                </Text>
                <AppButton
                  label="Cadastrar Primeiro Produto"
                  variant="primary"
                  fullWidth={false}
                  icon={
                    <HugeiconsIcon
                      icon={PlusSignIcon}
                      size={18}
                      color={palette.onPrimary}
                      strokeWidth={2.4}
                    />
                  }
                  onPress={() => router.push('/(tabs)/captura' as never)}
                />
              </Surface>
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[palette.primary]}
              tintColor={palette.primary}
            />
          }
          contentContainerStyle={{
            paddingTop: insets.top + Spacing.three,
            paddingBottom: insets.bottom + Spacing.five,
            paddingHorizontal: Spacing.three,
          }}
        />
      </View>

      <SyncQueueSheet visible={isQueueOpen} onClose={() => setIsQueueOpen(false)} />
    </SwipeableTabScreen>
  );
}

function SkeletonCard() {
  const { palette } = useAppTheme();
  return (
    <Surface variant="card" style={styles.skeletonCard} padding={12}>
      <View style={[styles.skeletonThumb, { backgroundColor: palette.surfaceSubtle }]} />
      <View style={styles.skeletonLines}>
        <View style={[styles.skeletonBarLg, { backgroundColor: palette.surfaceSubtle }]} />
        <View style={[styles.skeletonBarMd, { backgroundColor: palette.surfaceSubtle }]} />
        <View style={[styles.skeletonBarSm, { backgroundColor: palette.pastelMint }]} />
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  headerBlock: {
    gap: 12,
    marginBottom: 14,
  },
  searchGroup: {
    gap: 10,
  },
  searchBox: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    includeFontPadding: false,
  },
  clearBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  countHint: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 2,
    includeFontPadding: false,
  },
  listCell: {
    marginBottom: 10,
  },
  gridCell: {
    flex: 1,
    padding: 5,
  },
  skeletonList: {
    gap: 10,
  },
  skeletonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  skeletonThumb: {
    width: 88,
    height: 88,
    borderRadius: Radii.md,
  },
  skeletonLines: {
    flex: 1,
    gap: 10,
  },
  skeletonBarLg: {
    height: 16,
    width: '72%',
    borderRadius: 8,
  },
  skeletonBarMd: {
    height: 12,
    width: '48%',
    borderRadius: 6,
  },
  skeletonBarSm: {
    height: 18,
    width: '34%',
    borderRadius: 8,
  },
  emptyCard: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 32,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  emptySub: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 300,
    includeFontPadding: false,
  },
});
