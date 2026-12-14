import {
  buildRemoteMediaPath,
  generateId,
} from '@/domain/product';
import {
  canSyncMedia,
  canSyncMetadata,
  canTriggerAiEnrichment,
  computeRetryDelayMs,
  isRetryableSyncError,
  MAX_SYNC_ATTEMPTS,
  type NetworkSnapshot,
  type SyncTriggerOptions,
} from '@/domain/syncPolicy';
import { getExpoLocalDatabase } from '@/data/expoSqlDriver';
import type {
  LocalDatabase,
  OutboxRecord,
  QueueDiagnosticItem,
} from '@/data/localDb';
import {
  checkAborted,
  createSupabaseTransport,
  makeRemoteError,
  type CatalogRemoteTransport,
  type RemoteSyncError,
} from '@/data/supabaseCatalogTransport';
import type {
  AiVoiceTone,
  NetworkPolicy,
  ProductCategory,
  ProductCondition,
  Produto,
} from '@/types/product';

export type { CatalogRemoteTransport, RemoteSyncError };

export interface CreateLocalProductInput {
  nome: string;
  condicao: ProductCondition;
  categoria: ProductCategory;
  preco_usuario: number;
  observacoes_usuario: string;
  fotos: string[];
  requestAi?: boolean;
  tomVoz?: AiVoiceTone;
}

export interface MediaAdapter {
  persistPhoto(rawUri: string, mediaId: string): Promise<{ mediaId: string; localUri: string }>;
  readBytes(localUri: string): Promise<ArrayBuffer>;
  deleteLocalFile(localUri: string): void;
}

export interface SyncRunSummary {
  uploadedPhotos: number;
  pushedMutations: number;
  pulledRows: number;
  pendingCount: number;
  blockedReason: string | null;
  lastError: string | null;
}

function extractStoragePathFromUrl(urlOrPath: string): string | null {
  const marker = '/storage/v1/object/public/produtos/';
  const idx = urlOrPath.indexOf(marker);
  if (idx !== -1) {
    return urlOrPath.substring(idx + marker.length);
  }
  if (!urlOrPath.startsWith('http') && !urlOrPath.startsWith('file://') && urlOrPath.includes('/')) {
    return urlOrPath;
  }
  return null;
}

/**
 * Módulo Profundo `CatalogSyncService` (APOSD):
 * Esconde toda a complexidade de SQLite WAL, Media Queue imutável, Outbox,
 * política de rede (Wi-Fi / 4G / Híbrido / Manual), RLS Echo e Delta Pull
 * atrás de uma interface semântica enxuta.
 */
export class CatalogSyncService {
  private activeAbortController: AbortController | null = null;
  private isSyncing = false;

  constructor(
    private readonly db: LocalDatabase,
    private readonly transport: CatalogRemoteTransport,
    private readonly media: MediaAdapter,
    private readonly onCaptivePortal?: (detected: boolean) => void
  ) {}

  abortAllSyncs(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.isSyncing = false;
  }

  async listProducts(userId: string): Promise<Produto[]> {
    return this.db.listActiveProducts(userId);
  }

  async getProduct(userId: string, produtoId: string): Promise<Produto | null> {
    return this.db.getProduct(userId, produtoId);
  }

  async getUnsyncedCount(userId: string): Promise<number> {
    return this.db.getUnsyncedCount(userId);
  }

  async getQueueDiagnostics(userId: string): Promise<QueueDiagnosticItem[]> {
    return this.db.getQueueDiagnostics(userId);
  }

  async createLocalProduct(userId: string, input: CreateLocalProductInput): Promise<Produto> {
    const produtoId = generateId();
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const localUris: string[] = [];

    for (let i = 0; i < input.fotos.length; i++) {
      const rawUri = input.fotos[i];
      const mediaId = generateId();
      const persisted = await this.media.persistPhoto(rawUri, mediaId);
      const isAlreadyRemote = persisted.localUri.startsWith('http');
      const remotePath = buildRemoteMediaPath(userId, produtoId, mediaId);

      await this.db.insertLocalPhoto({
        id: mediaId,
        produto_id: produtoId,
        user_id: userId,
        local_path: persisted.localUri,
        remote_path: remotePath,
        remote_url: isAlreadyRemote ? persisted.localUri : null,
        ordem: i,
        upload_status: isAlreadyRemote ? 'uploaded' : 'pending',
        last_error: null,
        created_at: nowIso,
      });

      localUris.push(persisted.localUri);
    }

    const pendingMediaCount = localUris.filter((u) => !u.startsWith('http')).length;

    const novoProduto: Produto = {
      id: produtoId,
      created_at: nowIso,
      updated_at: nowIso,
      sync_rev: 0,
      deleted_at: null,
      user_id: userId,
      nome: input.nome.trim(),
      condicao: input.condicao,
      categoria: input.categoria,
      preco_usuario: input.preco_usuario,
      observacoes_usuario: input.observacoes_usuario.trim(),
      fotos: localUris,
      status: 'pendente',
      tags: [],
      sync_status: 'dirty',
      pending_media_count: pendingMediaCount,
      sync_error: null,
    };

    await this.db.upsertProduct(novoProduto, userId);
    await this.db.enqueueOutbox({
      id: generateId(),
      user_id: userId,
      produto_id: produtoId,
      operation: 'create',
      payload_json: JSON.stringify({ produto_id: produtoId }),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: nowMs,
    });

    if (input.requestAi) {
      await this.enqueueAiEnrichment(userId, produtoId, input.tomVoz ?? 'Brechó');
    }

    return novoProduto;
  }

