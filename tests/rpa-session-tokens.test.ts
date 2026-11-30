import { describe, expect, it } from 'bun:test';

import { EphemeralSessionStore } from '../services/rpa-worker/src/sessionTokens';

describe('EphemeralSessionStore (Coleta Dinâmica de Sessão RPA)', () => {
  it('emite token efêmero de uso único e bloqueia reutilização (replay)', () => {
    const store = new EphemeralSessionStore(5 * 60 * 1000);
    const ticket = store.issue('user-1', 'enjoei', 1_000);

    expect(ticket.token.length).toBeGreaterThanOrEqual(64);

    const first = store.consume(ticket.token, 'user-1', 2_000);
    expect(first.valid).toBe(true);

    const replay = store.consume(ticket.token, 'user-1', 2_500);
    expect(replay.valid).toBe(false);
  });

  it('rejeita token expirado após TTL de 5 minutos', () => {
    const store = new EphemeralSessionStore(300_000);
    const ticket = store.issue('user-1', 'olx', 10_000);

    const expired = store.consume(ticket.token, 'user-1', 310_001);
    expect(expired.valid).toBe(false);
    expect(store.size()).toBe(0);
  });

  it('bloqueia uso cruzado por outro vendedor (isolamento de tenant)', () => {
    const store = new EphemeralSessionStore(300_000);
    const ticket = store.issue('user-a', 'facebook_marketplace', 1_000);

    const crossTenant = store.consume(ticket.token, 'user-b', 2_000);
    expect(crossTenant).toEqual({ valid: false, reason: 'tenant_mismatch' });
  });
});
