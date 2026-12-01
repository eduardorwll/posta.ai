import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { createURL, parse } from 'expo-linking';

import { getCatalogSyncService } from '@/data/catalogService';
import { runAppLogoutPurge } from '@/data/localPurge';
import {
  createInitialAuthMachineState,
  deriveAuthFlags,
  transitionAuthState,
  type AuthMachineEvent,
  type AuthMachineState,
  type AuthPhase,
} from '@/domain/authState';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { useDraftStore } from './useDraftStore';
import { useProductStore } from './useProductStore';

export interface AuthState {
  authPhase: AuthPhase;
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
let initGeneration = 0;
let machineState: AuthMachineState<Session, User> = createInitialAuthMachineState<Session, User>();

function projectMachineToStore(state: AuthMachineState<Session, User>) {
  const flags = deriveAuthFlags(state);
  return {
    authPhase: state.phase,
    user: state.user,
    session: state.session,
    isInitialized: flags.isInitialized,
    isLoading: flags.isLoading,
    sessionExpiredLocked: flags.sessionExpiredLocked,
    error: state.error,
  };
}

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

export const useAuthStore = create<AuthState>((set, get) => {
  const dispatch = (event: AuthMachineEvent<Session, User>) => {
    machineState = transitionAuthState(machineState, event);
    set(projectMachineToStore(machineState));
    return machineState;
  };

  return {
    ...projectMachineToStore(machineState),

    initAuth: async () => {
      const currentGen = ++initGeneration;

      if (!isSupabaseConfigured) {
        dispatch({ type: 'BOOT_RESOLVED', session: null, user: null });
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

        if (currentGen !== initGeneration) {
          return () => {};
        }

        if (!error && session) {
          dispatch({ type: 'BOOT_RESOLVED', session, user: session.user });
        } else {
          dispatch({ type: 'BOOT_RESOLVED', session: null, user: null });
        }
      } catch {
        if (currentGen !== initGeneration) {
          return () => {};
        }
        dispatch({ type: 'BOOT_RESOLVED', session: null, user: null });
      }

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((event, session) => {
        if (currentGen !== initGeneration) return;
        dispatch({
          type: 'SUPABASE_EVENT',
          event,
          session,
          user: session?.user ?? null,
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
      if (machineState.phase === 'signing_out' || machineState.phase === 'authenticating') {
        return { success: false, error: 'Aguarde a operação de autenticação em andamento.' };
      }

      if (!isSupabaseConfigured) {
        const msg = 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }

      dispatch({ type: 'AUTH_STARTED' });

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (error || !data.session) {
          const friendlyError = traduzirErroAuth(error ?? 'Falha ao iniciar sessão.');
          dispatch({ type: 'AUTH_FAILED', error: friendlyError });
          return { success: false, error: friendlyError };
        }

        dispatch({
          type: 'AUTH_SUCCEEDED',
          session: data.session,
          user: data.user,
        });
        return { success: true };
      } catch (err) {
        const msg = traduzirErroAuth(err);
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }
    },

    signUpWithEmail: async (email, password) => {
      if (machineState.phase === 'signing_out' || machineState.phase === 'authenticating') {
        return { success: false, error: 'Aguarde a operação de autenticação em andamento.' };
      }

      if (!isSupabaseConfigured) {
        const msg = 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }

      dispatch({ type: 'AUTH_STARTED' });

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
          dispatch({ type: 'AUTH_FAILED', error: friendlyError });
          return { success: false, error: friendlyError };
        }

        if (!data.session) {
          dispatch({ type: 'EMAIL_CONFIRMATION_REQUIRED' });
          return { success: true, requiresEmailConfirmation: true };
        }

        dispatch({
          type: 'AUTH_SUCCEEDED',
          session: data.session,
          user: data.user,
        });

        return { success: true, requiresEmailConfirmation: false };
      } catch (err) {
        const msg = traduzirErroAuth(err);
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }
    },

    signOut: async () => {
      if (machineState.phase === 'signing_out') {
        return;
      }

      dispatch({ type: 'SIGN_OUT_STARTED' });
      try {
        await supabase.auth.signOut();
      } catch {
        // Ignora falha de rede ao deslogar para não reter usuário preso na tela
      } finally {
        await runAppLogoutPurge(() => {
          useProductStore.getState().resetProdutos();
          useDraftStore.getState().clearDraft();
        });
        dispatch({ type: 'SIGN_OUT_COMPLETED' });
      }
    },

    handleDeepLink: async (url: string) => {
      if (
        !url ||
        !isSupabaseConfigured ||
        machineState.phase === 'signing_out' ||
        machineState.phase === 'authenticating'
      ) {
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

      dispatch({ type: 'AUTH_STARTED' });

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

            if (error || !data.session) {
              const friendlyError = traduzirErroAuth(error ?? 'Link de sessão inválido.');
              dispatch({ type: 'AUTH_FAILED', error: friendlyError });
              return { success: false, error: friendlyError };
            }

            dispatch({
              type: 'AUTH_SUCCEEDED',
              session: data.session,
              user: data.session.user ?? data.user ?? null,
            });
            return { success: true };
          }
        }

        const parsed = parse(url);
        const code = parsed.queryParams?.code;
        if (typeof code === 'string') {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Código de autenticação inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }

          dispatch({
            type: 'AUTH_SUCCEEDED',
            session: data.session,
            user: data.session.user ?? data.user ?? null,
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

          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Token de confirmação inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }

          dispatch({
            type: 'AUTH_SUCCEEDED',
            session: data.session,
            user: data.session.user ?? data.user ?? null,
          });
          return { success: true };
        }

        // Fallthrough (ex.: #access_token sem refresh_token) restaura fase anterior sem travar
        dispatch({ type: 'AUTH_CANCELLED' });
        return { success: false };
      } catch (err) {
        const msg = traduzirErroAuth(err);
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }
    },

    clearError: () => {
      dispatch({ type: 'CLEAR_ERROR' });
    },
  };
});