  async updateLocalProduct(
    userId: string,
    produtoId: string,
    patch: Partial<Produto>
  ): Promise<Produto> {
    const existing = await this.db.getProduct(userId, produtoId);
    if (!existing) {
      throw new Error('Produto não encontrado no catálogo local.');
    }

    const nowIso = new Date().toISOString();
    const updated: Produto = {
      ...existing,
      ...patch,
      nome: patch.nome !== undefined ? patch.nome.trim() : existing.nome,
      observacoes_usuario:
        patch.observacoes_usuario !== undefined
          ? patch.observacoes_usuario.trim()
          : existing.observacoes_usuario,
      updated_at: nowIso,
      sync_status: 'dirty',
      sync_error: null,
    };

    await this.db.upsertProduct(updated, userId);
    await this.db.enqueueOutbox({
      id: generateId(),
      user_id: userId,
      produto_id: produtoId,
      operation: 'update',
      payload_json: JSON.stringify(patch),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: Date.now(),
    });

    return updated;
  }

  async deleteLocalProduct(userId: string, produtoId: string): Promise<void> {
    const existing = await this.db.getProduct(userId, produtoId);
    const localPhotos = await this.db.listPhotosForProduct(userId, produtoId);
    const deletedAt = new Date().toISOString();

    const remotePathsToDelete = new Set<string>();
    for (const photo of localPhotos) {
      this.media.deleteLocalFile(photo.local_path);
      if (photo.upload_status === 'uploaded' && photo.remote_path) {
        remotePathsToDelete.add(photo.remote_path);
      }
    }
    for (const uri of existing?.fotos ?? []) {
      const path = extractStoragePathFromUrl(uri);
      if (path) remotePathsToDelete.add(path);
    }

    await this.db.deletePhotosForProduct(userId, produtoId);
    await this.db.markProductDeleted(userId, produtoId, deletedAt);

    await this.db.enqueueOutbox({
      id: generateId(),
      user_id: userId,
      produto_id: produtoId,
      operation: 'delete',
      payload_json: JSON.stringify({
        deleted_at: deletedAt,
        remote_paths: Array.from(remotePathsToDelete),
      }),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: Date.now(),
    });
  }

  async enqueueAiEnrichment(
    userId: string,
    produtoId: string,
    tomVoz: AiVoiceTone
  ): Promise<void> {
    await this.db.enqueueOutbox({
      id: generateId(),
      user_id: userId,
      produto_id: produtoId,
      operation: 'enrich_ai',
      payload_json: JSON.stringify({ tom_voz: tomVoz }),
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
      created_at: Date.now(),
    });
  }

