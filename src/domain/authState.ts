export type AuthPhase =
  | 'booting'
  | 'unauthenticated'
  | 'awaiting_email_confirmation'
  | 'authenticating'
  | 'password_recovery'
  | 'authenticated'
  | 'session_expired_locked'
  | 'signing_out';

export type RestorableAuthPhase = Exclude<
  AuthPhase,
  'authenticating' | 'signing_out' | 'password_recovery'
>;

export type SupabaseAuthEventName =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | 'PASSWORD_RECOVERY'
  | string;

export interface AuthMachineState<TSession, TUser> {
  phase: AuthPhase;
  isInitialized: boolean;
  hasLockedOfflineData: boolean;
  pendingRecovery: boolean;
  returnPhaseOnCancel: RestorableAuthPhase;
  session: TSession | null;
  user: TUser | null;
  error: string | null;
}

export type AuthMachineEvent<TSession, TUser> =
  | { type: 'BOOT_RESOLVED'; session: TSession | null; user: TUser | null }
  | { type: 'AUTH_STARTED' }
  | { type: 'RECOVERY_LINK_STARTED' }
  | { type: 'AUTH_SUCCEEDED'; session: TSession; user: TUser | null }
  | { type: 'RECOVERY_SESSION_READY'; session: TSession; user: TUser | null }
  | { type: 'PASSWORD_UPDATED'; session?: TSession | null; user?: TUser | null }
  | { type: 'RECOVERY_CANCELLED' }
  | { type: 'EMAIL_CONFIRMATION_REQUIRED' }
  | { type: 'AUTH_FAILED'; error: string }
  | { type: 'AUTH_CANCELLED' }
  | { type: 'SIGN_OUT_STARTED' }
  | { type: 'SIGN_OUT_COMPLETED' }
  | {
      type: 'SUPABASE_EVENT';
      event: SupabaseAuthEventName;
      session: TSession | null;
      user: TUser | null;
    }
  | { type: 'CLEAR_ERROR' };

export function createInitialAuthMachineState<TSession, TUser>(): AuthMachineState<
  TSession,
  TUser
> {
  return {
    phase: 'booting',
    isInitialized: false,
    hasLockedOfflineData: false,
    pendingRecovery: false,
    returnPhaseOnCancel: 'unauthenticated',
    session: null,
    user: null,
    error: null,
  };
}

export function deriveAuthFlags<TSession, TUser>(state: AuthMachineState<TSession, TUser>): {
  isInitialized: boolean;
  isLoading: boolean;
  sessionExpiredLocked: boolean;
} {
  return {
    isInitialized: state.isInitialized,
    isLoading: state.phase === 'authenticating' || state.phase === 'signing_out',
    sessionExpiredLocked:
      state.hasLockedOfflineData &&
      state.phase !== 'authenticated' &&
      state.phase !== 'signing_out' &&
      state.phase !== 'password_recovery',
  };
}

function getFailureReturnPhase<TSession, TUser>(
  state: AuthMachineState<TSession, TUser>
): RestorableAuthPhase {
  if (state.hasLockedOfflineData) return 'session_expired_locked';
  if (state.returnPhaseOnCancel === 'booting') {
    return state.isInitialized ? 'unauthenticated' : 'booting';
  }
  return state.returnPhaseOnCancel;
}

/**
 * Máquina de estados pura para autenticação multi-usuário e proteção offline.
 *
 * Invariantes garantidas:
 * - Durante `signing_out`: bloqueia `AUTH_STARTED` e ignora `SIGNED_OUT` do Supabase até a purga terminar.
 * - `hasLockedOfflineData` sobrevive a tentativas de re-login falhas (senha errada/rede).
 * - `signUp` com confirmação pendente nunca mantém `user` sem `session` (evita falso `session_expired_locked`).
 * - `BOOT_RESOLVED` / `INITIAL_SESSION(null)` nunca sobrescrevem uma autenticação já em curso ou concluída.
 */
