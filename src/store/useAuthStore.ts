import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { createURL, parse } from 'expo-linking';

import { getCatalogSyncService } from '@/data/catalogService';
import { runAppLogoutPurge } from '@/data/localPurge';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { useDraftStore } from './useDraftStore';
import { useProductStore } from './useProductStore';

export interface AuthState {
  user: User | null;
  session: Session | null;
  isInitialized: boolean;
  isLoading: boolean;
  /** True quando o refresh token expirou involuntariamente (preserva SQLite local para re-login) */
  sessionExpiredLocked: boolean;
  error: string | null;

  initAuth: () => Promise<() => void>;
  getPendingUnsyncedCount: () => Promise<number>;
  signInWithEmail: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signUpWithEmail: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; requiresEmailConfirmation?: boolean; error?: string }>;
  signOut: () => Promise<void>;
  handleDeepLink: (url: string) => Promise<{ success: boolean; error?: string }>;
  clearError: () => void;
}

let authSubscriptionCleanup: (() => void) | null = null;
let explicitSignOutInProgress = false;

/**
 * Tradutor e sanitizador defensivo de mensagens de erro de autenticação.
 */
export function traduzirErroAuth(err: unknown): string {
  if (!err) return 'Ocorreu um erro inesperado. Tente novamente.';

  const errObj = err as { message?: string; msg?: string; error_description?: string };
  const rawMsg =
    typeof err === 'string'
      ? err
      : errObj?.message || errObj?.msg || errObj?.error_description || '';
  const msg = rawMsg.toLowerCase();

  if (
    msg.includes('rate limit') ||
    msg.includes('over_email_send_rate_limit') ||
    msg.includes('too many requests')
  ) {
    return 'Limite de envio de e-mails atingido temporariamente no Supabase. Aguarde alguns minutos ou confirme o usuário pelo painel.';
  }

  if (msg.includes('email not confirmed') || msg.includes('email_not_confirmed')) {
    return 'E-mail ainda não confirmado. Verifique sua caixa de entrada (ou spam) para ativar a conta antes de entrar.';
  }

  if (
    msg.includes('invalid login credentials') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid_grant')
  ) {
    return 'E-mail ou senha incorretos. Verifique os dados digitados.';
  }

  if (
    msg.includes('user already registered') ||
    msg.includes('already exists') ||
    msg.includes('email_exists')
  ) {
    return 'Este e-mail já está cadastrado. Toque em "Entrar" abaixo para acessar sua conta.';
  }

  if (msg.includes('password should be at least')) {
    return 'A senha deve conter no mínimo 6 caracteres.';
  }

  if (
    rawMsg.includes('HTTP ') ||
    rawMsg.includes('Cloudflare') ||
    rawMsg.includes('Portal Cativo') ||
    rawMsg.includes('Acesso bloqueado') ||
    rawMsg.includes('Rede Wi-Fi interceptou') ||
    rawMsg.includes('dados móveis') ||
    rawMsg.includes('Tempo limite excedido')
  ) {
    return rawMsg;
  }

  if (
    msg.includes('unexpected character') ||
    msg.includes('json parse error') ||
    msg.includes('syntaxerror')
  ) {
    return 'Instabilidade temporária no servidor ou na conexão de rede. Verifique sua internet e tente novamente.';
  }

  if (msg.includes('network request failed') || msg.includes('failed to fetch')) {
    return 'Falha de conexão com a internet. Verifique sua rede e tente novamente.';
  }

  return rawMsg || 'Falha na autenticação. Tente novamente.';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  session: null,
  isInitialized: false,
  isLoading: false,
  sessionExpiredLocked: false,
  error: null,

  initAuth: async () => {
    if (!isSupabaseConfigured) {
      set({ isInitialized: true });
      return () => {};
    }

    if (authSubscriptionCleanup) {
      authSubscriptionCleanup();
      authSubscriptionCleanup = null;
    }

    try {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();
      if (!error && session) {
        set({
          session,
          user: session.user,
          isInitialized: true,
          sessionExpiredLocked: false,
        });
      } else {
        set({ session: null, user: null, isInitialized: true });
      }
    } catch {
      set({ session: null, user: null, isInitialized: true });
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // Proteção contra perda de dados offline: se SIGNED_OUT veio de expiração involuntária
      // de refresh token (não de signOut explícito), NÃO purga SQLite local!
      const wasInvoluntaryExpiry =
        event === 'SIGNED_OUT' && !explicitSignOutInProgress && Boolean(get().user);

      set({
        session,
        user: session?.user ?? null,
        isInitialized: true,
        sessionExpiredLocked: wasInvoluntaryExpiry ? true : Boolean(session) ? false : get().sessionExpiredLocked,
      });
    });

    authSubscriptionCleanup = () => {
      subscription.unsubscribe();
    };

    return authSubscriptionCleanup;
  },

  getPendingUnsyncedCount: async () => {
    const userId = get().user?.id;
    if (!userId) return 0;
    try {
      const service = await getCatalogSyncService();
      return await service.getUnsyncedCount(userId);
    } catch {
      return 0;
    }
  },

  signInWithEmail: async (email, password) => {
    if (!isSupabaseConfigured) {
      const msg = 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }

    set({ isLoading: true, error: null });

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        const friendlyError = traduzirErroAuth(error);
        set({ error: friendlyError, isLoading: false });
        return { success: false, error: friendlyError };
      }

      set({
        session: data.session,
        user: data.user,
        sessionExpiredLocked: false,
        isLoading: false,
        error: null,
      });

      return { success: true };
    } catch (err) {
      const msg = traduzirErroAuth(err);
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  signUpWithEmail: async (email, password) => {
    if (!isSupabaseConfigured) {
      const msg = 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }

    set({ isLoading: true, error: null });

    try {
      const redirectUrl = createURL('/') || 'postaaiapp://';

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: redirectUrl,
        },
      });

      if (error) {
        const friendlyError = traduzirErroAuth(error);
        set({ error: friendlyError, isLoading: false });
        return { success: false, error: friendlyError };
      }

      const requiresEmailConfirmation = !data.session;

      set({
        session: data.session,
        user: data.user,
        sessionExpiredLocked: false,
        isLoading: false,
        error: null,
      });

      return {
        success: true,
        requiresEmailConfirmation,
      };
    } catch (err) {
      const msg = traduzirErroAuth(err);
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  signOut: async () => {
    explicitSignOutInProgress = true;
    set({ isLoading: true });
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignora falha de rede ao deslogar para não reter usuário preso na tela
    } finally {
      // Purga completa e ordenada: aborta syncs, limpa cache expo-image,
      // remove media_queue/, trunca SQLite WAL + VACUUM e limpa Zustand
      await runAppLogoutPurge(() => {
        useProductStore.getState().resetProdutos();
        useDraftStore.getState().clearDraft();
      });

      explicitSignOutInProgress = false;
      set({
        user: null,
        session: null,
        sessionExpiredLocked: false,
        isLoading: false,
        error: null,
      });
    }
  },

  handleDeepLink: async (url: string) => {
    if (!url || !isSupabaseConfigured) {
      return { success: false };
    }

    const isAuthLink =
      url.includes('#access_token=') ||
      url.includes('?code=') ||
      url.includes('&code=') ||
      url.includes('token_hash=');

    if (!isAuthLink) {
      return { success: false };
    }

    set({ isLoading: true, error: null });

    try {
      if (url.includes('#')) {
        const hashPart = url.substring(url.indexOf('#') + 1);
        const params = new URLSearchParams(hashPart);
        const access_token = params.get('access_token');
        const refresh_token = params.get('refresh_token');

        if (access_token && refresh_token) {
          const { data, error } = await supabase.auth.setSession({
            access_token,
            refresh_token,
          });

          if (error) {
            const friendlyError = traduzirErroAuth(error);
            set({ error: friendlyError, isLoading: false });
            return { success: false, error: friendlyError };
          }

          set({
            session: data.session,
            user: data.session?.user ?? data.user ?? null,
            sessionExpiredLocked: false,
            isLoading: false,
            error: null,
          });
          return { success: true };
        }
      }

      const parsed = parse(url);
      const code = parsed.queryParams?.code;
      if (typeof code === 'string') {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) {
          const friendlyError = traduzirErroAuth(error);
          set({ error: friendlyError, isLoading: false });
          return { success: false, error: friendlyError };
        }

        set({
          session: data.session,
          user: data.session?.user ?? data.user ?? null,
          sessionExpiredLocked: false,
          isLoading: false,
          error: null,
        });
        return { success: true };
      }

      const token_hash = parsed.queryParams?.token_hash;
      const type = parsed.queryParams?.type;
      if (typeof token_hash === 'string') {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash,
          type: (type as 'email' | 'signup' | 'recovery' | 'invite' | 'magiclink') || 'email',
        });

        if (error) {
          const friendlyError = traduzirErroAuth(error);
          set({ error: friendlyError, isLoading: false });
          return { success: false, error: friendlyError };
        }

        set({
          session: data.session,
          user: data.session?.user ?? data.user ?? null,
          sessionExpiredLocked: false,
          isLoading: false,
          error: null,
        });
        return { success: true };
      }

      set({ isLoading: false });
      return { success: false };
    } catch (err) {
      const msg = traduzirErroAuth(err);
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  clearError: () => set({ error: null }),
}));
