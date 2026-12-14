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
  isPasswordActionPending: boolean;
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
  requestPasswordReset: (email: string) => Promise<{ success: boolean; error?: string }>;
  verifyRecoveryOtp: (
    email: string,
    token: string
  ) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
  cancelPasswordRecovery: () => Promise<void>;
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
    msg.includes('same_password') ||
    msg.includes('different from the old password') ||
    msg.includes('should be different from the old')
  ) {
    return 'A nova senha deve ser diferente da senha atual.';
  }

  if (
    msg.includes('token has expired or is invalid') ||
    (msg.includes('invalid') && (msg.includes('otp') || msg.includes('token')))
  ) {
    return 'Código inválido ou expirado. Confira os dígitos ou solicite um novo código.';
  }

  if (
    msg.includes('otp_expired') ||
    msg.includes('token has expired') ||
    msg.includes('email link is invalid or has expired') ||
    msg.includes('access_denied')
  ) {
    return 'Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.';
  }

  if (msg.includes('auth session missing') || msg.includes('session missing')) {
    return 'Sessão de recuperação inválida ou expirada. Solicite um novo link de recuperação.';
  }

  if (msg.includes('code verifier') || msg.includes('pkce')) {
    return 'Abra o link de recuperação no mesmo aparelho onde você solicitou a troca de senha, ou solicite um novo link.';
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

function firstQueryParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return typeof value === 'string' ? value : undefined;
}