  async syncNow(
    userId: string,
    policy: NetworkPolicy,
    net: NetworkSnapshot,
    options: SyncTriggerOptions = {}
  ): Promise<SyncRunSummary> {
    if (this.isSyncing) {
      return {
        uploadedPhotos: 0,
        pushedMutations: 0,
        pulledRows: 0,
        pendingCount: await this.db.getUnsyncedCount(userId),
        blockedReason: 'already_syncing',
        lastError: null,
      };
    }

    const metaDecision = canSyncMetadata(policy, net, options);
    const mediaDecision = canSyncMedia(policy, net, options);

    if (!metaDecision.allowed && !mediaDecision.allowed) {
      return {
        uploadedPhotos: 0,
        pushedMutations: 0,
        pulledRows: 0,
        pendingCount: await this.db.getUnsyncedCount(userId),
        blockedReason: metaDecision.reason,
        lastError: null,
      };
    }

    this.isSyncing = true;
    const controller = new AbortController();
    this.activeAbortController = controller;
    const { signal } = controller;

    let uploadedPhotos = 0;
    let pushedMutations = 0;
    let pulledRows = 0;
    let lastError: string | null = null;

    try {
      if (options.manualTrigger || options.forceCellular) {
        await this.db.resetAllRetries(userId);
      }

      if (mediaDecision.allowed) {
        const photoRes = await this.uploadPendingPhotos(userId, signal);
        uploadedPhotos = photoRes.uploadedPhotos;
        if (photoRes.lastError) lastError = photoRes.lastError;
      }

      if (metaDecision.allowed) {
        const outboxRes = await this.pushDueOutbox(userId, net, signal);
        pushedMutations = outboxRes.pushedMutations;
        if (outboxRes.lastError) lastError = outboxRes.lastError;

        const pullRes = await this.pullRemoteDelta(userId, signal);
        pulledRows = pullRes.pulledRows;
        if (pullRes.lastError) lastError = pullRes.lastError;
      }

      const pendingCount = await this.db.getUnsyncedCount(userId);
      const blockedReason = !mediaDecision.allowed && pendingCount > 0 ? mediaDecision.reason : null;

      return {
        uploadedPhotos,
        pushedMutations,
        pulledRows,
        pendingCount,
        blockedReason,
        lastError,
      };
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      this.isSyncing = false;
    }
  }

  private async uploadPendingPhotos(
    userId: string,
    signal: AbortSignal
  ): Promise<{ uploadedPhotos: number; lastError: string | null }> {
    const pendingPhotos = await this.db.listPendingPhotos(userId);
    let uploadedPhotos = 0;
    let lastError: string | null = null;

    for (const photo of pendingPhotos) {
      checkAborted(signal);
      try {
        await this.db.updatePhotoStatus(userId, photo.id, 'uploading', null, null);
        await this.db.updateSyncStatus(userId, photo.produto_id, 'uploading_media', null);

        const bytes = await this.media.readBytes(photo.local_path);
        const { publicUrl } = await this.transport.uploadPhoto({
          remotePath: photo.remote_path,
          bytes,
          signal,
        });

        checkAborted(signal);
        await this.db.updatePhotoStatus(userId, photo.id, 'uploaded', publicUrl, null);

        const prod = await this.db.getProduct(userId, photo.produto_id);
        if (prod) {
          const allPhotos = await this.db.listPhotosForProduct(userId, photo.produto_id);
          const resolvedUrls = allPhotos.map((p) => p.remote_url || p.local_path);
          await this.db.upsertProduct(
            {
              ...prod,
              fotos: resolvedUrls,
              sync_status: 'dirty',
            },
            userId
          );
          await this.db.enqueueOutbox({
            id: generateId(),
            user_id: userId,
            produto_id: photo.produto_id,
            operation: 'update',
            payload_json: JSON.stringify({ fotos: resolvedUrls }),
            attempts: 0,
            next_retry_at: 0,
            last_error: null,
            created_at: Date.now(),
          });
        }

        this.media.deleteLocalFile(photo.local_path);
        uploadedPhotos += 1;
      } catch (err) {
        const syncErr = err as RemoteSyncError;
        if (syncErr.errorCode === 'aborted') throw syncErr;
        if (syncErr.errorCode === 'captive_portal') {
          this.onCaptivePortal?.(true);
        }
        const msg = syncErr.message || 'Falha ao enviar foto.';
        lastError = msg;
        await this.db.updatePhotoStatus(userId, photo.id, 'error', null, msg);
        await this.db.updateSyncStatus(userId, photo.produto_id, 'sync_error', msg);
      }
    }

    return { uploadedPhotos, lastError };
  }

  private async pushDueOutbox(
    userId: string,
    net: NetworkSnapshot,
    signal: AbortSignal
  ): Promise<{ pushedMutations: number; lastError: string | null }> {
    const dueItems = await this.db.listDueOutbox(userId, Date.now());
    const failedProductIds = new Set<string>();
    let pushedMutations = 0;
    let lastError: string | null = null;

    for (const item of dueItems) {
      checkAborted(signal);
      if (failedProductIds.has(item.produto_id)) {
        continue;
      }
      try {
        const applied = await this.dispatchOutboxItem(userId, item, net, signal);
        if (applied) pushedMutations += 1;
      } catch (err) {
        const syncErr = err as RemoteSyncError;
        if (syncErr.errorCode === 'aborted') throw syncErr;
        lastError = await this.handleOutboxItemFailure(userId, item, syncErr);
        failedProductIds.add(item.produto_id);
      }
    }

    return { pushedMutations, lastError };
  }

