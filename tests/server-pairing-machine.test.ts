import { describe, expect, test } from 'bun:test';
import {
  createInitialServerPairingState,
  transitionServerPairing as t,
} from '../src/domain/serverPairingMachine';
import type { ServerProfile } from '../src/domain/serverProfile';

const p: ServerProfile = { mode: 'supabase_cloud', supabaseUrl: 'https://a.co', supabaseAnonKey: 'k', workerUrl: null };

function has(state: object, expected: Record<string, unknown>): boolean {
  const rec = state as Record<string, unknown>;
  return Object.entries(expected).every(([k, v]) => rec[k] === v);
}

describe('serverPairingMachine', () => {
  test('estado inicial', () => {
    expect(createInitialServerPairingState().phase).toBe('unconfigured');
    expect(createInitialServerPairingState(p).phase).toBe('paired');
  });
  test('fluxo feliz', () => {
    let s = t(createInitialServerPairingState(), { type: 'START_SCAN' });
    expect(s.phase).toBe('scanning');
    s = t(s, { type: 'START_MANUAL' });
    expect(has(s, { phase: 'editing_manual', draft: null })).toBe(true);
    s = t(s, { type: 'SUBMIT', profile: p });
    expect(has(s, { phase: 'probing', requestSeq: 1 })).toBe(true);
    s = t(s, { type: 'PROBE_RESOLVED', requestSeq: 1, ok: true });
    expect(has(s, { phase: 'paired', profile: p })).toBe(true);
  });
  test('descarta requestSeq obsoleto e eventos fora de fase', () => {
    const probing = t(createInitialServerPairingState(), { type: 'SUBMIT', profile: p });
    expect(t(probing, { type: 'PROBE_RESOLVED', requestSeq: 0, ok: true })).toBe(probing);
    expect(t(createInitialServerPairingState(), { type: 'PROBE_RESOLVED', requestSeq: 0, ok: true }).phase).toBe('unconfigured');
    expect(t(probing, { type: 'SUBMIT', profile: p })).toBe(probing);
    expect(t(probing, { type: 'START_SCAN' })).toBe(probing);
    expect(t(probing, { type: 'START_MANUAL' })).toBe(probing);
  });
  test('falha, retry e cancel invalidam probe em voo', () => {
    const probing = t(createInitialServerPairingState(), { type: 'SUBMIT', profile: p });
    const failed = t(probing, { type: 'PROBE_RESOLVED', requestSeq: 1, ok: false, reason: 'timeout' });
    expect(has(failed, { phase: 'probe_failed', reason: 'timeout' })).toBe(true);
    const retry = t(failed, { type: 'RETRY' });
    expect(has(retry, { phase: 'probing', requestSeq: 2 })).toBe(true);
    const cancelled = t(retry, { type: 'CANCEL' });
    expect(has(cancelled, { phase: 'editing_manual', requestSeq: 3, draft: p })).toBe(true);
    expect(t(cancelled, { type: 'PROBE_RESOLVED', requestSeq: 2, ok: true })).toBe(cancelled);
    expect(t(cancelled, { type: 'RETRY' })).toBe(cancelled);
    expect(t(cancelled, { type: 'CANCEL' })).toBe(cancelled);
    expect(has(t(probing, { type: 'PROBE_RESOLVED', requestSeq: 1, ok: false }), { reason: 'probe_failed' })).toBe(true);
  });
  test('reset', () => {
    expect(has(t(createInitialServerPairingState(p), { type: 'RESET' }), { phase: 'unconfigured', requestSeq: 1 })).toBe(true);
  });
});
