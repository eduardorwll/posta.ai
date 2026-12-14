import { ShoppingBag01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { ProductEditForm } from '@/components/ProductEditForm';
import { AppButton } from '@/components/ui/primitives';
import { useAppTheme } from '@/constants/theme';
import { getCatalogSyncService } from '@/data/catalogService';
import { useAuthStore } from '@/store/useAuthStore';
import { useProductStore } from '@/store/useProductStore';
import type { Produto } from '@/types/product';

export default function ProdutoDetalheScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { palette } = useAppTheme();

  const userId = useAuthStore((s) => s.user?.id);
  const isAuthInitialized = useAuthStore((s) => s.isInitialized);
  const produtos = useProductStore((s) => s.produtos);

  const storeProduto = id ? produtos.find((p) => p.id === id) : undefined;
  const [directLookup, setDirectLookup] = useState<{
    id: string;
    produto: Produto | null;
  } | null>(null);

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

  const isDirectLookupResolved = directLookup !== null && directLookup.id === id;
  const isFetchingDirect =
    Boolean(id) &&
    !storeProduto &&
    (!isAuthInitialized || (Boolean(userId) && !isDirectLookupResolved));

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

  return <ProductEditForm key={produtoAtual.id} produto={produtoAtual} />;
}

const styles = StyleSheet.create({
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
});
