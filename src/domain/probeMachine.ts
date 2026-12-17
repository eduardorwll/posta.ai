export type DiagnosticProbeState<TResult> =
  | { phase: 'idle'; requestSeq: number }
  | { phase: 'running'; requestSeq: number }
  | { phase: 'succeeded'; requestSeq: number; result: TResult }
  | { phase: 'failed'; requestSeq: number; result: TResult };

export type DiagnosticProbeEvent<TResult> =
  | { type: 'START' }
  | { type: 'RESOLVED'; requestSeq: number; ok: boolean; result: TResult }
  | { type: 'RESET' };

export function createInitialProbeState<TResult>(): DiagnosticProbeState<TResult> {
  return { phase: 'idle', requestSeq: 0 };
}

/**
 * Máquina de estados pura para probes de diagnóstico (Nuvem / Gemini IA) na tela de Configurações.
 */
export function transitionProbeState<TResult>(
  current: DiagnosticProbeState<TResult>,
  event: DiagnosticProbeEvent<NoInfer<TResult>>
): DiagnosticProbeState<TResult> {
  switch (event.type) {
    case 'START': {
      if (current.phase === 'running') {
        return current;
      }
      return {
        phase: 'running',
        requestSeq: current.requestSeq + 1,
      };
    }

    case 'RESOLVED': {
      if (current.phase !== 'running' || event.requestSeq !== current.requestSeq) {
        return current;
      }
      return {
        phase: event.ok ? 'succeeded' : 'failed',
        requestSeq: current.requestSeq,
        result: event.result,
      };
    }

    case 'RESET': {
      return { phase: 'idle', requestSeq: current.requestSeq };
    }
  }
}