  private async dispatchOutboxItem(
    userId: string,
    item: OutboxRecord,
    net: NetworkSnapshot,
    signal: AbortSignal
  ): Promise<boolean> {
    if (item.operation === 'create') {
      return this.pushCreateItem(userId, item, signal);
    }
    if (item.operation === 'update') {
      return this.pushUpdateItem(userId, item, signal);
    }
    if (item.operation === 'delete') {
      return this.pushDeleteItem(userId, item, signal);
    }
    if (item.operation === 'enrich_ai') {
      return this.pushEnrichAiItem(userId, item, net, signal);
    }
    return false;
  }

  private async pushCreateItem(
    userId: string,
    item: OutboxRecord,
    signal: AbortSignal
  ): Promise<boolean> {
    const localProd = await this.db.getProduct(userId, item.produto_id);
    if (!localProd) {
      await this.db.removeOutboxItem(userId, item.id);
      return false;
    }
    await this.db.updateSyncStatus(userId, item.produto_id, 'syncing', null);

    const remoteOnlyFotos = localProd.fotos.filter((u) => u.startsWith('http'));
    const echoed = await this.transport.upsertProduct(
      { ...localProd, fotos: remoteOnlyFotos },
      userId,
      signal
    );

    const mergedFotos = localProd.fotos.map((u, idx) =>
      u.startsWith('http') ? u : (echoed.fotos[idx] ?? u)
    );
    await this.db.upsertProduct(
      {
        ...echoed,
        fotos: mergedFotos.length > 0 ? mergedFotos : echoed.fotos,
        sync_status: (localProd.pending_media_count ?? 0) > 0 ? 'dirty' : 'synced',
        sync_error: null,
      },
      userId
    );
    await this.db.removeOutboxItem(userId, item.id);
    return true;
  }

  private async pushUpdateItem(
    userId: string,
    item: OutboxRecord,
    signal: AbortSignal
  ): Promise<boolean> {
    const localProd = await this.db.getProduct(userId, item.produto_id);
    if (!localProd) {
      await this.db.removeOutboxItem(userId, item.id);
      return false;
    }
    await this.db.updateSyncStatus(userId, item.produto_id, 'syncing', null);
    const rawPatch = JSON.parse(item.payload_json) as Partial<Produto>;
    const sanitizedPatch: Partial<Produto> = { ...rawPatch };
    if (sanitizedPatch.fotos) {
      sanitizedPatch.fotos = sanitizedPatch.fotos.filter((u) => u.startsWith('http'));
    }

    const echoed = await this.transport.updateProduct(
      item.produto_id,
      userId,
      sanitizedPatch,
      signal
    );

    await this.db.upsertProduct(
      {
        ...echoed,
        fotos: (localProd.pending_media_count ?? 0) > 0 ? localProd.fotos : echoed.fotos,
        sync_status: (localProd.pending_media_count ?? 0) > 0 ? 'dirty' : 'synced',
        sync_error: null,
      },
      userId
    );
    await this.db.removeOutboxItem(userId, item.id);
    return true;
  }

  private async pushDeleteItem(
    userId: string,
    item: OutboxRecord,
    signal: AbortSignal
  ): Promise<boolean> {
    const payload = JSON.parse(item.payload_json) as {
      deleted_at: string;
      remote_paths?: string[];
    };
    await this.transport.softDeleteProduct(
      item.produto_id,
      userId,
      payload.deleted_at,
      signal
    );
    if (payload.remote_paths && payload.remote_paths.length > 0) {
      const { removedPaths } = await this.transport.removePhotos(
        payload.remote_paths,
        signal
      );
      if (removedPaths.length < payload.remote_paths.length) {
        throw makeRemoteError(
          'Storage não confirmou remoção de todas as fotos (possível bloqueio RLS).',
          403,
          'storage_rls_mismatch'
        );
      }
    }
    await this.db.removeOutboxItem(userId, item.id);
    return true;
  }

