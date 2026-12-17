import type { SupportedRpaChannel } from './channelDetectors.ts';

export type BrowserSessionState =
  | { phase: 'idle' }
  | {
      phase: 'importing_cookies';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
    }
  | {
      phase: 'verifying_profile';
      userId: string;
      canal: SupportedRpaChannel;
      startedAtMs: number;
    }
  | {
      phase: 'running_job';
      userId: string;
      canal: SupportedRpaChannel;
      jobId: string;
      startedAtMs: number;
    }
  | {
      phase: 'closing';
      userId: string;
      canal: SupportedRpaChannel;
      authenticated: boolean;
    };

export type BrowserSessionEvent =
  | { type: 'BEGIN_IMPORT_COOKIES'; userId: string; canal: SupportedRpaChannel; nowMs: number }
  | { type: 'BEGIN_VERIFY_PROFILE'; userId: string; canal: SupportedRpaChannel; nowMs: number }
  | {
      type: 'BEGIN_JOB';
      userId: string;
      canal: SupportedRpaChannel;
      jobId: string;
      nowMs: number;
    }
  | { type: 'BEGIN_CLOSE'; authenticated: boolean }
  | { type: 'FINISH_CLOSE' };

export interface BrowserTransitionResult {
  state: BrowserSessionState;
  accepted: boolean;
}

export const INITIAL_BROWSER_SESSION_STATE: BrowserSessionState = { phase: 'idle' };

/**
 * Máquina de estados pura para o ciclo single-flight do Chromium/Patchright no worker.
 * Garante exclusividade síncrona antes do primeiro `await` e impede corrida de `SingletonLock`.
 *
 * Compatível com `node --experimental-strip-types` (zero `enum`, zero parameter properties).
 */
export function transitionBrowserSession(
  current: BrowserSessionState,
  event: BrowserSessionEvent
): BrowserTransitionResult {
  switch (event.type) {
    case 'BEGIN_IMPORT_COOKIES': {
      if (current.phase !== 'idle') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'importing_cookies',
          userId: event.userId,
          canal: event.canal,
          startedAtMs: event.nowMs,
        },
      };
    }

    case 'BEGIN_VERIFY_PROFILE': {
      if (current.phase !== 'idle') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'verifying_profile',
          userId: event.userId,
          canal: event.canal,
          startedAtMs: event.nowMs,
        },
      };
    }

    case 'BEGIN_JOB': {
      if (current.phase !== 'idle') {
        return { state: current, accepted: false };
      }
      return {
        accepted: true,
        state: {
          phase: 'running_job',
          userId: event.userId,
          canal: event.canal,
          jobId: event.jobId,
          startedAtMs: event.nowMs,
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
          authenticated: event.authenticated,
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
