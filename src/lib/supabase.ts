import { createClient } from '@supabase/supabase-js';

import { createDefensiveFetch } from './defensiveFetch';
import { createExpoSecureAuthStorage } from './secureAuthStorage';

export const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const supabaseAnonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();

/**
 * Validação defensiva de configuração:
 * Identifica se as variáveis de ambiente reais foram preenchidas no .env
 */
export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-anon-key')
);

const customFetch = createDefensiveFetch(fetch);

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder',
  {
    auth: {
      storage: createExpoSecureAuthStorage(),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    global: {
      fetch: customFetch,
    },
  }
);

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

/**
 * Diagnóstico read-only da chave Gemini configurada nos secrets da Edge Function
 * `enriquecer-produto` (zero consumo de tokens ou escrita no PostgreSQL).
 */
export async function verificarChaveGemini(): Promise<TesteConexaoResult> {
  if (!isSupabaseConfigured) {
    return {
      success: false,
      latencyMs: 0,
      message: 'Configure as credenciais do Supabase no arquivo .env para testar a IA.',
    };
  }

  const startTime = Date.now();
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        message: 'Sessão não autenticada. Entre na sua conta para verificar a chave de IA.',
      };
    }

    const { data, error } = await supabase.functions.invoke<{
      ok?: boolean;
      valid?: boolean;
      model?: string;
      displayName?: string;
      status?: number;
      error?: string;
    }>('enriquecer-produto', {
      body: { action: 'verify_ai' },
    });

    const latencyMs = Date.now() - startTime;

    if (error) {
      return {
        success: false,
        latencyMs,
        message: error.message || 'Falha ao consultar a Edge Function de IA.',
      };
    }

    if (data?.valid) {
      return {
        success: true,
        status: 200,
        latencyMs,
        message: `Chave Gemini ativa (${data.model ?? data.displayName ?? 'gemini-3.5-flash-lite'}).`,
      };
    }

    return {
      success: false,
      status: data?.status,
      latencyMs,
      message:
        data?.error ||
        'Chave Gemini inválida, expirada ou sem permissão no Google AI Studio.',
    };
  } catch (error: unknown) {
    const latencyMs = Date.now() - startTime;
    return {
      success: false,
      latencyMs,
      message: error instanceof Error ? error.message : 'Falha ao validar a chave Gemini.',
    };
  }
}
