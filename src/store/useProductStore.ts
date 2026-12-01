import { create } from 'zustand';

import {
  getCatalogSyncService,
  type CreateLocalProductInput,
  type SyncRunSummary,
} from '@/data/catalogService';
import type { QueueDiagnosticItem } from '@/data/localDb';
import { getLastNetworkSnapshot, refreshNetworkSnapshot } from '@/data/networkMonitor';
import { canTransitionProductStatus, canTriggerProductAi } from '@/domain/product';
import type { NetworkSnapshot, SyncTriggerOptions } from '@/domain/syncPolicy';
import { supabase } from '@/lib/supabase';
import { useSettingsStore } from '@/store/useSettingsStore';
import type { Produto } from '@/types/product';

export type EnviarProdutoParams = Omit<CreateLocalProductInput, 'requestAi' | 'tomVoz'>;
export type NovoProduto = Pick<
  Produto,
  'nome' | 'condicao' | 'categoria' | 'fotos' | 'observacoes_usuario' | 'preco_usuario'
>;

export type ProductOperationKind = 'fetching' | 'creating' | 'updating' | 'deleting';

export interface PendingProductOps {
  fetching: number;
  creating: number;
  updating: number;
  deleting: number;
}

export interface EnrichProductOutcome {
  status: 'completed' | 'queued' | 'blocked' | 'error';
  message?: string;
}

interface ProductState {
  produtos: Produto[];
  pendingOps: PendingProductOps;
  /** Derivado de `pendingOps` para compatibilidade com consumidores existentes */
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
  enriquecerProduto: (produtoId: string) => Promise<EnrichProductOutcome>;
  clearError: () => void;
  resetProdutos: () => void;
}

const EMPTY_PENDING_OPS: PendingProductOps = {
  fetching: 0,
  creating: 0,
  updating: 0,
  deleting: 0,
};

function hasAnyPendingOp(ops: PendingProductOps): boolean {
  return ops.fetching + ops.creating + ops.updating + ops.deleting > 0;
}

