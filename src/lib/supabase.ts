import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { createDefensiveFetch } from './defensiveFetch';
import { createExpoSecureAuthStorage } from './secureAuthStorage';

/** Credenciais públicas do backend ativo (nunca `service_role`). */
export interface SupabaseConnection {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

const PLACEHOLDER_URL = 'https://placeholder.supabase.co';
const PLACEHOLDER_KEY = 'placeholder';

function normalizeConnection(input: Partial<SupabaseConnection> | null): SupabaseConnection | null {
  const supabaseUrl = (input?.supabaseUrl ?? '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = (input?.supabaseAnonKey ?? '').trim();
  if (!supabaseUrl || !supabaseAnonKey) return null;
  if (supabaseUrl.includes('your-project-id') || supabaseAnonKey.includes('your-anon-key')) {
    return null;
  }
  return { supabaseUrl, supabaseAnonKey };
}

/**
 * Seed opcional apenas em desenvolvimento. Em release (`!__DEV__`) o APK é genérico:
 * nenhuma credencial é lida do ambiente de build (ADR-0006).
 */
function readDevSeed(): SupabaseConnection | null {
  if (!__DEV__) return null;
  return normalizeConnection({
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  });
}

const customFetch = createDefensiveFetch(fetch);

function buildClient(connection: SupabaseConnection | null): SupabaseClient {
  return createClient(
    connection?.supabaseUrl ?? PLACEHOLDER_URL,
    connection?.supabaseAnonKey ?? PLACEHOLDER_KEY,
    {
      auth: {
        storage: createExpoSecureAuthStorage(),
        autoRefreshToken: Boolean(connection),
        persistSession: true,
        detectSessionInUrl: false,
      },
      global: { fetch: customFetch },
    }
  );
}

let activeConnection: SupabaseConnection | null = readDevSeed();
let activeClient: SupabaseClient = buildClient(activeConnection);
const clientListeners = new Set<() => void>();

/** Cliente Supabase vigente. NUNCA o capture em closure: chame a cada uso. */
export function getSupabaseClient(): SupabaseClient {
  return activeClient;
}

export function isSupabaseConfigured(): boolean {
  return activeConnection !== null;
}

/** URL do backend ativo (ou `null` sem pareamento). */
export function getActiveSupabaseUrl(): string | null {
  return activeConnection?.supabaseUrl ?? null;
}

/**
 * Recria o cliente para outro backend (ou `null` para desconfigurar).
 * Para o auto-refresh do cliente anterior e notifica os assinantes.
 */
export function reconfigureSupabaseClient(connection: SupabaseConnection | null): void {
  const next = normalizeConnection(connection);
  if (
    next?.supabaseUrl === activeConnection?.supabaseUrl &&
    next?.supabaseAnonKey === activeConnection?.supabaseAnonKey
  ) {
    return;
  }
  const previous = activeClient;
  activeConnection = next;
  activeClient = buildClient(next);
  void previous.auth.stopAutoRefresh();
  for (const listener of [...clientListeners]) listener();
}

/** Assina trocas de cliente (ex.: `useAuthStore` reinscreve `onAuthStateChange`). */
export function subscribeSupabaseClientChange(listener: () => void): () => void {
  clientListeners.add(listener);
  return () => {
    clientListeners.delete(listener);
  };
}

export interface TesteConexaoResult {
  success: boolean;
  status?: number;
  latencyMs: number;
  message: string;
}

export async function testarConexaoApi(): Promise<TesteConexaoResult> {
  if (!isSupabaseConfigured()) {
    return {
      success: false,
      latencyMs: 0,
      message: 'Conecte um servidor Supabase para testar.',
    };
  }

  const startTime = Date.now();
  try {
    const { error } = await getSupabaseClient().from('produtos').select('id', { count: 'exact', head: true });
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
  if (!isSupabaseConfigured()) {
    return {
      success: false,
      latencyMs: 0,
      message: 'Conecte um servidor Supabase para testar a IA.',
    };
  }

  const startTime = Date.now();
  try {
    const {
      data: { session },
    } = await getSupabaseClient().auth.getSession();

    if (!session?.access_token) {
      return {
        success: false,
        latencyMs: Date.now() - startTime,
        message: 'Sessão não autenticada. Entre na sua conta para verificar a chave de IA.',
      };
    }

    const { data, error } = await getSupabaseClient().functions.invoke<{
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
