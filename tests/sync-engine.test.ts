import { describe, expect, it } from 'bun:test';

import {
  CatalogSyncService,
  type CatalogRemoteTransport,
  type MediaAdapter,
} from '@/data/catalogService';
import { MAX_SYNC_ATTEMPTS, type NetworkSnapshot } from '@/domain/syncPolicy';
import type { Produto } from '@/types/product';
import { createInMemoryLocalDb } from './helpers/bunSqliteDriver';

const NET_OFFLINE: NetworkSnapshot = {
  isConnected: false,
  isInternetReachable: false,
  transport: 'none',
  isMetered: false,
};

const NET_4G: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'cellular',
  isMetered: true,
};

const NET_WIFI: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: false,
};

function createFakeMedia(): { adapter: MediaAdapter; deletedFiles: string[] } {
  const deletedFiles: string[] = [];
  return {
    deletedFiles,
    adapter: {
      persistPhoto: async (rawUri, mediaId) => ({
        mediaId,
        localUri: rawUri.startsWith('http') ? rawUri : `file:///document/media_queue/${mediaId}.jpg`,
      }),
      readBytes: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      deleteLocalFile: (uri) => {
        deletedFiles.push(uri);
      },
    },
  };
}

function createFakeTransport(overrides: Partial<CatalogRemoteTransport> = {}) {
  let rev = 1;
  const uploadedPaths: string[] = [];
  const aiCalls: string[] = [];
  const upserts: Produto[] = [];
  const updateCalls: Array<{ id: string; patch: Partial<Produto> }> = [];
  const removedPathsCalls: string[][] = [];
  const softDeletes: string[] = [];

  const transport: CatalogRemoteTransport = {
    uploadPhoto: async ({ remotePath }) => {
      uploadedPaths.push(remotePath);
      return { publicUrl: `https://cdn.supabase.co/storage/v1/object/public/produtos/${remotePath}` };
    },
    removePhotos: async (paths) => {
      removedPathsCalls.push(paths);
      return { removedPaths: paths };
    },
    upsertProduct: async (prod) => {
      upserts.push(prod);
      rev += 1;
      return { ...prod, sync_rev: rev };
    },
    updateProduct: async (id, userId, patch) => {
      updateCalls.push({ id, patch });
      rev += 1;
      return {
        id,
        user_id: userId,
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T10:05:00Z',
        sync_rev: rev,
        nome: patch.nome ?? 'Atualizado',
        condicao: patch.condicao ?? 'seminovo',
        categoria: patch.categoria ?? 'roupas_acessorios',
        preco_usuario: patch.preco_usuario ?? 100,
        observacoes_usuario: patch.observacoes_usuario ?? '',
        fotos: patch.fotos ?? [],
        status: patch.status ?? 'pendente',
      };
    },
    softDeleteProduct: async (id) => {
      softDeletes.push(id);
    },
    pullDelta: async () => [],
    enrichWithAi: async (produtoId) => {
      aiCalls.push(produtoId);
      return {
        nome: 'Jaqueta Jeans Vintage Premium',
        descricao_curta: 'Peça única em ótimo estado',
        descricao_longa: 'Descrição completa gerada pela IA',
        preco_medio_mercado: 200,
        preco_sugerido: 140,
        status: 'aguardando_aprovacao',
      };
    },
    ...overrides,
  };

  return {
    transport,
    uploadedPaths,
    aiCalls,
    upserts,
    updateCalls,
    removedPathsCalls,
    softDeletes,
  };
}

