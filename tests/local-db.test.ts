import { describe, expect, it } from 'bun:test';

import { createInMemoryLocalDb } from './helpers/bunSqliteDriver';

describe('LocalDatabase (SQLite WAL real via bun:sqlite)', () => {
  it('inicializa tabelas, persiste produtos isolados por user_id e controla cursor sync_rev', async () => {
    const { db, raw } = createInMemoryLocalDb();
    await db.init();

    await db.upsertProduct(
      {
        id: 'p-a',
        created_at: '2026-11-30T10:00:00Z',
        updated_at: '2026-11-30T10:00:00Z',
        sync_rev: 10,
        user_id: 'user-a',
        nome: 'Jaqueta A',
        condicao: 'seminovo',
        categoria: 'roupas_acessorios',
        preco_usuario: 120,
        observacoes_usuario: '',
        fotos: ['https://cdn/a.jpg'],
        status: 'pendente',
        sync_status: 'synced',
      },
      'user-a'
    );

    await db.upsertProduct(
      {
        id: 'p-b',
        created_at: '2026-11-30T10:05:00Z',
        updated_at: '2026-11-30T10:05:00Z',
        sync_rev: 11,
        user_id: 'user-b',
        nome: 'Livro B',
        condicao: 'novo',
        categoria: 'livros',
        preco_usuario: 50,
        observacoes_usuario: '',
        fotos: [],
        status: 'pendente',
        sync_status: 'synced',
      },
      'user-b'
    );

    const listA = await db.listActiveProducts('user-a');
    expect(listA).toHaveLength(1);
    expect(listA[0].id).toBe('p-a');

    expect(await db.getSyncCursor('user-a')).toBe(0);
    await db.setSyncCursor('user-a', 42);
    expect(await db.getSyncCursor('user-a')).toBe(42);

    await db.purgeAllAndCheckpoint();
    expect(await db.listActiveProducts('user-a')).toHaveLength(0);
    expect(await db.listActiveProducts('user-b')).toHaveLength(0);
    expect(await db.getSyncCursor('user-a')).toBe(0);
    raw.close();
  });

  it('deduplica atualizações na outbox e contabiliza pendências de mídia', async () => {
    const { db, raw } = createInMemoryLocalDb();
    await db.init();

    await db.upsertProduct(
      {
        id: 'p-1',
        created_at: '2026-11-30T10:00:00Z',
        nome: 'Item',
        condicao: 'usado',
        categoria: 'diversos',
        preco_usuario: 30,
        observacoes_usuario: '',
        fotos: ['file:///media_queue/m1.jpg'],
        status: 'pendente',
        sync_status: 'dirty',
      },
      'u1'
    );

    await db.insertLocalPhoto({
      id: 'm1',
      produto_id: 'p-1',
      user_id: 'u1',
      local_path: 'file:///media_queue/m1.jpg',
      remote_path: 'u1/p-1/m1.jpg',
      remote_url: null,
      ordem: 0,
      upload_status: 'pending',
      last_error: null,
      created_at: '2026-11-30T10:00:00Z',
    });

    await db.enqueueOutbox({
      id: 'o-1',
      user_id: 'u1',
      produto_id: 'p-1',
      operation: 'update',
      payload_json: JSON.stringify({ preco_usuario: 35, nome: 'Editado Offline' }),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: 1000,
    });

    await db.enqueueOutbox({
      id: 'o-2',
      user_id: 'u1',
      produto_id: 'p-1',
      operation: 'update',
      payload_json: JSON.stringify({ preco_usuario: 40, fotos: ['https://cdn/m1.jpg'] }),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: 2000,
    });

    const due = await db.listDueOutbox('u1', 5000);
    expect(due).toHaveLength(1);
    expect(due[0].id).toBe('o-2');
    // Verifica merge preservando `nome` do primeiro patch enquanto atualiza `preco_usuario` e `fotos`
    expect(JSON.parse(due[0].payload_json)).toEqual({
      nome: 'Editado Offline',
      preco_usuario: 40,
      fotos: ['https://cdn/m1.jpg'],
    });
    expect(await db.getUnsyncedCount('u1')).toBe(2); // 1 foto + 1 outbox

    const diag = await db.getQueueDiagnostics('u1');
    expect(diag).toHaveLength(2);
    raw.close();
  });
});
