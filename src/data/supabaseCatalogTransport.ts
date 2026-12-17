import { mapRowToProduto } from '@/domain/product';
import type { AiVoiceTone, Produto } from '@/types/product';

export interface RemoteSyncError extends Error {
  statusCode?: number;
  errorCode?: string;
}

export function makeRemoteError(
  message: string,
  statusCode?: number,
  errorCode?: string
): RemoteSyncError {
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
  softDeleteProduct(
    id: string,
    userId: string,
    deletedAt: string,
    signal: AbortSignal
  ): Promise<void>;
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

export function inferPostgrestStatus(
  error: { code?: string; message?: string; status?: number } | null | undefined,
  hasData: boolean
): number | undefined {
  if (!error && !hasData) return 403; // RLS silencioso (0 linhas retornadas)
  if (typeof error?.status === 'number') return error.status;
  const code = error?.code ?? '';
  if (code === '42501') return 403; // insufficient_privilege / RLS
  if (code.startsWith('22') || code.startsWith('23')) return 400; // violação de tipo/constraint
  return undefined;
}

export function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw makeRemoteError('Sincronização cancelada.', undefined, 'aborted');
  }
}

export async function createSupabaseTransport(): Promise<CatalogRemoteTransport> {
  // Importa o módulo (não o cliente): cada método resolve o cliente vigente (troca de servidor em runtime).
  const { getSupabaseClient, isSupabaseConfigured } = await import('@/lib/supabase');

  return {
    async uploadPhoto({ remotePath, bytes, signal }) {
      checkAborted(signal);
      if (!isSupabaseConfigured()) {
        throw makeRemoteError('Supabase não configurado.', 500, 'not_configured');
      }
      const { error } = await getSupabaseClient().storage.from('produtos').upload(remotePath, bytes, {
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
      const { data } = getSupabaseClient().storage.from('produtos').getPublicUrl(remotePath);
      return { publicUrl: data.publicUrl };
    },

    async removePhotos(paths, signal) {
      checkAborted(signal);
      if (paths.length === 0) return { removedPaths: [] };
      const { data, error } = await getSupabaseClient().storage.from('produtos').remove(paths);
      if (error) {
        throw makeRemoteError(error.message, (error as { statusCode?: number }).statusCode);
      }
      return { removedPaths: (data || []).map((item) => item.name) };
    },

    async upsertProduct(produto, userId, signal) {
      checkAborted(signal);
      const { data, error } = await getSupabaseClient()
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

      const { data, error } = await getSupabaseClient()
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
      const { data, error } = await getSupabaseClient()
        .from('produtos')
        .update({ deleted_at: deletedAt })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .single();

      if (error || !data) {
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
      const { data, error } = await getSupabaseClient()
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
      const { data, error } = await getSupabaseClient().functions.invoke('enriquecer-produto', {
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
