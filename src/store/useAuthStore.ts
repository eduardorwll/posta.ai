import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { createURL } from 'expo-linking';

import { getCatalogSyncService } from '@/data/catalogService';
import { runAppLogoutPurge } from '@/data/localPurge';
import { parseAuthDeepLink } from '@/domain/authDeepLink';
import { traduzirErroAuth } from '@/domain/authErrors';
import {
  createInitialAuthMachineState,
  deriveAuthFlags,
  transitionAuthState,
  type AuthMachineEvent,
  type AuthMachineState,
  type AuthPhase,
} from '@/domain/authState';
import {
  getSupabaseClient,
  isSupabaseConfigured,
  subscribeSupabaseClientChange,
} from '@/lib/supabase';
import { useDraftStore } from './useDraftStore';
import { useProductStore } from './useProductStore';
import { useServerProfileStore } from './useServerProfileStore';

export { traduzirErroAuth };

export interface AuthState {
  authPhase: AuthPhase;
  user: User | null;
  session: Session | null;
  isInitialized: boolean;
  isLoading: boolean;
  isPasswordActionPending: boolean;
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

const SUPABASE_MISSING_MSG =
  'Supabase não configurado. Verifique as variáveis de ambiente no arquivo .env.';

let authSubscriptionCleanup: (() => void) | null = null;
let clientChangeCleanup: (() => void) | null = null;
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

export const useAuthStore = create<AuthState>((set, get) => {
  const dispatch = (event: AuthMachineEvent<Session, User>) => {
    machineState = transitionAuthState(machineState, event);
    set(projectMachineToStore(machineState));
    return machineState;
  };

  const guardAuthEntry = (): { ok: true } | { ok: false; error: string } => {
    if (machineState.phase === 'signing_out' || machineState.phase === 'authenticating') {
      return { ok: false, error: 'Aguarde a operação de autenticação em andamento.' };
    }
    if (!isSupabaseConfigured()) {
      dispatch({ type: 'AUTH_FAILED', error: SUPABASE_MISSING_MSG });
      return { ok: false, error: SUPABASE_MISSING_MSG };
    }
    return { ok: true };
  };

  const finishRecoveryOrSession = (
    nextSession: Session,
    nextUser: User | null,
    isRecoveryFlow: boolean
  ) => {
    dispatch({
      type: isRecoveryFlow || machineState.phase === 'password_recovery'
        ? 'RECOVERY_SESSION_READY'
        : 'AUTH_SUCCEEDED',
      session: nextSession,
      user: nextUser,
    });
  };

  return {
    ...projectMachineToStore(machineState),
    isPasswordActionPending: false,

    initAuth: async () => {
      const currentGen = ++initGeneration;

      // Garante o ServerProfile carregado (cliente Supabase correto) antes de ler a sessão.
      await useServerProfileStore.getState().hydrate();
      if (currentGen !== initGeneration) return () => {};

      // Troca de servidor em runtime: encerra a sessão antiga e reinscreve no novo cliente.
      clientChangeCleanup?.();
      clientChangeCleanup = subscribeSupabaseClientChange(() => {
        dispatch({ type: 'SIGN_OUT_COMPLETED' });
        void get().initAuth();
      });

      if (!isSupabaseConfigured()) {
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
        } = await getSupabaseClient().auth.getSession();

        if (currentGen !== initGeneration) return () => {};

        dispatch({
          type: 'BOOT_RESOLVED',
          session: !error && session ? session : null,
          user: !error && session ? session.user : null,
        });
      } catch {
        if (currentGen !== initGeneration) return () => {};
        dispatch({ type: 'BOOT_RESOLVED', session: null, user: null });
      }

      const {
        data: { subscription },
      } = getSupabaseClient().auth.onAuthStateChange((event, session) => {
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

      return () => {
        authSubscriptionCleanup?.();
        clientChangeCleanup?.();
        clientChangeCleanup = null;
      };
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
      const gate = guardAuthEntry();
      if (!gate.ok) return { success: false, error: gate.error };

      dispatch({ type: 'AUTH_STARTED' });

      try {
        const { data, error } = await getSupabaseClient().auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (error || !data.session) {
          const friendlyError = traduzirErroAuth(error ?? 'Falha ao iniciar sessão.');
          dispatch({ type: 'AUTH_FAILED', error: friendlyError });
          return { success: false, error: friendlyError };
        }

        dispatch({ type: 'AUTH_SUCCEEDED', session: data.session, user: data.user });
        return { success: true };
      } catch (err) {
        const msg = traduzirErroAuth(err);
        dispatch({ type: 'AUTH_FAILED', error: msg });
        return { success: false, error: msg };
      }
    },

    signUpWithEmail: async (email, password) => {
      const gate = guardAuthEntry();
      if (!gate.ok) return { success: false, error: gate.error };

      dispatch({ type: 'AUTH_STARTED' });

      try {
        const redirectUrl = createURL('/') || 'postaaiapp://';
        const { data, error } = await getSupabaseClient().auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: redirectUrl },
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

        dispatch({ type: 'AUTH_SUCCEEDED', session: data.session, user: data.user });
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
      if (!isSupabaseConfigured()) {
        return { success: false, error: SUPABASE_MISSING_MSG };
      }

      set({ isPasswordActionPending: true });
      try {
        const redirectTo = createURL('/redefinir-senha');
        const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email.trim(), { redirectTo });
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
      if (!isSupabaseConfigured()) {
        return { success: false, error: SUPABASE_MISSING_MSG };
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
        const { data, error } = await getSupabaseClient().auth.verifyOtp({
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
        const { data, error } = await getSupabaseClient().auth.updateUser({ password: newPassword });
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
        await getSupabaseClient().auth.signOut({ scope: 'local' });
      } catch {
        // Ignora erro local e garante saída segura da tela de recuperação
      } finally {
        dispatch({ type: 'RECOVERY_CANCELLED' });
      }
    },

    signOut: async () => {
      if (machineState.phase === 'signing_out') return;
      dispatch({ type: 'SIGN_OUT_STARTED' });
      try {
        await getSupabaseClient().auth.signOut();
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
        !isSupabaseConfigured() ||
        machineState.phase === 'signing_out' ||
        machineState.phase === 'authenticating'
      ) {
        return { success: false };
      }

      const parsed = parseAuthDeepLink(url);
      if (parsed.kind === 'ignored') {
        return { success: false };
      }
      if (parsed.kind === 'error') {
        const friendlyError = traduzirErroAuth(parsed.rawError);
        dispatch({ type: 'AUTH_FAILED', error: friendlyError });
        return { success: false, error: friendlyError };
      }

      dispatch({ type: parsed.isRecovery ? 'RECOVERY_LINK_STARTED' : 'AUTH_STARTED' });

      try {
        if (parsed.kind === 'session_tokens') {
          const { data, error } = await getSupabaseClient().auth.setSession({
            access_token: parsed.accessToken,
            refresh_token: parsed.refreshToken,
          });
          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Link de sessão inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }
          finishRecoveryOrSession(
            data.session,
            data.session.user ?? data.user ?? null,
            parsed.isRecovery
          );
          return { success: true };
        }

        if (parsed.kind === 'pkce_code') {
          const { data, error } = await getSupabaseClient().auth.exchangeCodeForSession(parsed.code);
          if (error || !data.session) {
            const friendlyError = traduzirErroAuth(error ?? 'Código de autenticação inválido.');
            dispatch({ type: 'AUTH_FAILED', error: friendlyError });
            return { success: false, error: friendlyError };
          }
          const redirectType = (data as { redirectType?: string }).redirectType;
          finishRecoveryOrSession(
            data.session,
            data.session.user ?? data.user ?? null,
            parsed.isRecovery || redirectType === 'recovery'
          );
          return { success: true };
        }

        const { data, error } = await getSupabaseClient().auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: parsed.otpType,
        });
        if (error || !data.session) {
          const friendlyError = traduzirErroAuth(error ?? 'Token de confirmação inválido.');
          dispatch({ type: 'AUTH_FAILED', error: friendlyError });
          return { success: false, error: friendlyError };
        }
        finishRecoveryOrSession(
          data.session,
          data.session.user ?? data.user ?? null,
          parsed.isRecovery
        );
        return { success: true };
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
