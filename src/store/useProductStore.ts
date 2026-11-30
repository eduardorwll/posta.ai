import { create } from 'zustand';

import {
  getCatalogSyncService,
  type CreateLocalProductInput,
  type SyncRunSummary,
} from '@/data/catalogService';
import type { QueueDiagnosticItem } from '@/data/localDb';
import { getLastNetworkSnapshot, refreshNetworkSnapshot } from '@/data/networkMonitor';
import type { NetworkSnapshot, SyncTriggerOptions } from '@/domain/syncPolicy';
import { supabase } from '@/lib/supabase';
import { useSettingsStore } from '@/store/useSettingsStore';
import type { Produto } from '@/types/product';

export type EnviarProdutoParams = Omit<CreateLocalProductInput, 'requestAi' | 'tomVoz'>;
export type NovoProduto = Pick<
  Produto,
  'nome' | 'condicao' | 'categoria' | 'fotos' | 'observacoes_usuario' | 'preco_usuario'
>;

interface ProductState {
  produtos: Produto[];
  isLoading: boolean;
  isSyncing: boolean;
  unsyncedCount: number;
  blockedReason: string | null;
  lastSyncError: string | null;
  queueDiagnostics: QueueDiagnosticItem[];
  networkSnapshot: NetworkSnapshot;
  error: string | null;

  setNetworkSnapshot: (snapshot: NetworkSnapshot) => void;
  fetchProdutos: () => Promise<void>;
  syncNow: (options?: SyncTriggerOptions) => Promise<SyncRunSummary | null>;
  refreshDiagnostics: () => Promise<void>;
  cadastrarProduto: (produto: EnviarProdutoParams, requestAi?: boolean) => Promise<Produto>;
  atualizarProduto: (id: string, dados: Partial<Produto>) => Promise<Produto>;
  aprovarProduto: (id: string) => Promise<Produto>;
  removerProduto: (id: string, fotos?: string[]) => Promise<void>;
  enriquecerProduto: (produtoId: string) => Promise<void>;
  clearError: () => void;
  resetProdutos: () => void;
}

