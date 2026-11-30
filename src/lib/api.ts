import { decode } from 'base64-arraybuffer';
import { ImageManipulator, manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import {
  buildRemoteMediaPath,
  generateId,
  mapRowToProduto,
} from '@/domain/product';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { AiVoiceTone, Produto } from '@/types/product';

export function getApiBaseUrl(): string {
  return process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://supabase.co';
}

export interface ApiError {
  message: string;
  detail?: string;
}

export class ApiException extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public detail?: string
  ) {
    super(message);
    this.name = 'ApiException';
    Object.setPrototypeOf(this, ApiException.prototype);
  }
}

function normalizarUri(rawUri: string): string {
  if (Platform.OS === 'android' && !rawUri.startsWith('file://') && !rawUri.startsWith('content://')) {
    return `file://${rawUri}`;
  }
  return rawUri;
}

async function otimizarFotoParaUpload(uri: string): Promise<{ base64?: string; uri: string }> {
  const safeUri = normalizarUri(uri);
  try {
    const context = ImageManipulator.manipulate(safeUri);
    const initialRef = await context.renderAsync();

    if (initialRef.width > 1920 || initialRef.height > 1920) {
      if (initialRef.width >= initialRef.height) {
        context.resize({ width: 1920 });
      } else {
        context.resize({ height: 1920 });
      }
      const rendered = await context.renderAsync();
      const result = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.85,
        base64: true,
      });
      return { uri: result.uri, base64: result.base64 };
    }

    const result = await initialRef.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.85,
      base64: true,
    });
    return { uri: result.uri, base64: result.base64 };
  } catch {
    try {
      const fallback = await manipulateAsync(
        safeUri,
        [{ resize: { width: 1920 } }],
        { format: SaveFormat.JPEG, compress: 0.85, base64: true }
      );
      return { uri: fallback.uri, base64: fallback.base64 };
    } catch {
      return { uri: safeUri };
    }
  }
}

export interface EnviarProdutoParams {
  nome: string;
  condicao: Produto['condicao'];
  categoria: Produto['categoria'];
  observacoes_usuario: string;
  preco_usuario: number;
  fotos: string[];
}

export async function cadastrarProduto(params: EnviarProdutoParams): Promise<Produto> {
  if (!isSupabaseConfigured) {
    throw new ApiException(
      'Supabase não configurado. Adicione EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_ANON_KEY no arquivo .env.',
      500
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new ApiException(
      'Sessão expirada ou usuário não autenticado. Entre novamente para cadastrar o produto.',
      401
    );
  }

  const produtoId = generateId();
  const uploadedUrls: string[] = [];
  const uploadedPaths: string[] = [];

  try {
    for (let i = 0; i < params.fotos.length; i++) {
      const optimized = await otimizarFotoParaUpload(params.fotos[i]);
      const filePath = buildRemoteMediaPath(user.id, produtoId, generateId());

      let arrayBuffer: ArrayBuffer;
      if (optimized.base64) {
        arrayBuffer = decode(optimized.base64);
      } else {
        const response = await fetch(optimized.uri);
        const blob = await response.blob();
        arrayBuffer = await blob.arrayBuffer();
      }

      const { error: uploadError } = await supabase.storage
        .from('produtos')
        .upload(filePath, arrayBuffer, { contentType: 'image/jpeg', upsert: false });

      if (uploadError) {
        throw new ApiException(`Erro no upload da foto ${i + 1}: ${uploadError.message}`);
      }

      const { data: publicUrlData } = supabase.storage.from('produtos').getPublicUrl(filePath);
      uploadedUrls.push(publicUrlData.publicUrl);
      uploadedPaths.push(filePath);
    }

    const { data: row, error: dbError } = await supabase
      .from('produtos')
      .insert({
        id: produtoId,
        user_id: user.id,
        nome: params.nome.trim(),
        condicao: params.condicao,
        categoria: params.categoria,
        preco_usuario: params.preco_usuario,
        observacoes_usuario: params.observacoes_usuario?.trim() || '',
        fotos: uploadedUrls,
        status: 'pendente',
      })
      .select()
      .single();

    if (dbError || !row) {
      throw new ApiException(`Erro ao salvar produto no banco: ${dbError?.message ?? 'sem retorno'}`);
    }

    return mapRowToProduto(row as Record<string, unknown>, { sync_status: 'synced' });
  } catch (error: unknown) {
    if (uploadedPaths.length > 0) {
      await supabase.storage.from('produtos').remove(uploadedPaths).catch(() => {});
    }
    if (error instanceof ApiException) throw error;
    throw new ApiException(
      error instanceof Error ? error.message : 'Falha inesperada ao cadastrar produto',
      500
    );
  }
}

export const enviarProduto = cadastrarProduto;

export async function obterProdutos(): Promise<Produto[]> {
  if (!isSupabaseConfigured) return [];
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return [];

  const { data, error } = await supabase
    .from('produtos')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) {
    throw new ApiException(`Erro ao obter produtos: ${error.message}`);
  }

  return (data || []).map((row) =>
    mapRowToProduto(row as Record<string, unknown>, { sync_status: 'synced' })
  );
}

export async function obterProduto(id: string): Promise<Produto> {
  const { data, error } = await supabase
    .from('produtos')
    .select('*')
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (error || !data) {
    throw new ApiException(error ? error.message : 'Produto não encontrado', 404);
  }

  return mapRowToProduto(data as Record<string, unknown>, { sync_status: 'synced' });
}

export interface TesteConexaoResult {
  success: boolean;
  status?: number;
  latencyMs: number;
  message: string;
}

export async function testarConexaoApi(): Promise<TesteConexaoResult> {
  if (!isSupabaseConfigured) {
    return {
      success: false,
      latencyMs: 0,
      message: 'Configure as credenciais do Supabase no arquivo .env para testar.',
    };
  }

  const startTime = Date.now();
  try {
    const { error } = await supabase.from('produtos').select('id', { count: 'exact', head: true });
    const latencyMs = Date.now() - startTime;

    if (error) {
      return { success: false, latencyMs, message: `Falha no Supabase: ${error.message}` };
    }

    return {
      success: true,
      status: 200,
      latencyMs,
      message: 'Conexão com a Nuvem Supabase estabelecida com sucesso!',
    };
  } catch (error: unknown) {
    const latencyMs = Date.now() - startTime;
    return {
      success: false,
      latencyMs,
      message: error instanceof Error ? error.message : 'Falha ao conectar com o Supabase Cloud.',
    };
  }
}

export interface EnriquecimentoIaResult {
  success: boolean;
  produto_id?: string;
  resultado?: {
    nome: string;
    descricao_curta: string;
    descricao_longa: string;
    categoria?: string;
    condicao_sugerida?: string;
    tags?: string[];
    preco_medio_mercado?: number;
    preco_sugerido?: number;
    justificativa_preco?: string;
  };
  error?: string;
}

export async function enriquecerProdutoComIa(
  produtoId: string,
  tomVoz: AiVoiceTone = 'Brechó'
): Promise<EnriquecimentoIaResult> {
  if (!isSupabaseConfigured) {
    return { success: false, error: 'Supabase não está configurado.' };
  }

  try {
    const { data, error } = await supabase.functions.invoke('enriquecer-produto', {
      body: { produto_id: produtoId, tom_voz: tomVoz },
    });

    if (error) {
      return { success: false, error: error.message || 'Falha ao processar anúncio com IA.' };
    }

    if (data?.error) {
      return { success: false, error: String(data.error) };
    }

    return { success: true, produto_id: data.produto_id, resultado: data.resultado };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Falha de comunicação com o servidor de IA.',
    };
  }
}
