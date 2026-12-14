import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';

import { parsePrice, validateProductInput } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useProductStore } from '@/store/useProductStore';
import type { ProductCategory, ProductCondition, Produto } from '@/types/product';

export type DetailAction = 'idle' | 'saving' | 'approving' | 'enriching' | 'deleting';

export function useProductEditor(produto: Produto) {
  const router = useRouter();
  const atualizarProduto = useProductStore((s) => s.atualizarProduto);
  const aprovarProduto = useProductStore((s) => s.aprovarProduto);
  const removerProduto = useProductStore((s) => s.removerProduto);
  const enriquecerProduto = useProductStore((s) => s.enriquecerProduto);
  const syncNow = useProductStore((s) => s.syncNow);

  const [nome, setNome] = useState(produto.nome || '');
  const [preco, setPreco] = useState(produto.preco_usuario ? String(produto.preco_usuario) : '');
  const [condicao, setCondicao] = useState<ProductCondition>(produto.condicao || 'como_novo');
  const [categoria, setCategoria] = useState<ProductCategory>(produto.categoria || 'diversos');
  const [observacoes, setObservacoes] = useState(produto.observacoes_usuario || '');
  const [descricaoCurta, setDescricaoCurta] = useState(produto.descricao_curta || '');
  const [descricaoLonga, setDescricaoLonga] = useState(produto.descricao_longa || '');

  const [activeAction, setActiveAction] = useState<DetailAction>('idle');
  const activeActionRef = useRef<DetailAction>('idle');
  const [submitted, setSubmitted] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);

  const setAction = useCallback((next: DetailAction) => {
    activeActionRef.current = next;
    setActiveAction(next);
  }, []);

  const isProcessandoIa =
    activeAction === 'enriching' || produto.status === 'processando_ia';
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
    fotosCount: produto.fotos.length,
    requirePhotos: false,
  });

  const handleAcionarIa = useCallback(async () => {
    if (activeActionRef.current !== 'idle' || produto.status === 'processando_ia') {
      return;
    }
    haptic.medium();
    setAiFeedback(null);
    setAction('enriching');
    try {
      const outcome = await enriquecerProduto(produto.id);

      if (outcome.status === 'completed') {
        const atualizado = useProductStore.getState().produtos.find((p) => p.id === produto.id);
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
  }, [produto.id, produto.status, enriquecerProduto, setAction]);

  const handleSalvar = async () => {
    if (activeActionRef.current !== 'idle' || isProcessandoIa) return;
    setSubmitted(true);
    if (!validation.valid) {
      haptic.error();
      return;
    }

    setAction('saving');
    try {
      await atualizarProduto(produto.id, {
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
    if (activeActionRef.current !== 'idle' || isProcessandoIa) return;
    setAction('approving');
    try {
      await aprovarProduto(produto.id);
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
    if (activeActionRef.current !== 'idle' || isProcessandoIa) return;
    haptic.warning();

    Alert.alert(
      'Excluir Produto',
      `Deseja excluir "${produto.nome || 'este produto'}"? O item será removido do catálogo e do Storage.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Excluir',
          style: 'destructive',
          onPress: async () => {
            if (activeActionRef.current !== 'idle') return;
            setAction('deleting');
            try {
              await removerProduto(produto.id);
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

  const handleForceUploadPhotos = useCallback(() => {
    void syncNow({ manualTrigger: true, forceCellular: true });
  }, [syncNow]);

  return {
    nome,
    setNome,
    preco,
    setPreco,
    precoValor,
    condicao,
    setCondicao,
    categoria,
    setCategoria,
    observacoes,
    setObservacoes,
    descricaoCurta,
    setDescricaoCurta,
    descricaoLonga,
    setDescricaoLonga,
    submitted,
    validation,
    aiFeedback,
    isProcessandoIa,
    isSaving,
    isApproving,
    isDeleting,
    isBusy,
    handleAcionarIa,
    handleSalvar,
    handleAprovar,
    handleExcluir,
    handleForceUploadPhotos,
  };
}