async function resolveActiveUserId(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

export const useProductStore = create<ProductState>((set, get) => ({
  produtos: [],
  isLoading: false,
  isSyncing: false,
  unsyncedCount: 0,
  blockedReason: null,
  lastSyncError: null,
  queueDiagnostics: [],
  networkSnapshot: getLastNetworkSnapshot(),
  error: null,

  setNetworkSnapshot: (networkSnapshot) => set({ networkSnapshot }),

  fetchProdutos: async () => {
    set({ isLoading: true, error: null });
    try {
      const userId = await resolveActiveUserId();
      if (!userId) {
        set({ produtos: [], unsyncedCount: 0, queueDiagnostics: [], isLoading: false });
        return;
      }

      const service = await getCatalogSyncService();
      // 1. Carga instantânea a partir do SQLite local (< 30ms)
      const [localProdutos, unsyncedCount, queueDiagnostics] = await Promise.all([
        service.listProducts(userId),
        service.getUnsyncedCount(userId),
        service.getQueueDiagnostics(userId),
      ]);

      set({
        produtos: localProdutos,
        unsyncedCount,
        queueDiagnostics,
        isLoading: false,
      });

      // 2. Dispara sincronização em segundo plano respeitando a política de rede do usuário
      void get().syncNow();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro ao carregar produtos';
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  syncNow: async (options = {}) => {
    const userId = await resolveActiveUserId();
    if (!userId) return null;

    set({ isSyncing: true });
    try {
      const [service, net] = await Promise.all([
        getCatalogSyncService(),
        refreshNetworkSnapshot(),
      ]);
      const { networkPolicy } = useSettingsStore.getState();

      const summary = await service.syncNow(userId, networkPolicy, net, options);
      const [produtos, queueDiagnostics] = await Promise.all([
        service.listProducts(userId),
        service.getQueueDiagnostics(userId),
      ]);

      set({
        produtos,
        networkSnapshot: net,
        unsyncedCount: summary.pendingCount,
        blockedReason: summary.blockedReason,
        lastSyncError: summary.lastError,
        queueDiagnostics,
        isSyncing: false,
      });

      return summary;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Falha na sincronização';
      set({ lastSyncError: msg, isSyncing: false });
      return null;
    }
  },

  refreshDiagnostics: async () => {
    const userId = await resolveActiveUserId();
    if (!userId) return;
    const service = await getCatalogSyncService();
    const [unsyncedCount, queueDiagnostics] = await Promise.all([
      service.getUnsyncedCount(userId),
      service.getQueueDiagnostics(userId),
    ]);
    set({ unsyncedCount, queueDiagnostics });
  },

  cadastrarProduto: async (produto, requestAi = true) => {
    set({ isLoading: true, error: null });
    try {
      const userId = await resolveActiveUserId();
      if (!userId) {
        throw new Error('Sessão expirada. Entre novamente para cadastrar o produto.');
      }

      const { tomVoz } = useSettingsStore.getState();
      const service = await getCatalogSyncService();
      const novoProduto = await service.createLocalProduct(userId, {
        ...produto,
        requestAi,
        tomVoz,
      });

      const [produtos, unsyncedCount, queueDiagnostics] = await Promise.all([
        service.listProducts(userId),
        service.getUnsyncedCount(userId),
        service.getQueueDiagnostics(userId),
      ]);

      set({
        produtos,
        unsyncedCount,
        queueDiagnostics,
        isLoading: false,
      });

      // Tenta sincronizar imediatamente conforme política de rede (sem travar a UI)
      void get().syncNow();
      return novoProduto;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro ao cadastrar produto';
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  atualizarProduto: async (id, dados) => {
    set({ isLoading: true, error: null });
    try {
      const userId = await resolveActiveUserId();
      if (!userId) {
        throw new Error('Sessão expirada. Entre novamente para atualizar o produto.');
      }

      const service = await getCatalogSyncService();
      const atualizado = await service.updateLocalProduct(userId, id, dados);
      const [produtos, unsyncedCount, queueDiagnostics] = await Promise.all([
        service.listProducts(userId),
        service.getUnsyncedCount(userId),
        service.getQueueDiagnostics(userId),
      ]);

      set({
        produtos,
        unsyncedCount,
        queueDiagnostics,
        isLoading: false,
      });

      void get().syncNow();
      return atualizado;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro ao atualizar produto';
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  aprovarProduto: async (id) => {
    return get().atualizarProduto(id, { status: 'pronto' });
  },

  removerProduto: async (id) => {
    set({ isLoading: true, error: null });
    try {
      const userId = await resolveActiveUserId();
      if (!userId) {
        throw new Error('Sessão expirada. Entre novamente para excluir o produto.');
      }

      const service = await getCatalogSyncService();
      await service.deleteLocalProduct(userId, id);
      const [produtos, unsyncedCount, queueDiagnostics] = await Promise.all([
        service.listProducts(userId),
        service.getUnsyncedCount(userId),
        service.getQueueDiagnostics(userId),
      ]);

      set({
        produtos,
        unsyncedCount,
        queueDiagnostics,
        isLoading: false,
      });

      void get().syncNow();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Erro ao remover produto';
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  enriquecerProduto: async (produtoId) => {
    const userId = await resolveActiveUserId();
    if (!userId) return;

    const { tomVoz } = useSettingsStore.getState();
    const service = await getCatalogSyncService();

    set((state) => ({
      produtos: state.produtos.map((p) =>
        p.id === produtoId ? { ...p, status: 'processando_ia' as const } : p
      ),
    }));

    await service.enqueueAiEnrichment(userId, produtoId, tomVoz);
    await get().syncNow({ manualTrigger: true });
  },

  clearError: () => set({ error: null }),
  resetProdutos: () =>
    set({
      produtos: [],
      isLoading: false,
      isSyncing: false,
      unsyncedCount: 0,
      blockedReason: null,
      lastSyncError: null,
      queueDiagnostics: [],
      error: null,
    }),
}));
