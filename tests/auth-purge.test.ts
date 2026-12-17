import { describe, expect, it } from 'bun:test';

import { executeExplicitLogoutPurge } from '@/data/localPurge';
import { createInMemoryLocalDb } from './helpers/bunSqliteDriver';

describe('executeExplicitLogoutPurge', () => {
  it('executa as 6 etapas em ordem estrita (abort -> image cache -> webview cookies -> media files -> SQLite -> stores)', async () => {
    const { db, raw } = createInMemoryLocalDb();
    await db.init();

    await db.upsertProduct(
      {
        id: 'p-secret',
        created_at: '2026-11-30T10:00:00Z',
        nome: 'Item Privado Vendedor A',
        condicao: 'novo',
        categoria: 'eletronicos',
        preco_usuario: 999,
        observacoes_usuario: '',
        fotos: [],
        status: 'pendente',
        sync_status: 'dirty',
      },
      'user-a'
    );

    const callOrder: string[] = [];

    await executeExplicitLogoutPurge({
      abortSyncs: () => {
        callOrder.push('abortSyncs');
      },
      clearImageCaches: async () => {
        callOrder.push('clearImageCaches');
      },
      clearWebViewCookies: async () => {
        callOrder.push('clearWebViewCookies');
      },
      purgeMediaFiles: () => {
        callOrder.push('purgeMediaFiles');
      },
      purgeDatabase: async () => {
        callOrder.push('purgeDatabase');
        await db.purgeAllAndCheckpoint();
      },
      resetStores: () => {
        callOrder.push('resetStores');
      },
    });

    expect(callOrder).toEqual([
      'abortSyncs',
      'clearImageCaches',
      'clearWebViewCookies',
      'purgeMediaFiles',
      'purgeDatabase',
      'resetStores',
    ]);
    expect(await db.listActiveProducts('user-a')).toHaveLength(0);
    expect(await db.getUnsyncedCount('user-a')).toBe(0);
    raw.close();
  });

  it('continua limpando SQLite e stores mesmo se limpeza de cache ou WebView cookies lançar erro', async () => {
    const { db, raw } = createInMemoryLocalDb();
    let storesReset = false;

    await executeExplicitLogoutPurge({
      abortSyncs: () => {},
      clearImageCaches: async () => {
        throw new Error('Activity unavailable');
      },
      clearWebViewCookies: async () => {
        throw new Error('CookieBridge unavailable');
      },
      purgeMediaFiles: () => {},
      purgeDatabase: async () => {
        await db.purgeAllAndCheckpoint();
      },
      resetStores: () => {
        storesReset = true;
      },
    });

    expect(storesReset).toBe(true);
    raw.close();
  });
});
