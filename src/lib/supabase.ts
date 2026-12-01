import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

import { createDefensiveFetch } from './defensiveFetch';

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
      storage: AsyncStorage,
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
