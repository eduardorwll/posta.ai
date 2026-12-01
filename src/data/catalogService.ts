import {
  buildRemoteMediaPath,
  generateId,
  mapRowToProduto,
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
import {
  getExpoLocalDatabase,
  type LocalDatabase,
  type QueueDiagnosticItem,
} from '@/data/localDb';
import type {
  AiVoiceTone,
  NetworkPolicy,
  ProductCategory,
  ProductCondition,
  Produto,
} from '@/types/product';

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

export interface RemoteSyncError extends Error {
  statusCode?: number;
  errorCode?: string;
}

function makeRemoteError(message: string, statusCode?: number, errorCode?: string): RemoteSyncError {
  const err = new Error(message) as RemoteSyncError;
  err.statusCode = statusCode;
  err.errorCode = errorCode;
  return err;
}

export interface CatalogRemoteTransport {
  uploadPhoto(params: {
    remotePath: string;
    bytes: ArrayBuffer;
    signal: AbortSignal;
  }): Promise<{ publicUrl: string }>;
  removePhotos(paths: string[], signal: AbortSignal): Promise<{ removedPaths: string[] }>;
  upsertProduct(produto: Produto, userId: string, signal: AbortSignal): Promise<Produto>;
  updateProduct(
    id: string,
    userId: string,
    patch: Partial<Produto>,
    signal: AbortSignal
  ): Promise<Produto>;
  softDeleteProduct(id: string, userId: string, deletedAt: string, signal: AbortSignal): Promise<void>;
  pullDelta(userId: string, afterSyncRev: number, signal: AbortSignal): Promise<Produto[]>;
  enrichWithAi(
    produtoId: string,
    tomVoz: AiVoiceTone,
    signal: AbortSignal
  ): Promise<{
    nome?: string;
    descricao_curta?: string;
    descricao_longa?: string;
    preco_medio_mercado?: number;
    preco_minimo_mercado?: number;
    preco_maximo_mercado?: number;
    preco_sugerido?: number;
    justificativa_preco?: string;
    tags?: string[];
    status?: Produto['status'];
  }>;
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

function inferPostgrestStatus(
  error: { code?: string; message?: string; status?: number } | null | undefined,
  hasData: boolean
): number | undefined {
  if (!error && !hasData) return 403; // RLS silencioso (0 linhas retornadas)
  if (typeof error?.status === 'number') return error.status;
  const code = error?.code ?? '';
  if (code === '42501') return 403; // insufficient_privilege / RLS
  if (code.startsWith('22') || code.startsWith('23')) return 400; // violação de tipo/constraint
  // Sem código de erro SQL permanente: trata como transitório (rede/5xx) para permitir retry
  return undefined;
}

function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw makeRemoteError('Sincronização cancelada.', undefined, 'aborted');
  }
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

  /**
   * Cadastro otimista offline-first (< 50ms percebido):
   * 1. Otimiza e copia cada foto para `media_queue/{media_uuid}.jpg`.
   * 2. Persiste em `produtos_local` + `fotos_locais` + `sync_outbox`.
   */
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
      await this.db.enqueueOutbox({
        id: generateId(),
        user_id: userId,
        produto_id: produtoId,
        operation: 'enrich_ai',
        payload_json: JSON.stringify({ tom_voz: input.tomVoz ?? 'Brechó' }),
        attempts: 0,
        next_retry_at: 0,
        last_error: null,
        created_at: nowMs,
      });
    }

    return novoProduto;
  }

  /**
   * Edição otimista offline-first preservando o eixo remoto `status`.
   */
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

  /**
   * Exclusão otimista com tombstone `deleted_at` e limpeza dos arquivos pendentes em disco.
   */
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

      // 1. Upload de fotos locais pendentes (somente quando política de mídia permite)
      if (mediaDecision.allowed) {
        const pendingPhotos = await this.db.listPendingPhotos(userId);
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

            // Substitui a URI local pela URL pública no registro do produto local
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
              // Garante que a tabela remota receba as URLs atualizadas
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

            // Limpa cópia temporária em disco apenas após upload confirmado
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
      }

      // 2. Push ordenado causalmente da `sync_outbox` (create -> update -> enrich_ai -> delete)
      if (metaDecision.allowed) {
        const dueItems = await this.db.listDueOutbox(userId, Date.now());
        const failedProductIds = new Set<string>();

        for (const item of dueItems) {
          checkAborted(signal);
          if (failedProductIds.has(item.produto_id)) {
            // Preserva causalidade: não executa update/enrich_ai se operação anterior do mesmo item falhou
            continue;
          }
          try {
            if (item.operation === 'create') {
              const localProd = await this.db.getProduct(userId, item.produto_id);
              if (!localProd) {
                await this.db.removeOutboxItem(userId, item.id);
                continue;
              }
              await this.db.updateSyncStatus(userId, item.produto_id, 'syncing', null);

              // Envia apenas URLs remotas já confirmadas para nunca publicar caminhos `file://` no Postgres
              const remoteOnlyFotos = localProd.fotos.filter((u) => u.startsWith('http'));
              const echoed = await this.transport.upsertProduct(
                { ...localProd, fotos: remoteOnlyFotos },
                userId,
                signal
              );

              // Preserva fotos locais ainda pendentes para exibição na UI até concluírem upload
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
              pushedMutations += 1;
            } else if (item.operation === 'update') {
              const localProd = await this.db.getProduct(userId, item.produto_id);
              if (!localProd) {
                await this.db.removeOutboxItem(userId, item.id);
                continue;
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
                  fotos:
                    (localProd.pending_media_count ?? 0) > 0 ? localProd.fotos : echoed.fotos,
                  sync_status: (localProd.pending_media_count ?? 0) > 0 ? 'dirty' : 'synced',
                  sync_error: null,
                },
                userId
              );
              await this.db.removeOutboxItem(userId, item.id);
              pushedMutations += 1;
            } else if (item.operation === 'delete') {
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
              pushedMutations += 1;
            } else if (item.operation === 'enrich_ai') {
              const localProd = await this.db.getProduct(userId, item.produto_id);
              if (!localProd) {
                await this.db.removeOutboxItem(userId, item.id);
                continue;
              }
              // Gating obrigatório: só aciona IA quando 100% das fotos estiverem no Storage e item não publicado
              const aiCheck = canTriggerAiEnrichment(localProd, net);
              if (!aiCheck.allowed) {
                if (aiCheck.reason === 'already_published') {
                  await this.db.removeOutboxItem(userId, item.id);
                }
                // Mantém na fila (se offline/media_pending) sem incrementar erro nem queimar cota
                continue;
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
                  preco_minimo_mercado:
                    enriched.preco_minimo_mercado ?? localProd.preco_minimo_mercado,
                  preco_maximo_mercado:
                    enriched.preco_maximo_mercado ?? localProd.preco_maximo_mercado,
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
              pushedMutations += 1;
            }
          } catch (err) {
            const syncErr = err as RemoteSyncError;
            if (syncErr.errorCode === 'aborted') throw syncErr;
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
            lastError = msg;

            await this.db.recordOutboxError(userId, item.id, nextAttempts, nextRetryAt, msg);
            await this.db.updateSyncStatus(userId, item.produto_id, 'sync_error', msg);
            failedProductIds.add(item.produto_id);
          }
        }

        // 3. Delta Pull incremental via `sync_rev` monotônico
        checkAborted(signal);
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
        } catch (err) {
          const syncErr = err as RemoteSyncError;
          if (syncErr.errorCode === 'aborted') throw syncErr;
          lastError = syncErr.message || 'Falha ao buscar atualizações da nuvem.';
        }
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
}