  private async pushEnrichAiItem(
    userId: string,
    item: OutboxRecord,
    net: NetworkSnapshot,
    signal: AbortSignal
  ): Promise<boolean> {
    const localProd = await this.db.getProduct(userId, item.produto_id);
    if (!localProd) {
      await this.db.removeOutboxItem(userId, item.id);
      return false;
    }

    const aiCheck = canTriggerAiEnrichment(localProd, net);
    if (!aiCheck.allowed) {
      if (aiCheck.reason === 'already_published') {
        await this.db.removeOutboxItem(userId, item.id);
      }
      return false;
    }

    const payload = JSON.parse(item.payload_json) as { tom_voz?: AiVoiceTone };
    const enriched = await this.transport.enrichWithAi(
      item.produto_id,
      payload.tom_voz ?? 'Brechó',
      signal
    );

    await this.db.upsertProduct(
      {
        ...localProd,
        nome: enriched.nome || localProd.nome,
        descricao_curta: enriched.descricao_curta ?? localProd.descricao_curta,
        descricao_longa: enriched.descricao_longa ?? localProd.descricao_longa,
        preco_medio_mercado: enriched.preco_medio_mercado ?? localProd.preco_medio_mercado,
        preco_minimo_mercado: enriched.preco_minimo_mercado ?? localProd.preco_minimo_mercado,
        preco_maximo_mercado: enriched.preco_maximo_mercado ?? localProd.preco_maximo_mercado,
        preco_sugerido: enriched.preco_sugerido ?? localProd.preco_sugerido,
        justificativa_preco: enriched.justificativa_preco ?? localProd.justificativa_preco,
        tags: enriched.tags ?? localProd.tags,
        status: enriched.status ?? 'aguardando_aprovacao',
        sync_status: 'synced',
        sync_error: null,
      },
      userId
    );
    await this.db.removeOutboxItem(userId, item.id);
    return true;
  }

  private async handleOutboxItemFailure(
    userId: string,
    item: OutboxRecord,
    syncErr: RemoteSyncError
  ): Promise<string> {
    if (syncErr.errorCode === 'captive_portal') {
      this.onCaptivePortal?.(true);
    }

    const nextAttempts = item.attempts + 1;
    const retryable =
      isRetryableSyncError(syncErr.statusCode, syncErr.errorCode) &&
      nextAttempts < MAX_SYNC_ATTEMPTS;
    const nextRetryAt = retryable
      ? Date.now() + computeRetryDelayMs(item.attempts)
      : Number.MAX_SAFE_INTEGER;
    const msg = syncErr.message || 'Falha na sincronização com o Supabase.';

    await this.db.recordOutboxError(userId, item.id, nextAttempts, nextRetryAt, msg);
    await this.db.updateSyncStatus(userId, item.produto_id, 'sync_error', msg);
    return msg;
  }

  private async pullRemoteDelta(
    userId: string,
    signal: AbortSignal
  ): Promise<{ pulledRows: number; lastError: string | null }> {
    checkAborted(signal);
    let pulledRows = 0;

    try {
      const cursor = await this.db.getSyncCursor(userId);
      const remoteChanges = await this.transport.pullDelta(userId, cursor, signal);
      let maxRev = cursor;

      for (const remoteProd of remoteChanges) {
        checkAborted(signal);
        const currentLocal = await this.db.getProduct(userId, remoteProd.id);
        const hasPendingLocalChanges =
          currentLocal &&
          (currentLocal.sync_status === 'dirty' ||
            currentLocal.sync_status === 'uploading_media' ||
            (currentLocal.pending_media_count ?? 0) > 0);

        if (!hasPendingLocalChanges) {
          await this.db.upsertProduct(
            {
              ...remoteProd,
              sync_status: 'synced',
              sync_error: null,
            },
            userId
          );
        }

        if ((remoteProd.sync_rev ?? 0) > maxRev) {
          maxRev = remoteProd.sync_rev ?? maxRev;
        }
        pulledRows += 1;
      }

      if (maxRev > cursor) {
        await this.db.setSyncCursor(userId, maxRev);
      }

      return { pulledRows, lastError: null };
    } catch (err) {
      const syncErr = err as RemoteSyncError;
      if (syncErr.errorCode === 'aborted') throw syncErr;
      return {
        pulledRows,
        lastError: syncErr.message || 'Falha ao buscar atualizações da nuvem.',
      };
    }
  }
}

let singletonServicePromise: Promise<CatalogSyncService> | null = null;

export async function getCatalogSyncService(): Promise<CatalogSyncService> {
  if (!singletonServicePromise) {
    singletonServicePromise = (async () => {
      const [db, mediaMod, netMod, transport] = await Promise.all([
        getExpoLocalDatabase(),
        import('@/data/mediaQueue'),
        import('@/data/networkMonitor'),
        createSupabaseTransport(),
      ]);
      const media: MediaAdapter = {
        persistPhoto: mediaMod.persistPhotoToMediaQueue,
        readBytes: mediaMod.readLocalPhotoBytes,
        deleteLocalFile: mediaMod.deleteLocalMediaFile,
      };
      return new CatalogSyncService(db, transport, media, netMod.setCaptivePortalDetected);
    })().catch((err) => {
      singletonServicePromise = null;
      throw err;
    });
  }
  return singletonServicePromise;
}
