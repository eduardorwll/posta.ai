import { mapRowToProduto } from '@/domain/product';
import type { Produto, SyncStatus } from '@/types/product';

export type SqlParam = string | number | null;

export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  getFirst<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
  getAll<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
}

export type LocalPhotoStatus = 'pending' | 'uploading' | 'uploaded' | 'error';

export interface LocalPhotoRecord {
  id: string;
  produto_id: string;
  user_id: string;
  local_path: string;
  remote_path: string;
  remote_url: string | null;
  ordem: number;
  upload_status: LocalPhotoStatus;
  last_error: string | null;
  created_at: string;
}

export type OutboxOperation = 'create' | 'update' | 'delete' | 'enrich_ai';

export interface OutboxRecord {
  id: string;
  user_id: string;
  produto_id: string;
  operation: OutboxOperation;
  payload_json: string;
  attempts: number;
  next_retry_at: number;
  last_error: string | null;
  created_at: number;
}

export interface QueueDiagnosticItem {
  id: string;
  produto_id: string;
  produto_nome: string;
  kind: 'outbox' | 'media';
  operation: string;
  attempts: number;
  last_error: string | null;
  next_retry_at: number | null;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS produtos_local (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_rev INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT NULL,
  nome TEXT NOT NULL DEFAULT '',
  condicao TEXT NOT NULL,
  categoria TEXT NOT NULL,
  preco_usuario REAL NOT NULL,
  observacoes_usuario TEXT NOT NULL DEFAULT '',
  fotos TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pendente',
  descricao_curta TEXT NULL,
  descricao_longa TEXT NULL,
  preco_medio_mercado REAL NULL,
  preco_minimo_mercado REAL NULL,
  preco_maximo_mercado REAL NULL,
  preco_sugerido REAL NULL,
  justificativa_preco TEXT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  sync_status TEXT NOT NULL DEFAULT 'synced',
  sync_error TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_produtos_local_user_created
  ON produtos_local(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fotos_locais (
  id TEXT PRIMARY KEY NOT NULL,
  produto_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  local_path TEXT NOT NULL,
  remote_path TEXT NOT NULL,
  remote_url TEXT NULL,
  ordem INTEGER NOT NULL DEFAULT 0,
  upload_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fotos_locais_produto
  ON fotos_locais(user_id, produto_id, ordem ASC);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  produto_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_due
  ON sync_outbox(user_id, next_retry_at ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

export class LocalDatabase {
  private initialized = false;

  constructor(private readonly driver: SqlDriver) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.driver.exec(SCHEMA_SQL);
    this.initialized = true;
  }

  async listActiveProducts(userId: string): Promise<Produto[]> {
    await this.init();
    const rows = await this.driver.getAll<Record<string, unknown>>(
      `SELECT p.*,
        (SELECT COUNT(*) FROM fotos_locais f
         WHERE f.produto_id = p.id
           AND f.user_id = p.user_id
           AND f.upload_status IN ('pending', 'uploading', 'error')) AS pending_media_count
       FROM produtos_local p
       WHERE p.user_id = ? AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC`,
      [userId]
    );
    return rows.map((row) => mapRowToProduto(row));
  }

  async getProduct(userId: string, produtoId: string): Promise<Produto | null> {
    await this.init();
    const row = await this.driver.getFirst<Record<string, unknown>>(
      `SELECT p.*,
        (SELECT COUNT(*) FROM fotos_locais f
         WHERE f.produto_id = p.id
           AND f.user_id = p.user_id
           AND f.upload_status IN ('pending', 'uploading', 'error')) AS pending_media_count
       FROM produtos_local p
       WHERE p.user_id = ? AND p.id = ? AND p.deleted_at IS NULL
       LIMIT 1`,
      [userId, produtoId]
    );
    return row ? mapRowToProduto(row) : null;
  }

  async upsertProduct(produto: Produto, userId: string): Promise<void> {
    await this.init();
    const now = new Date().toISOString();
    await this.driver.run(
      `INSERT INTO produtos_local (
        id, user_id, created_at, updated_at, sync_rev, deleted_at,
        nome, condicao, categoria, preco_usuario, observacoes_usuario,
        fotos, status, descricao_curta, descricao_longa,
        preco_medio_mercado, preco_minimo_mercado, preco_maximo_mercado,
        preco_sugerido, justificativa_preco, tags, sync_status, sync_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        updated_at = excluded.updated_at,
        sync_rev = CASE WHEN excluded.sync_rev > produtos_local.sync_rev THEN excluded.sync_rev ELSE produtos_local.sync_rev END,
        deleted_at = excluded.deleted_at,
        nome = excluded.nome,
        condicao = excluded.condicao,
        categoria = excluded.categoria,
        preco_usuario = excluded.preco_usuario,
        observacoes_usuario = excluded.observacoes_usuario,
        fotos = excluded.fotos,
        status = excluded.status,
        descricao_curta = excluded.descricao_curta,
        descricao_longa = excluded.descricao_longa,
        preco_medio_mercado = excluded.preco_medio_mercado,
        preco_minimo_mercado = excluded.preco_minimo_mercado,
        preco_maximo_mercado = excluded.preco_maximo_mercado,
        preco_sugerido = excluded.preco_sugerido,
        justificativa_preco = excluded.justificativa_preco,
        tags = excluded.tags,
        sync_status = excluded.sync_status,
        sync_error = excluded.sync_error`,
      [
        produto.id,
        userId,
        produto.created_at || now,
        produto.updated_at || now,
        produto.sync_rev ?? 0,
        produto.deleted_at ?? null,
        produto.nome ?? '',
        produto.condicao,
        produto.categoria,
        produto.preco_usuario,
        produto.observacoes_usuario ?? '',
        JSON.stringify(produto.fotos ?? []),
        produto.status,
        produto.descricao_curta ?? null,
        produto.descricao_longa ?? null,
        produto.preco_medio_mercado ?? null,
        produto.preco_minimo_mercado ?? null,
        produto.preco_maximo_mercado ?? null,
        produto.preco_sugerido ?? null,
        produto.justificativa_preco ?? null,
        JSON.stringify(produto.tags ?? []),
        produto.sync_status ?? 'synced',
        produto.sync_error ?? null,
      ]
    );
  }

  async updateSyncStatus(
    userId: string,
    produtoId: string,
    syncStatus: SyncStatus,
    syncError: string | null = null
  ): Promise<void> {
    await this.init();
    await this.driver.run(
      `UPDATE produtos_local SET sync_status = ?, sync_error = ? WHERE user_id = ? AND id = ?`,
      [syncStatus, syncError, userId, produtoId]
    );
  }

  async markProductDeleted(userId: string, produtoId: string, deletedAt: string): Promise<void> {
    await this.init();
    await this.driver.run(
      `UPDATE produtos_local
       SET deleted_at = ?, updated_at = ?, sync_status = 'dirty', sync_error = NULL
       WHERE user_id = ? AND id = ?`,
      [deletedAt, deletedAt, userId, produtoId]
    );
  }

  async insertLocalPhoto(photo: LocalPhotoRecord): Promise<void> {
    await this.init();
    await this.driver.run(
      `INSERT OR REPLACE INTO fotos_locais (
        id, produto_id, user_id, local_path, remote_path, remote_url,
        ordem, upload_status, last_error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        photo.id,
        photo.produto_id,
        photo.user_id,
        photo.local_path,
        photo.remote_path,
        photo.remote_url,
        photo.ordem,
        photo.upload_status,
        photo.last_error,
        photo.created_at,
      ]
    );
  }

  async listPhotosForProduct(userId: string, produtoId: string): Promise<LocalPhotoRecord[]> {
    await this.init();
    return this.driver.getAll<LocalPhotoRecord>(
      `SELECT * FROM fotos_locais WHERE user_id = ? AND produto_id = ? ORDER BY ordem ASC`,
      [userId, produtoId]
    );
  }

  async listPendingPhotos(userId: string): Promise<LocalPhotoRecord[]> {
    await this.init();
    return this.driver.getAll<LocalPhotoRecord>(
      `SELECT * FROM fotos_locais
       WHERE user_id = ? AND upload_status IN ('pending', 'error')
       ORDER BY created_at ASC, ordem ASC`,
      [userId]
    );
  }

  async updatePhotoStatus(
    userId: string,
    photoId: string,
    status: LocalPhotoStatus,
    remoteUrl: string | null = null,
    lastError: string | null = null
  ): Promise<void> {
    await this.init();
    await this.driver.run(
      `UPDATE fotos_locais
       SET upload_status = ?, remote_url = COALESCE(?, remote_url), last_error = ?
       WHERE user_id = ? AND id = ?`,
      [status, remoteUrl, lastError, userId, photoId]
    );
  }

  async deletePhotosForProduct(userId: string, produtoId: string): Promise<void> {
    await this.init();
    await this.driver.run(
      `DELETE FROM fotos_locais WHERE user_id = ? AND produto_id = ?`,
      [userId, produtoId]
    );
  }

  async enqueueOutbox(item: OutboxRecord): Promise<void> {
    await this.init();
    let payloadJson = item.payload_json;

    // Faz merge de patches parciais consecutivos para nunca perder alterações offline anteriores
    if (item.operation === 'update') {
      const existingUpdates = await this.driver.getAll<{ id: string; payload_json: string }>(
        `SELECT id, payload_json FROM sync_outbox
         WHERE user_id = ? AND produto_id = ? AND operation = 'update'
         ORDER BY created_at ASC`,
        [item.user_id, item.produto_id]
      );

      if (existingUpdates.length > 0) {
        const merged: Record<string, unknown> = {};
        for (const prev of existingUpdates) {
          try {
            const parsed = JSON.parse(prev.payload_json) as Record<string, unknown>;
            if (parsed && typeof parsed === 'object') Object.assign(merged, parsed);
          } catch {
            // Ignora payload corrompido anterior
          }
        }
        try {
          const nextParsed = JSON.parse(item.payload_json) as Record<string, unknown>;
          if (nextParsed && typeof nextParsed === 'object') Object.assign(merged, nextParsed);
          payloadJson = JSON.stringify(merged);
        } catch {
          payloadJson = item.payload_json;
        }

        await this.driver.run(
          `DELETE FROM sync_outbox WHERE user_id = ? AND produto_id = ? AND operation = 'update'`,
          [item.user_id, item.produto_id]
        );
      }
    }
    if (item.operation === 'enrich_ai') {
      await this.driver.run(
        `DELETE FROM sync_outbox WHERE user_id = ? AND produto_id = ? AND operation = 'enrich_ai'`,
        [item.user_id, item.produto_id]
      );
    }
    if (item.operation === 'delete') {
      await this.driver.run(
        `DELETE FROM sync_outbox WHERE user_id = ? AND produto_id = ? AND operation IN ('update', 'enrich_ai')`,
        [item.user_id, item.produto_id]
      );
    }
    await this.driver.run(
      `INSERT OR REPLACE INTO sync_outbox (
        id, user_id, produto_id, operation, payload_json,
        attempts, next_retry_at, last_error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        item.user_id,
        item.produto_id,
        item.operation,
        payloadJson,
        item.attempts,
        item.next_retry_at,
        item.last_error,
        item.created_at,
      ]
    );
  }

  async listDueOutbox(userId: string, nowMs: number): Promise<OutboxRecord[]> {
    await this.init();
    return this.driver.getAll<OutboxRecord>(
      `SELECT * FROM sync_outbox
       WHERE user_id = ? AND next_retry_at <= ?
       ORDER BY
         CASE operation
           WHEN 'create' THEN 1
           WHEN 'update' THEN 2
           WHEN 'enrich_ai' THEN 3
           WHEN 'delete' THEN 4
           ELSE 5
         END ASC,
         created_at ASC`,
      [userId, nowMs]
    );
  }

  async removeOutboxItem(userId: string, id: string): Promise<void> {
    await this.init();
    await this.driver.run(`DELETE FROM sync_outbox WHERE user_id = ? AND id = ?`, [userId, id]);
  }

  async recordOutboxError(
    userId: string,
    id: string,
    attempts: number,
    nextRetryAt: number,
    lastError: string
  ): Promise<void> {
    await this.init();
    await this.driver.run(
      `UPDATE sync_outbox
       SET attempts = ?, next_retry_at = ?, last_error = ?
       WHERE user_id = ? AND id = ?`,
      [attempts, nextRetryAt, lastError, userId, id]
    );
  }

  async resetAllRetries(userId: string): Promise<void> {
    await this.init();
    await this.driver.run(
      `UPDATE sync_outbox SET next_retry_at = 0 WHERE user_id = ?`,
      [userId]
    );
    await this.driver.run(
      `UPDATE fotos_locais SET upload_status = 'pending', last_error = NULL
       WHERE user_id = ? AND upload_status = 'error'`,
      [userId]
    );
  }

  async getSyncCursor(userId: string): Promise<number> {
    await this.init();
    const row = await this.driver.getFirst<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [`sync_rev:${userId}`]
    );
    const parsed = row ? Number(row.value) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  async setSyncCursor(userId: string, syncRev: number): Promise<void> {
    await this.init();
    await this.driver.run(
      `INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)`,
      [`sync_rev:${userId}`, String(syncRev)]
    );
  }

  async getUnsyncedCount(userId: string): Promise<number> {
    await this.init();
    const outboxRow = await this.driver.getFirst<{ total: number }>(
      `SELECT COUNT(*) AS total FROM sync_outbox WHERE user_id = ?`,
      [userId]
    );
    const photoRow = await this.driver.getFirst<{ total: number }>(
      `SELECT COUNT(*) AS total FROM fotos_locais
       WHERE user_id = ? AND upload_status IN ('pending', 'uploading', 'error')`,
      [userId]
    );
    return Number(outboxRow?.total ?? 0) + Number(photoRow?.total ?? 0);
  }

  async getQueueDiagnostics(userId: string): Promise<QueueDiagnosticItem[]> {
    await this.init();
    const outbox = await this.driver.getAll<{
      id: string;
      produto_id: string;
      produto_nome: string | null;
      operation: string;
      attempts: number;
      last_error: string | null;
      next_retry_at: number;
    }>(
      `SELECT o.id, o.produto_id, p.nome AS produto_nome, o.operation,
              o.attempts, o.last_error, o.next_retry_at
       FROM sync_outbox o
       LEFT JOIN produtos_local p ON p.id = o.produto_id AND p.user_id = o.user_id
       WHERE o.user_id = ?
       ORDER BY o.created_at ASC`,
      [userId]
    );

    const photos = await this.driver.getAll<{
      id: string;
      produto_id: string;
      produto_nome: string | null;
      upload_status: string;
      last_error: string | null;
    }>(
      `SELECT f.id, f.produto_id, p.nome AS produto_nome, f.upload_status, f.last_error
       FROM fotos_locais f
       LEFT JOIN produtos_local p ON p.id = f.produto_id AND p.user_id = f.user_id
       WHERE f.user_id = ? AND f.upload_status IN ('pending', 'uploading', 'error')
       ORDER BY f.created_at ASC`,
      [userId]
    );

    return [
      ...photos.map((p) => ({
        id: p.id,
        produto_id: p.produto_id,
        produto_nome: p.produto_nome || 'Produto sem título',
        kind: 'media' as const,
        operation: `foto (${p.upload_status})`,
        attempts: p.upload_status === 'error' ? 1 : 0,
        last_error: p.last_error,
        next_retry_at: null,
      })),
      ...outbox.map((o) => ({
        id: o.id,
        produto_id: o.produto_id,
        produto_nome: o.produto_nome || 'Produto sem título',
        kind: 'outbox' as const,
        operation: o.operation,
        attempts: o.attempts,
        last_error: o.last_error,
        next_retry_at: o.next_retry_at > 0 ? o.next_retry_at : null,
      })),
    ];
  }

  /**
   * Purga atômica total do banco local + truncamento de WAL e VACUUM
   * para impedir recuperação forense de dados em aparelhos compartilhados.
   */
  async purgeAllAndCheckpoint(): Promise<void> {
    await this.init();
    await this.driver.exec(`
      DELETE FROM sync_outbox;
      DELETE FROM fotos_locais;
      DELETE FROM produtos_local;
      DELETE FROM sync_meta;
      PRAGMA wal_checkpoint(TRUNCATE);
      VACUUM;
    `);
  }
}

let singletonDbPromise: Promise<LocalDatabase> | null = null;

/**
 * Abre o singleton do `expo-sqlite` no dispositivo móvel (lazy import para manter
 * `LocalDatabase` 100% testável no `bun test` via `bun:sqlite`).
 */
export async function getExpoLocalDatabase(): Promise<LocalDatabase> {
  if (!singletonDbPromise) {
    singletonDbPromise = (async () => {
      const SQLite = await import('expo-sqlite');
      const nativeDb = await SQLite.openDatabaseAsync('posta_ai_v2.db');
      const driver: SqlDriver = {
        exec: async (sql: string) => {
          await nativeDb.execAsync(sql);
        },
        run: async (sql: string, params: SqlParam[] = []) => {
          const result = await nativeDb.runAsync(sql, params);
          return { changes: result.changes };
        },
        getFirst: async <T>(sql: string, params: SqlParam[] = []) => {
          return nativeDb.getFirstAsync<T>(sql, params);
        },
        getAll: async <T>(sql: string, params: SqlParam[] = []) => {
          return nativeDb.getAllAsync<T>(sql, params);
        },
      };
      const db = new LocalDatabase(driver);
      await db.init();
      return db;
    })().catch((err) => {
      singletonDbPromise = null;
      throw err;
    });
  }
  return singletonDbPromise;
}
