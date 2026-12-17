import type { ServerProfile } from './serverProfile';

export type ServerPairingState =
  | { phase: 'unconfigured'; requestSeq: number }
  | { phase: 'scanning'; requestSeq: number }
  | { phase: 'editing_manual'; requestSeq: number; draft: ServerProfile | null }
  | { phase: 'probing'; requestSeq: number; candidate: ServerProfile }
  | { phase: 'paired'; requestSeq: number; profile: ServerProfile }
  | { phase: 'probe_failed'; requestSeq: number; candidate: ServerProfile; reason: string };

export type ServerPairingEvent =
  | { type: 'START_SCAN' }
  | { type: 'START_MANUAL'; draft?: ServerProfile }
  | { type: 'SUBMIT'; profile: ServerProfile }
  | { type: 'PROBE_RESOLVED'; requestSeq: number; ok: boolean; reason?: string }
  | { type: 'RETRY' }
  | { type: 'CANCEL' }
  | { type: 'RESET' };

export function createInitialServerPairingState(profile?: ServerProfile | null): ServerPairingState {
  return profile
    ? { phase: 'paired', requestSeq: 0, profile }
    : { phase: 'unconfigured', requestSeq: 0 };
}

/** FSM pura de pareamento; `requestSeq` descarta probes obsoletos. */
export function transitionServerPairing(
  current: ServerPairingState,
  event: ServerPairingEvent
): ServerPairingState {
  const seq = current.requestSeq;
  switch (event.type) {
    case 'START_SCAN':
      if (current.phase === 'probing') return current;
      return { phase: 'scanning', requestSeq: seq };

    case 'START_MANUAL':
      if (current.phase === 'probing') return current;
      return { phase: 'editing_manual', requestSeq: seq, draft: event.draft ?? null };

    case 'SUBMIT':
      if (current.phase === 'probing') return current;
      return { phase: 'probing', requestSeq: seq + 1, candidate: event.profile };

    case 'PROBE_RESOLVED': {
      if (current.phase !== 'probing' || event.requestSeq !== seq) return current;
      return event.ok
        ? { phase: 'paired', requestSeq: seq, profile: current.candidate }
        : {
            phase: 'probe_failed',
            requestSeq: seq,
            candidate: current.candidate,
            reason: event.reason ?? 'probe_failed',
          };
    }

    case 'RETRY':
      if (current.phase !== 'probe_failed') return current;
      return { phase: 'probing', requestSeq: seq + 1, candidate: current.candidate };

    case 'CANCEL':
      // Invalida probe em voo: requestSeq avança para descartar resposta tardia.
      if (current.phase === 'probing' || current.phase === 'probe_failed') {
        return { phase: 'editing_manual', requestSeq: seq + 1, draft: current.candidate };
      }
      return current;

    case 'RESET':
      return { phase: 'unconfigured', requestSeq: seq + 1 };
  }
}