describe('CatalogSyncService (offline-first + política híbrida + RLS)', () => {
  it('cadastra offline, segura fotos + IA no 4G (modo hybrid) e conclui tudo ao entrar no Wi-Fi', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter, deletedFiles } = createFakeMedia();
    const { transport, uploadedPaths, aiCalls, upserts } = createFakeTransport();
    const service = new CatalogSyncService(db, transport, adapter);

    const criado = await service.createLocalProduct('user-1', {
      nome: 'Jaqueta Jeans',
      condicao: 'seminovo',
      categoria: 'roupas_acessorios',
      preco_usuario: 120,
      observacoes_usuario: 'Tamanho M',
      fotos: ['file:///cache/raw_camera.jpg'],
      requestAi: true,
      tomVoz: 'Brechó',
    });

    expect(criado.sync_status).toBe('dirty');
    expect(criado.pending_media_count).toBe(1);
    expect(criado.fotos[0]).toContain('media_queue/');

    const offlineSummary = await service.syncNow('user-1', 'hybrid', NET_OFFLINE);
    expect(offlineSummary.blockedReason).toBe('offline');
    expect(uploadedPaths).toHaveLength(0);

    const cellularSummary = await service.syncNow('user-1', 'hybrid', NET_4G);
    expect(cellularSummary.pushedMutations).toBe(1);
    expect(uploadedPaths).toHaveLength(0);
    expect(aiCalls).toHaveLength(0);
    expect(upserts[0].fotos).toEqual([]);

    const wifiSummary = await service.syncNow('user-1', 'hybrid', NET_WIFI);
    expect(wifiSummary.uploadedPhotos).toBe(1);
    expect(uploadedPaths[0]).toMatch(/^user-1\/.+\/.+\.jpg$/);
    expect(deletedFiles).toHaveLength(1);
    expect(aiCalls).toEqual([criado.id]);

    const finalProd = await service.getProduct('user-1', criado.id);
    expect(finalProd?.status).toBe('aguardando_aprovacao');
    expect(finalProd?.preco_sugerido).toBe(140);
    expect(finalProd?.fotos[0]).toContain('https://cdn.supabase.co/');
    expect(await service.getUnsyncedCount('user-1')).toBe(0);
    raw.close();
  });

  it('preserva item na outbox se RLS bloquear gravação silenciosamente ou storage.remove falhar', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter } = createFakeMedia();
    const { transport } = createFakeTransport({
      upsertProduct: async () => {
        const err = new Error('RLS bloqueou gravação') as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      },
    });
    const service = new CatalogSyncService(db, transport, adapter);

    const created = await service.createLocalProduct('user-1', {
      nome: 'Relógio Antigo',
      condicao: 'usado',
      categoria: 'diversos',
      preco_usuario: 90,
      observacoes_usuario: '',
      fotos: ['https://cdn/already-remote.jpg'],
      requestAi: false,
    });

    const summary = await service.syncNow('user-1', 'wifi_and_cellular', NET_WIFI);
    expect(summary.lastError).toContain('RLS');
    expect(summary.pendingCount).toBe(1);

    const stored = await service.getProduct('user-1', created.id);
    expect(stored?.sync_status).toBe('sync_error');
    expect(stored?.sync_error).toContain('RLS');
    raw.close();
  });

  it('mantém status remoto (pronto) intacto quando usuário edita preço offline (2 eixos ortogonais)', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter } = createFakeMedia();
    const { transport } = createFakeTransport();
    const service = new CatalogSyncService(db, transport, adapter);

    await db.upsertProduct(
      {
        id: 'p-ready',
        created_at: '2026-11-30T10:00:00Z',
        nome: 'Violão Clássico',
        condicao: 'seminovo',
        categoria: 'instrumentos_musicais',
        preco_usuario: 450,
        observacoes_usuario: '',
        fotos: ['https://cdn/violao.jpg'],
        status: 'pronto',
        sync_status: 'synced',
      },
      'user-1'
    );

    const edited = await service.updateLocalProduct('user-1', 'p-ready', {
      preco_usuario: 420,
    });

    expect(edited.status).toBe('pronto');
    expect(edited.sync_status).toBe('dirty');
    expect(edited.preco_usuario).toBe(420);
    raw.close();
  });

  it('deleteLocalProduct remove fotos remotas no Wi-Fi e retém na outbox em storage_rls_mismatch', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter } = createFakeMedia();
    let failStorageRemove = true;
    const { transport, removedPathsCalls, softDeletes } = createFakeTransport({
      removePhotos: async (paths) => {
        removedPathsCalls.push(paths);
        if (failStorageRemove) {
          return { removedPaths: [] }; // 0 confirmadas -> RLS bloqueou
        }
        return { removedPaths: paths };
      },
    });
    const service = new CatalogSyncService(db, transport, adapter);

    await db.upsertProduct(
      {
        id: 'p-del',
        created_at: '2026-11-30T10:00:00Z',
        nome: 'Tênis',
        condicao: 'seminovo',
        categoria: 'roupas_acessorios',
        preco_usuario: 200,
        observacoes_usuario: '',
        fotos: ['https://proj.supabase.co/storage/v1/object/public/produtos/user-1/p-del/m1.jpg'],
        status: 'pronto',
        sync_status: 'synced',
      },
      'user-1'
    );

    await service.deleteLocalProduct('user-1', 'p-del');
    expect(await service.getProduct('user-1', 'p-del')).toBeNull();

    const firstAttempt = await service.syncNow('user-1', 'wifi_and_cellular', NET_WIFI);
    expect(softDeletes).toEqual(['p-del']);
    expect(removedPathsCalls).toHaveLength(1);
    expect(firstAttempt.lastError).toContain('RLS');
    expect(firstAttempt.pendingCount).toBe(1);

    failStorageRemove = false;
    const secondAttempt = await service.syncNow('user-1', 'wifi_and_cellular', NET_WIFI, {
      manualTrigger: true,
    });
    expect(secondAttempt.lastError).toBeNull();
    expect(secondAttempt.pendingCount).toBe(0);
    raw.close();
  });

  it('pullDelta atualiza cursor sync_rev, aplica tombstones e protege itens dirty locais', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter } = createFakeMedia();
    const { transport } = createFakeTransport({
      pullDelta: async (_userId, afterRev) => {
        expect(afterRev).toBe(0);
        return [
          {
            id: 'p-remote-new',
            created_at: '2026-12-01T10:00:00Z',
            updated_at: '2026-12-01T10:01:00Z',
            sync_rev: 15,
            user_id: 'user-1',
            nome: 'Bolsa Remota',
            condicao: 'novo',
            categoria: 'roupas_acessorios',
            preco_usuario: 300,
            observacoes_usuario: '',
            fotos: ['https://cdn/bolsa.jpg'],
            status: 'pronto',
            sync_status: 'synced',
          },
          {
            id: 'p-dirty-local',
            created_at: '2026-12-01T09:00:00Z',
            updated_at: '2026-12-01T09:30:00Z',
            sync_rev: 18,
            user_id: 'user-1',
            nome: 'Versão Antiga Servidor',
            condicao: 'usado',
            categoria: 'diversos',
            preco_usuario: 999,
            observacoes_usuario: '',
            fotos: [],
            status: 'pendente',
            sync_status: 'synced',
          },
          {
            id: 'p-tombstone',
            created_at: '2026-12-01T08:00:00Z',
            updated_at: '2026-12-01T09:40:00Z',
            deleted_at: '2026-12-01T09:40:00Z',
            sync_rev: 20,
            user_id: 'user-1',
            nome: 'Apagado Remoto',
            condicao: 'usado',
            categoria: 'diversos',
            preco_usuario: 50,
            observacoes_usuario: '',
            fotos: [],
            status: 'pendente',
            sync_status: 'synced',
          },
        ];
      },
    });
    const service = new CatalogSyncService(db, transport, adapter);

    await db.upsertProduct(
      {
        id: 'p-dirty-local',
        created_at: '2026-12-01T09:00:00Z',
        nome: 'Edição Local Protegida',
        condicao: 'usado',
        categoria: 'diversos',
        preco_usuario: 80,
        observacoes_usuario: '',
        fotos: [],
        status: 'pendente',
        sync_status: 'dirty',
      },
      'user-1'
    );
    await db.upsertProduct(
      {
        id: 'p-tombstone',
        created_at: '2026-12-01T08:00:00Z',
        nome: 'Apagado Remoto',
        condicao: 'usado',
        categoria: 'diversos',
        preco_usuario: 50,
        observacoes_usuario: '',
        fotos: [],
        status: 'pendente',
        sync_status: 'synced',
      },
      'user-1'
    );

    const summary = await service.syncNow('user-1', 'hybrid', NET_WIFI);
    expect(summary.pulledRows).toBe(3);
    expect(await db.getSyncCursor('user-1')).toBe(20);
    expect((await service.getProduct('user-1', 'p-remote-new'))?.nome).toBe('Bolsa Remota');
    expect((await service.getProduct('user-1', 'p-dirty-local'))?.nome).toBe(
      'Edição Local Protegida'
    );
    expect(await service.getProduct('user-1', 'p-tombstone')).toBeNull();
    raw.close();
  });

  it('suporta forceCellular, already_syncing, abortAllSyncs, portal cativo, bloqueio causal e MAX_SYNC_ATTEMPTS', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter } = createFakeMedia();
    let captiveDetected = false;
    let releaseSlowUpload!: () => void;

    const { transport, uploadedPaths, aiCalls } = createFakeTransport({
      uploadPhoto: async ({ remotePath }) => {
        uploadedPaths.push(remotePath);
        await new Promise<void>((resolve) => {
          releaseSlowUpload = resolve;
        });
        return { publicUrl: `https://cdn/${remotePath}` };
      },
    });

    const service = new CatalogSyncService(db, transport, adapter, (detected) => {
      captiveDetected = detected;
    });

    await service.createLocalProduct('user-1', {
      nome: 'Item Forçado 4G',
      condicao: 'novo',
      categoria: 'eletronicos',
      preco_usuario: 500,
      observacoes_usuario: '',
      fotos: ['file:///cache/raw.jpg'],
      requestAi: false,
    });

    // Inicia upload no 4G via forceCellular e testa concorrência `already_syncing` + `abortAllSyncs`
    const syncPromise = service.syncNow('user-1', 'hybrid', NET_4G, {
      manualTrigger: true,
      forceCellular: true,
    });
    await new Promise((r) => setTimeout(r, 5));

    const concurrent = await service.syncNow('user-1', 'hybrid', NET_4G);
    expect(concurrent.blockedReason).toBe('already_syncing');

    service.abortAllSyncs();
    releaseSlowUpload();
    await expect(syncPromise).rejects.toThrow('cancelada');

    // Novo serviço para testar bloqueio causal (create falha -> enrich_ai não roda) + portal cativo + MAX_SYNC_ATTEMPTS
    const { db: db2, raw: raw2 } = createInMemoryLocalDb();
    const { transport: failTransport, aiCalls: aiCalls2 } = createFakeTransport({
      upsertProduct: async () => {
        const err = new Error('Portal cativo detectado') as Error & {
          statusCode?: number;
          errorCode?: string;
        };
        err.statusCode = 502;
        err.errorCode = 'captive_portal';
        throw err;
      },
    });
    const service2 = new CatalogSyncService(db2, failTransport, adapter, (detected) => {
      captiveDetected = detected;
    });

    const prod = await service2.createLocalProduct('user-2', {
      nome: 'Item Causal',
      condicao: 'seminovo',
      categoria: 'diversos',
      preco_usuario: 100,
      observacoes_usuario: '',
      fotos: ['https://cdn/ok.jpg'],
      requestAi: true,
    });

    for (let i = 0; i < MAX_SYNC_ATTEMPTS; i += 1) {
      await db2.resetAllRetries('user-2');
      await service2.syncNow('user-2', 'wifi_and_cellular', NET_WIFI);
    }

    expect(captiveDetected).toBe(true);
    expect(aiCalls).toHaveLength(0);
    expect(aiCalls2).toHaveLength(0);
    const diag = await service2.getQueueDiagnostics('user-2');
    const createDiag = diag.find((d) => d.produto_id === prod.id && d.operation === 'create');
    expect(createDiag?.attempts).toBe(MAX_SYNC_ATTEMPTS);
    expect(createDiag?.next_retry_at).toBe(Number.MAX_SAFE_INTEGER);

    raw.close();
    raw2.close();
  });
});
