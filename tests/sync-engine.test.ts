import { describe, expect, it } from 'bun:test';

import {
  CatalogSyncService,
  type CatalogRemoteTransport,
  type MediaAdapter,
} from '@/data/catalogService';
import type { NetworkSnapshot } from '@/domain/syncPolicy';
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
  const removedPathsCalls: string[][] = [];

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
    softDeleteProduct: async () => {},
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

  return { transport, uploadedPaths, aiCalls, upserts, removedPathsCalls };
}

describe('CatalogSyncService (offline-first + política híbrida + RLS)', () => {
  it('cadastra offline, segura fotos + IA no 4G (modo hybrid) e conclui tudo ao entrar no Wi-Fi', async () => {
    const { db, raw } = createInMemoryLocalDb();
    const { adapter, deletedFiles } = createFakeMedia();
    const { transport, uploadedPaths, aiCalls, upserts } = createFakeTransport();
    const service = new CatalogSyncService(db, transport, adapter);

    // 1. Cadastro 100% offline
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

    // 2. Tentativa offline: nada sobe
    const offlineSummary = await service.syncNow('user-1', 'hybrid', NET_OFFLINE);
    expect(offlineSummary.blockedReason).toBe('offline');
    expect(uploadedPaths).toHaveLength(0);

    // 3. Conecta no 4G em modo HÍBRIDO: metadados sobem, mas foto aguarda Wi-Fi e IA fica travada!
    const cellularSummary = await service.syncNow('user-1', 'hybrid', NET_4G);
    expect(cellularSummary.pushedMutations).toBe(1); // apenas o create
    expect(uploadedPaths).toHaveLength(0); // foto segurou para Wi-Fi
    expect(aiCalls).toHaveLength(0); // IA NÃO rodou sem foto!
    expect(upserts[0].fotos).toEqual([]); // nunca envia file:// para o Postgres

    // 4. Entra no Wi-Fi: foto sobe com UUID, atualiza URLs remotas e dispara IA automaticamente!
    const wifiSummary = await service.syncNow('user-1', 'hybrid', NET_WIFI);
    expect(wifiSummary.uploadedPhotos).toBe(1);
    expect(uploadedPaths[0]).toMatch(/^user-1\/.+\/.+\.jpg$/);
    expect(deletedFiles).toHaveLength(1); // limpa cópia local só após confirmar upload
    expect(aiCalls).toEqual([criado.id]); // IA rodou com a foto já no Storage!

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
    expect(summary.pendingCount).toBe(1); // item NÃO foi descartado!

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

    expect(edited.status).toBe('pronto'); // eixo remoto preservado!
    expect(edited.sync_status).toBe('dirty'); // eixo local marcado sujo!
    expect(edited.preco_usuario).toBe(420);
    raw.close();
  });
});
