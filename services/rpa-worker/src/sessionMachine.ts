import type { SupportedRpaChannel } from './sessionTokens.ts';

export type BrowserSessionState =
  | { phase: 'idle' }
  | {
      phase: 'launching';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
    }
  | {
      phase: 'awaiting_login';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
    }
  | {
      phase: 'verifying';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
      pendingUrl: string | null;
    }
  | {
      phase: 'authenticated_flushing';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
    }
  | {
      phase: 'closing';
      userId: string;
      canal: SupportedRpaChannel;
      authenticated: boolean;
    };

export type BrowserSessionEvent =
  | { type: 'BEGIN_LAUNCH'; userId: string; canal: SupportedRpaChannel; nowMs: number }
  | { type: 'LAUNCH_READY' }
  | { type: 'NAVIGATION_DETECTED'; url: string }
  | { type: 'VERIFY_UNAUTHENTICATED' }
  | { type: 'VERIFY_AUTHENTICATED' }
  | { type: 'BEGIN_CLOSE' }
  | { type: 'FINISH_CLOSE' };

export interface BrowserTransitionResult {
  state: BrowserSessionState;
  accepted: boolean;
  /** Quando `VERIFY_UNAUTHENTICATED` sai de `verifying` com uma URL mais recente acumulada */
  recheckUrl?: string | null;
}

export const INITIAL_BROWSER_SESSION_STATE: BrowserSessionState = { phase: 'idle' };

/**
 * Máquina de estados pura para o ciclo do navegador interativo no display Xvfb `:99`.
 * Garante exclusividade síncrona antes do primeiro `await`, preserva `authenticated_flushing`
 * durante a janela de flush de cookies e impede ressurreição de sessões já encerradas.
 *
 * Compatível com `node --experimental-strip-types` (zero `enum`, zero parameter properties).
 */
export function transitionBrowserSession(
  current: BrowserSessionState,
  event: BrowserSessionEvent
): BrowserTransitionResult {
  switch (event.type) {
    case 'BEGIN_LAUNCH': {
      if (current.phase !== 'idle') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'launching',
          userId: event.userId,
          canal: event.canal,
          startedAtMs: event.nowMs,
        },
      };
    }

    case 'LAUNCH_READY': {
      if (current.phase !== 'launching') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'awaiting_login',
          userId: current.userId,
          canal: current.canal,
          startedAtMs: current.startedAtMs,
        },
      };
    }

    case 'NAVIGATION_DETECTED': {
      if (current.phase === 'awaiting_login') {
        return {
          accepted: true,
          state: {
            phase: 'verifying',
            userId: current.userId,
            canal: current.canal,
            startedAtMs: current.startedAtMs,
            pendingUrl: null,
          },
        };
      }
      if (current.phase === 'verifying') {
        // Guarda a URL mais recente para re-verificar logo após o `cookies()` em andamento
        return {
          accepted: false,
          state: {
            ...current,
            pendingUrl: event.url,
          },
        };
      }
      return { state: current, accepted: false };
    }

    case 'VERIFY_UNAUTHENTICATED': {
      if (current.phase !== 'verifying') {
        // Nunca ressuscita sessão que já entrou em `closing`, `authenticated_flushing` ou `idle`
        return { state: current, accepted: false };
      }
      const nextPending = current.pendingUrl;
      return {
        accepted: true,
        recheckUrl: nextPending,
        state: {
          phase: 'awaiting_login',
          userId: current.userId,
          canal: current.canal,
          startedAtMs: current.startedAtMs,
        },
      };
    }

    case 'VERIFY_AUTHENTICATED': {
      if (current.phase !== 'verifying') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'authenticated_flushing',
          userId: current.userId,
          canal: current.canal,
          startedAtMs: current.startedAtMs,
        },
      };
    }

    case 'BEGIN_CLOSE': {
      if (current.phase === 'idle' || current.phase === 'closing') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'closing',
          userId: current.userId,
          canal: current.canal,
          authenticated: current.phase === 'authenticated_flushing',
        },
      };
    }

    case 'FINISH_CLOSE': {
      if (current.phase !== 'closing') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: INITIAL_BROWSER_SESSION_STATE,
      };
    }
  }
}