export const useAuthStore = create<AuthState>((set, get) => {
  const dispatch = (event: AuthMachineEvent<Session, User>) => {
    machineState = transitionAuthState(machineState, event);
    set(projectMachineToStore(machineState));
    return machineState;
  };

  return {
    ...projectMachineToStore(machineState),
    isPasswordActionPending: false,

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

    requestPasswordReset: async (email) => {
      if (get().isPasswordActionPending || machineState.phase === 'signing_out') {
        return { success: false, error: 'Aguarde a operação em andamento.' };
      }

      if (!isSupabaseConfigured) {
        const msg = 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';
        return { success: false, error: msg };
      }

      set({ isPasswordActionPending: true });
      try {
        const redirectTo = createURL('/redefinir-senha');
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo,
        });

        if (error) {
          return { success: false, error: traduzirErroAuth(error) };
        }

        return { success: true };
      } catch (err) {
        return { success: false, error: traduzirErroAuth(err) };
      } finally {
        set({ isPasswordActionPending: false });
      }
    },

    verifyRecoveryOtp: async (email, token) => {
      if (
        get().isPasswordActionPending ||
        machineState.phase === 'signing_out' ||
        machineState.phase === 'authenticating'
      ) {
        return { success: false, error: 'Aguarde a verificação em andamento.' };
      }

      if (!isSupabaseConfigured) {
        return {
          success: false,
          error: 'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.',
        };
      }

      const normalizedToken = token.replace(/\D/g, '');
      if (normalizedToken.length < 6 || normalizedToken.length > 8) {
        return {
          success: false,
          error: 'Informe o código numérico de 6 a 8 dígitos enviado ao seu e-mail.',
        };
      }

      set({ isPasswordActionPending: true });
      dispatch({ type: 'RECOVERY_LINK_STARTED' });

      try {
        const { data, error } = await supabase.auth.verifyOtp({
          email: email.trim(),
          token: normalizedToken,
          type: 'recovery',
        });

        if (error || !data.session) {
          const friendlyError = traduzirErroAuth(
            error ?? 'Código inválido ou expirado. Solicite um novo código.'
          );
          dispatch({ type: 'AUTH_FAILED', error: friendlyError });
          return { success: false, error: friendlyError };
        }

        dispatch({
          type: 'RECOVERY_SESSION_READY',
          session: data.session,
          user: data.session.user ?? data.user ?? null,
        });
        return { success: true };
      } catch (err) {
        const msg = traduzirErroAuth(err);
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      } finally {
        set({ isPasswordActionPending: false });
      }
    },

    updatePassword: async (newPassword) => {
      if (get().isPasswordActionPending) {
        return { success: false, error: 'Aguarde a atualização da senha.' };
      }

      if (machineState.phase !== 'password_recovery' || !machineState.session) {
        return {
          success: false,
          error: 'Sessão de recuperação inválida ou expirada. Solicite um novo link.',
        };
      }

      set({ isPasswordActionPending: true });
      try {
        const { data, error } = await supabase.auth.updateUser({
          password: newPassword,
        });

        if (error) {
          return { success: false, error: traduzirErroAuth(error) };
        }

        dispatch({
          type: 'PASSWORD_UPDATED',
          session: machineState.session,
          user: data.user ?? machineState.user,
        });
        return { success: true };
      } catch (err) {
        return { success: false, error: traduzirErroAuth(err) };
      } finally {
        set({ isPasswordActionPending: false });
      }
    },

    cancelPasswordRecovery: async () => {
      if (machineState.phase !== 'password_recovery' && !machineState.pendingRecovery) {
        return;
      }

      try {
        // Encerra apenas a sessão temporária local, sem executar `runAppLogoutPurge` (protege SQLite offline)
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Ignora erro local e garante saída segura da tela de recuperação
      } finally {
        dispatch({ type: 'RECOVERY_CANCELLED' });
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

      const hashIndex = url.indexOf('#');
      const hashPart = hashIndex >= 0 ? url.substring(hashIndex + 1) : '';
      const hashParams = new URLSearchParams(hashPart);
      const parsed = parse(url);
      const queryParams = parsed.queryParams;

      const linkError =
        hashParams.get('error_code') ||
        firstQueryParam(queryParams?.error_code) ||
        hashParams.get('error_description') ||
        firstQueryParam(queryParams?.error_description) ||
        hashParams.get('error') ||
        firstQueryParam(queryParams?.error);

      if (linkError) {
        const friendlyError = traduzirErroAuth(linkError);
        dispatch({ type: 'AUTH_FAILED', error: friendlyError });
        return { success: false, error: friendlyError };
      }

      const access_token = hashParams.get('access_token');
      const refresh_token = hashParams.get('refresh_token');
      const code = firstQueryParam(queryParams?.code);
      const token_hash = firstQueryParam(queryParams?.token_hash);
      const queryType = firstQueryParam(queryParams?.type);
      const hashType = hashParams.get('type');

      const isAuthLink = Boolean(
        (access_token && refresh_token) || code || token_hash
      );

      if (!isAuthLink) {
        return { success: false };
      }

      const isRecoveryHint =
        hashType === 'recovery' ||
        queryType === 'recovery' ||
        url.includes('/redefinir-senha');

      dispatch({ type: isRecoveryHint ? 'RECOVERY_LINK_STARTED' : 'AUTH_STARTED' });

      const finishAuthSuccess = (
        nextSession: Session,
        nextUser: User | null,
        isRecoveryFlow: boolean
      ) => {
        if (isRecoveryFlow || machineState.phase === 'password_recovery') {
          dispatch({
            type: 'RECOVERY_SESSION_READY',
            session: nextSession,
            user: nextUser,
          });
        } else {
          dispatch({
            type: 'AUTH_SUCCEEDED',
            session: nextSession,
            user: nextUser,
          });
        }
      };

      try {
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

          finishAuthSuccess(data.session, data.session.user ?? data.user ?? null, isRecoveryHint);
          return { success: true };
        }

        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Código de autenticação inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }

          const redirectType = (data as { redirectType?: string }).redirectType;
          finishAuthSuccess(
            data.session,
            data.session.user ?? data.user ?? null,
            isRecoveryHint || redirectType === 'recovery'
          );
          return { success: true };
        }

        if (token_hash) {
          const otpType =
            (queryType as 'email' | 'signup' | 'recovery' | 'invite' | 'magiclink') ||
            (isRecoveryHint ? 'recovery' : 'email');
          const { data, error } = await supabase.auth.verifyOtp({
            token_hash,
            type: otpType,
          });

          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Token de confirmação inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }

          finishAuthSuccess(
            data.session,
            data.session.user ?? data.user ?? null,
            isRecoveryHint || otpType === 'recovery'
          );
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