export function transitionAuthState<TSession, TUser>(
  current: AuthMachineState<TSession, TUser>,
  event: AuthMachineEvent<NoInfer<TSession>, NoInfer<TUser>>
): AuthMachineState<TSession, TUser> {
  switch (event.type) {
    case 'CLEAR_ERROR':
      return { ...current, error: null };

    case 'BOOT_RESOLVED': {
      // Se já saiu de booting (ex.: cold-start deep link em andamento ou autenticado), apenas marca initialized
      if (current.phase !== 'booting') {
        return {
          ...current,
          isInitialized: true,
        };
      }
      if (event.session) {
        return {
          phase: 'authenticated',
          isInitialized: true,
          hasLockedOfflineData: false,
          pendingRecovery: false,
          returnPhaseOnCancel: 'authenticated',
          session: event.session,
          user: event.user,
          error: null,
        };
      }
      return {
        ...current,
        phase: current.hasLockedOfflineData ? 'session_expired_locked' : 'unauthenticated',
        isInitialized: true,
        pendingRecovery: false,
        returnPhaseOnCancel: current.hasLockedOfflineData
          ? 'session_expired_locked'
          : 'unauthenticated',
        session: null,
        user: null,
      };
    }

    case 'AUTH_STARTED': {
      if (current.phase === 'signing_out' || current.phase === 'authenticating') {
        return current;
      }
      const returnPhase: RestorableAuthPhase =
        current.phase === 'password_recovery' ? current.returnPhaseOnCancel : current.phase;
      return {
        ...current,
        phase: 'authenticating',
        pendingRecovery: false,
        returnPhaseOnCancel: returnPhase,
        error: null,
      };
    }

    case 'RECOVERY_LINK_STARTED': {
      if (current.phase === 'signing_out' || current.phase === 'authenticating') {
        return current;
      }
      const returnPhase: RestorableAuthPhase =
        current.phase === 'password_recovery' ? current.returnPhaseOnCancel : current.phase;
      return {
        ...current,
        phase: 'authenticating',
        pendingRecovery: true,
        returnPhaseOnCancel: returnPhase,
        error: null,
      };
    }

    case 'AUTH_SUCCEEDED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      return {
        phase: 'authenticated',
        isInitialized: current.isInitialized,
        hasLockedOfflineData: false,
        pendingRecovery: false,
        returnPhaseOnCancel: 'authenticated',
        session: event.session,
        user: event.user,
        error: null,
      };
    }

    case 'RECOVERY_SESSION_READY': {
      if (current.phase === 'signing_out') {
        return current;
      }
      return {
        ...current,
        phase: 'password_recovery',
        isInitialized: true,
        pendingRecovery: false,
        session: event.session,
        user: event.user,
        error: null,
      };
    }

    case 'PASSWORD_UPDATED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      const nextSession = event.session ?? current.session;
      if (current.phase !== 'password_recovery' && !nextSession) {
        return current;
      }
      return {
        phase: 'authenticated',
        isInitialized: true,
        hasLockedOfflineData: false,
        pendingRecovery: false,
        returnPhaseOnCancel: 'authenticated',
        session: nextSession,
        user: event.user ?? current.user,
        error: null,
      };
    }

    case 'RECOVERY_CANCELLED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      const nextPhase: RestorableAuthPhase = current.hasLockedOfflineData
        ? 'session_expired_locked'
        : 'unauthenticated';
      return {
        ...current,
        phase: nextPhase,
        isInitialized: true,
        pendingRecovery: false,
        returnPhaseOnCancel: nextPhase,
        session: null,
        user: null,
        error: null,
      };
    }

    case 'EMAIL_CONFIRMATION_REQUIRED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      return {
        ...current,
        phase: 'awaiting_email_confirmation',
        pendingRecovery: false,
        returnPhaseOnCancel: 'awaiting_email_confirmation',
        session: null,
        user: null,
        error: null,
      };
    }

    case 'AUTH_FAILED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      const nextPhase = getFailureReturnPhase(current);
      return {
        ...current,
        phase: nextPhase,
        pendingRecovery: false,
        error: event.error,
      };
    }

    case 'AUTH_CANCELLED': {
      if (current.phase !== 'authenticating') {
        return current;
      }
      return {
        ...current,
        phase: getFailureReturnPhase(current),
        pendingRecovery: false,
      };
    }

    case 'SIGN_OUT_STARTED': {
      if (current.phase === 'signing_out') {
        return current;
      }
      // Limpa `session` imediatamente para impedir novo `syncNow()` durante `VACUUM`
      return {
        phase: 'signing_out',
        isInitialized: current.isInitialized,
        hasLockedOfflineData: false,
        pendingRecovery: false,
        returnPhaseOnCancel: 'unauthenticated',
        session: null,
        user: null,
        error: null,
      };
    }

    case 'SIGN_OUT_COMPLETED': {
      return {
        phase: 'unauthenticated',
        isInitialized: true,
        hasLockedOfflineData: false,
        pendingRecovery: false,
        returnPhaseOnCancel: 'unauthenticated',
        session: null,
        user: null,
        error: null,
      };
    }

    case 'SUPABASE_EVENT': {
      // Nunca aceita eventos assíncronos do SDK enquanto a purga de logout estiver em curso
      if (current.phase === 'signing_out') {
        return current;
      }

      if (event.event === 'PASSWORD_RECOVERY') {
        if (event.session) {
          return {
            ...current,
            phase: 'password_recovery',
            isInitialized: true,
            pendingRecovery: false,
            session: event.session,
            user: event.user,
            error: null,
          };
        }
        return current;
      }

      if (current.phase === 'password_recovery' || current.pendingRecovery) {
        if (
          event.event === 'SIGNED_IN' ||
          event.event === 'TOKEN_REFRESHED' ||
          event.event === 'USER_UPDATED'
        ) {
          if (event.session) {
            return {
              ...current,
              phase: 'password_recovery',
              isInitialized: true,
              pendingRecovery: false,
              session: event.session,
              user: event.user,
            };
          }
          return current;
        }

        if (event.event === 'SIGNED_OUT') {
          const nextLocked = current.hasLockedOfflineData;
          const nextPhase: RestorableAuthPhase = nextLocked
            ? 'session_expired_locked'
            : 'unauthenticated';
          return {
            ...current,
            phase: nextPhase,
            isInitialized: true,
            hasLockedOfflineData: nextLocked,
            pendingRecovery: false,
            returnPhaseOnCancel: nextPhase,
            session: null,
            user: null,
            error: null,
          };
        }
      }

      if (event.event === 'INITIAL_SESSION') {
        if (current.phase !== 'booting') {
          return { ...current, isInitialized: true };
        }
        if (event.session) {
          return {
            phase: 'authenticated',
            isInitialized: true,
            hasLockedOfflineData: false,
            pendingRecovery: false,
            returnPhaseOnCancel: 'authenticated',
            session: event.session,
            user: event.user,
            error: null,
          };
        }
        return {
          ...current,
          phase: current.hasLockedOfflineData ? 'session_expired_locked' : 'unauthenticated',
          isInitialized: true,
          pendingRecovery: false,
          session: null,
          user: null,
        };
      }

      if (
        event.event === 'SIGNED_IN' ||
        event.event === 'TOKEN_REFRESHED' ||
        event.event === 'USER_UPDATED'
      ) {
        if (event.session) {
          return {
            phase: 'authenticated',
            isInitialized: true,
            hasLockedOfflineData: false,
            pendingRecovery: false,
            returnPhaseOnCancel: 'authenticated',
            session: event.session,
            user: event.user,
            error: null,
          };
        }
        return current;
      }

      if (event.event === 'SIGNED_OUT') {
        // Expiração involuntária apenas se havia sessão autenticada real (não `awaiting_email_confirmation`)
        const wasAuthenticated =
          current.phase === 'authenticated' ||
          (current.phase === 'authenticating' && current.returnPhaseOnCancel === 'authenticated');
        const nextLocked = wasAuthenticated || current.hasLockedOfflineData;
        return {
          phase: nextLocked ? 'session_expired_locked' : 'unauthenticated',
          isInitialized: true,
          hasLockedOfflineData: nextLocked,
          pendingRecovery: false,
          returnPhaseOnCancel: nextLocked ? 'session_expired_locked' : 'unauthenticated',
          session: null,
          user: null,
          error: null,
        };
      }

      return current;
    }
  }
}