async function createSupabaseTransport(): Promise<CatalogRemoteTransport> {
  const { isSupabaseConfigured, supabase } = await import('@/lib/supabase');

  return {
    async uploadPhoto({ remotePath, bytes, signal }) {
      checkAborted(signal);
      if (!isSupabaseConfigured) {
        throw makeRemoteError('Supabase não configurado.', 500, 'not_configured');
      }
      const { error } = await supabase.storage.from('produtos').upload(remotePath, bytes, {
        contentType: 'image/jpeg',
        upsert: false,
      });
      if (error) {
        // Idempotência: se o mesmo UUID já foi gravado em tentativa anterior, segue usando URL pública
        const lower = error.message.toLowerCase();
        if (!lower.includes('already exists') && !lower.includes('duplicate')) {
          throw makeRemoteError(error.message, (error as { statusCode?: number }).statusCode);
        }
      }
      const { data } = supabase.storage.from('produtos').getPublicUrl(remotePath);
      return { publicUrl: data.publicUrl };
    },

    async removePhotos(paths, signal) {
      checkAborted(signal);
      if (paths.length === 0) return { removedPaths: [] };
      const { data, error } = await supabase.storage.from('produtos').remove(paths);
      if (error) {
        throw makeRemoteError(error.message, (error as { statusCode?: number }).statusCode);
      }
      return { removedPaths: (data || []).map((item) => item.name) };
    },

    async upsertProduct(produto, userId, signal) {
      checkAborted(signal);
      const { data, error } = await supabase
        .from('produtos')
        .upsert(
          {
            id: produto.id,
            user_id: userId,
            nome: produto.nome ?? '',
            condicao: produto.condicao,
            categoria: produto.categoria,
            preco_usuario: produto.preco_usuario,
            observacoes_usuario: produto.observacoes_usuario ?? '',
            fotos: produto.fotos,
            status: produto.status,
            descricao_curta: produto.descricao_curta ?? null,
            descricao_longa: produto.descricao_longa ?? null,
          },
          { onConflict: 'id' }
        )
        .select()
        .single();

      if (error || !data) {
        throw makeRemoteError(
          error?.message || 'Supabase não confirmou gravação do produto (RLS).',
          inferPostgrestStatus(error, Boolean(data))
        );
      }
      return mapRowToProduto(data as Record<string, unknown>, { sync_status: 'synced' });
    },

    async updateProduct(id, userId, patch, signal) {
      checkAborted(signal);
      const payload: Record<string, unknown> = {};
      if (patch.nome !== undefined) payload.nome = patch.nome.trim();
      if (patch.condicao !== undefined) payload.condicao = patch.condicao;
      if (patch.categoria !== undefined) payload.categoria = patch.categoria;
      if (patch.preco_usuario !== undefined) payload.preco_usuario = patch.preco_usuario;
      if (patch.observacoes_usuario !== undefined) {
        payload.observacoes_usuario = patch.observacoes_usuario.trim();
      }
      if (patch.status !== undefined) payload.status = patch.status;
      if (patch.descricao_curta !== undefined) {
        payload.descricao_curta = patch.descricao_curta?.trim() || null;
      }
      if (patch.descricao_longa !== undefined) {
        payload.descricao_longa = patch.descricao_longa?.trim() || null;
      }
      if (patch.fotos !== undefined) payload.fotos = patch.fotos;
      if (patch.preco_medio_mercado !== undefined) {
        payload.preco_medio_mercado = patch.preco_medio_mercado;
      }
      if (patch.preco_sugerido !== undefined) payload.preco_sugerido = patch.preco_sugerido;

      const { data, error } = await supabase
        .from('produtos')
        .update(payload)
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error || !data) {
        throw makeRemoteError(
          error?.message || 'Atualização não confirmada pelo servidor (RLS).',
          inferPostgrestStatus(error, Boolean(data))
        );
      }
      return mapRowToProduto(data as Record<string, unknown>, { sync_status: 'synced' });
    },

    async softDeleteProduct(id, userId, deletedAt, signal) {
      checkAborted(signal);
      const { data, error } = await supabase
        .from('produtos')
        .update({ deleted_at: deletedAt })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .single();

      if (error || !data) {
        // Fallback caso o registro ainda não exista no servidor (criado e deletado 100% offline)
        if (error?.code === 'PGRST116') {
          return;
        }
        throw makeRemoteError(
          error?.message || 'Exclusão não confirmada pelo servidor (RLS).',
          inferPostgrestStatus(error, Boolean(data))
        );
      }
    },

    async pullDelta(userId, afterSyncRev, signal) {
      checkAborted(signal);
      const { data, error } = await supabase
        .from('produtos')
        .select('*')
        .eq('user_id', userId)
        .gt('sync_rev', afterSyncRev)
        .order('sync_rev', { ascending: true })
        .limit(200);

      if (error) {
        throw makeRemoteError(error.message, 500);
      }
      return (data || []).map((row) =>
        mapRowToProduto(row as Record<string, unknown>, { sync_status: 'synced' })
      );
    },

    async enrichWithAi(produtoId, tomVoz, signal) {
      checkAborted(signal);
      const { data, error } = await supabase.functions.invoke('enriquecer-produto', {
        body: { produto_id: produtoId, tom_voz: tomVoz },
      });

      if (error) {
        let msg = error.message;
        let status = 502;
        try {
          const ctx = (error as { context?: { status?: number; json?: () => Promise<any> } })
            .context;
          if (ctx?.status) status = ctx.status;
          if (ctx && typeof ctx.json === 'function') {
            const body = await ctx.json();
            msg = body?.error || body?.detalhes || msg;
          }
        } catch {
          // Guarda defensiva
        }
        throw makeRemoteError(msg || 'Falha ao enriquecer produto com IA.', status);
      }

      if (data?.error) {
        throw makeRemoteError(String(data.error), 500);
      }

      return data?.resultado || {};
    },
  };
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