async function resolveActiveUserId(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

let storeGeneration = 0;
let pendingResyncOptions: SyncTriggerOptions | null = null;

export const useProductStore = create<ProductState>((set, get) => {
  const beginOp = (kind: ProductOperationKind) => {
    set((state) => {
      const nextOps: PendingProductOps = {
        ...state.pendingOps,
        [kind]: state.pendingOps[kind] + 1,
      };
      return {
        pendingOps: nextOps,
        isLoading: hasAnyPendingOp(nextOps),
        error: null,
      };
    });
  };

  const endOp = (kind: ProductOperationKind, gen: number) => {
    if (gen !== storeGeneration) return;
    set((state) => {
      const nextOps: PendingProductOps = {
        ...state.pendingOps,
        [kind]: Math.max(0, state.pendingOps[kind] - 1),
      };
      return {
        pendingOps: nextOps,
        isLoading: hasAnyPendingOp(nextOps),
      };
    });
  };

  return {
    produtos: [],
    pendingOps: { ...EMPTY_PENDING_OPS },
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
      const gen = storeGeneration;
      beginOp('fetching');
      try {
        const userId = await resolveActiveUserId();
        if (gen !== storeGeneration) return;
        if (!userId) {
          set({ produtos: [], unsyncedCount: 0, queueDiagnostics: [] });
          return;
        }

        const service = await getCatalogSyncService();
        const [localProdutos, unsyncedCount, queueDiagnostics] = await Promise.all([
          service.listProducts(userId),
          service.getUnsyncedCount(userId),
          service.getQueueDiagnostics(userId),
        ]);

        if (gen !== storeGeneration) return;
        set({
          produtos: localProdutos,
          unsyncedCount,
          queueDiagnostics,
        });

        void get().syncNow();
      } catch (error) {
        if (gen === storeGeneration) {
          const errorMessage = error instanceof Error ? error.message : 'Erro ao carregar produtos';
          set({ error: errorMessage });
        }
        throw error;
      } finally {
        endOp('fetching', gen);
      }
    },

    syncNow: async (options = {}) => {
      const gen = storeGeneration;
      const userId = await resolveActiveUserId();
      if (!userId || gen !== storeGeneration) return null;

      // Coalesce: se já há um sync rodando, agenda 1 nova rodada ao término sem corromper `isSyncing`
      if (get().isSyncing) {
        pendingResyncOptions = {
          manualTrigger: Boolean(pendingResyncOptions?.manualTrigger || options.manualTrigger),
          forceCellular: Boolean(pendingResyncOptions?.forceCellular || options.forceCellular),
        };
        return {
          uploadedPhotos: 0,
          pushedMutations: 0,
          pulledRows: 0,
          pendingCount: get().unsyncedCount,
          blockedReason: 'already_syncing',
          lastError: get().lastSyncError,
        };
      }

      set({ isSyncing: true });
      try {
        const [service, net] = await Promise.all([
          getCatalogSyncService(),
          refreshNetworkSnapshot(),
        ]);
        if (gen !== storeGeneration) return null;

        const { networkPolicy } = useSettingsStore.getState();
        const summary = await service.syncNow(userId, networkPolicy, net, options);
        if (gen !== storeGeneration) return null;

        // Se o serviço interno ainda estava sincronizando, não sobrescreve `isSyncing`/`lastSyncError`
        if (summary.blockedReason === 'already_syncing') {
          pendingResyncOptions = {
            manualTrigger: Boolean(pendingResyncOptions?.manualTrigger || options.manualTrigger),
            forceCellular: Boolean(pendingResyncOptions?.forceCellular || options.forceCellular),
          };
          return summary;
        }

        const [produtos, queueDiagnostics] = await Promise.all([
          service.listProducts(userId),
          service.getQueueDiagnostics(userId),
        ]);
        if (gen !== storeGeneration) return null;

        set({
          produtos,
          networkSnapshot: net,
          unsyncedCount: summary.pendingCount,
          blockedReason: summary.blockedReason,
          lastSyncError: summary.lastError,
          queueDiagnostics,
          isSyncing: false,
        });

        if (pendingResyncOptions) {
          const nextOpts = pendingResyncOptions;
          pendingResyncOptions = null;
          void get().syncNow(nextOpts);
        }

        return summary;
      } catch (error) {
        if (gen === storeGeneration) {
          const msg = error instanceof Error ? error.message : 'Falha na sincronização';
          set({ lastSyncError: msg, isSyncing: false });
        }
        return null;
      }
    },

    refreshDiagnostics: async () => {
      const gen = storeGeneration;
      const userId = await resolveActiveUserId();
      if (!userId || gen !== storeGeneration) return;
      const service = await getCatalogSyncService();
      const [unsyncedCount, queueDiagnostics] = await Promise.all([
        service.getUnsyncedCount(userId),
        service.getQueueDiagnostics(userId),
      ]);
      if (gen !== storeGeneration) return;
      set({ unsyncedCount, queueDiagnostics });
    },

    cadastrarProduto: async (produto, requestAi = true) => {
      const gen = storeGeneration;
      beginOp('creating');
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

        if (gen === storeGeneration) {
          set({ produtos, unsyncedCount, queueDiagnostics });
          void get().syncNow();
        }
        return novoProduto;
      } catch (error) {
        if (gen === storeGeneration) {
          const errorMessage = error instanceof Error ? error.message : 'Erro ao cadastrar produto';
          set({ error: errorMessage });
        }
        throw error;
      } finally {
        endOp('creating', gen);
      }
    },

    atualizarProduto: async (id, dados) => {
      const gen = storeGeneration;
      beginOp('updating');
      try {
        const userId = await resolveActiveUserId();
        if (!userId) {
          throw new Error('Sessão expirada. Entre novamente para atualizar o produto.');
        }

        const service = await getCatalogSyncService();
        if (dados.status) {
          const current = await service.getProduct(userId, id);
          if (current && !canTransitionProductStatus(current.status, dados.status)) {
            throw new Error(
              `Transição de status inválida (${current.status} → ${dados.status}).`
            );
          }
        }

        const atualizado = await service.updateLocalProduct(userId, id, dados);
        const [produtos, unsyncedCount, queueDiagnostics] = await Promise.all([
          service.listProducts(userId),
          service.getUnsyncedCount(userId),
          service.getQueueDiagnostics(userId),
        ]);

        if (gen === storeGeneration) {
          set({ produtos, unsyncedCount, queueDiagnostics });
          void get().syncNow();
        }
        return atualizado;
      } catch (error) {
        if (gen === storeGeneration) {
          const errorMessage = error instanceof Error ? error.message : 'Erro ao atualizar produto';
          set({ error: errorMessage });
        }
        throw error;
      } finally {
        endOp('updating', gen);
      }
    },

    aprovarProduto: async (id) => {
      return get().atualizarProduto(id, { status: 'pronto' });
    },

    removerProduto: async (id) => {
      const gen = storeGeneration;
      beginOp('deleting');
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

        if (gen === storeGeneration) {
          set({ produtos, unsyncedCount, queueDiagnostics });
          void get().syncNow();
        }
      } catch (error) {
        if (gen === storeGeneration) {
          const errorMessage = error instanceof Error ? error.message : 'Erro ao remover produto';
          set({ error: errorMessage });
        }
        throw error;
      } finally {
        endOp('deleting', gen);
      }
    },

    enriquecerProduto: async (produtoId) => {
      const gen = storeGeneration;
      const userId = await resolveActiveUserId();
      if (!userId) {
        return { status: 'error', message: 'Sessão expirada. Entre novamente.' };
      }

      const service = await getCatalogSyncService();
      const target =
        get().produtos.find((p) => p.id === produtoId) ?? (await service.getProduct(userId, produtoId));
      if (!target) {
        return { status: 'error', message: 'Produto não encontrado no catálogo local.' };
      }

      const aiEligibility = canTriggerProductAi(target);
      if (!aiEligibility.allowed) {
        return {
          status: 'blocked',
          message:
            aiEligibility.reason === 'already_published'
              ? 'Anúncios já publicados não podem ser sobrescritos pela IA.'
              : 'Este produto já está sendo analisado pela IA.',
        };
      }

      const previousStatus = target.status;
      const { tomVoz } = useSettingsStore.getState();

      set((state) => ({
        produtos: state.produtos.map((p) =>
          p.id === produtoId ? { ...p, status: 'processando_ia' as const } : p
        ),
      }));

      try {
        await service.enqueueAiEnrichment(userId, produtoId, tomVoz);
        const summary = await get().syncNow({ manualTrigger: true });
        if (gen !== storeGeneration) {
          return { status: 'blocked' };
        }

        const refreshed = await service.getProduct(userId, produtoId);
        const stillProcessing = !refreshed || refreshed.status === previousStatus;

        if (summary?.blockedReason || !summary || stillProcessing) {
          // Reverte o `processando_ia` otimista em memória se o pedido ficou na fila (offline/already_syncing/media_pending)
          set((state) => ({
            produtos: state.produtos.map((p) =>
              p.id === produtoId && p.status === 'processando_ia'
                ? { ...p, status: refreshed?.status ?? previousStatus }
                : p
            ),
          }));
          return {
            status: summary?.lastError ? 'error' : 'queued',
            message:
              summary?.lastError ??
              'Pedido mantido na fila de sincronização e será processado assim que as fotos e a conexão estiverem prontas.',
          };
        }

        return { status: 'completed' };
      } catch (err) {
        if (gen === storeGeneration) {
          set((state) => ({
            produtos: state.produtos.map((p) =>
              p.id === produtoId && p.status === 'processando_ia'
                ? { ...p, status: previousStatus }
                : p
            ),
          }));
        }
        return {
          status: 'error',
          message: err instanceof Error ? err.message : 'Falha ao acionar IA.',
        };
      }
    },

    clearError: () => set({ error: null }),
    resetProdutos: () => {
      storeGeneration += 1;
      pendingResyncOptions = null;
      set({
        produtos: [],
        pendingOps: { ...EMPTY_PENDING_OPS },
        isLoading: false,
        isSyncing: false,
        unsyncedCount: 0,
        blockedReason: null,
        lastSyncError: null,
        queueDiagnostics: [],
        error: null,
      });
    },
  };
});
