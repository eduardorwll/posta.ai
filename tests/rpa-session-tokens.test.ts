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

  it('troca ticket único por grant HttpOnly noVNC, valida e revoga ao encerrar sessão', () => {
    const store = new EphemeralSessionStore(300_000, 600_000, 4);
    const ticket = store.issue('user-1', 'enjoei', 1_000);

    const exchanged = store.exchangeForVncGrant(ticket.token, 'user-1', 2_000);
    expect(exchanged.valid).toBe(true);
    if (!exchanged.valid) return;

    // Ticket não pode ser trocado duas vezes
    expect(store.exchangeForVncGrant(ticket.token, 'user-1', 2_500).valid).toBe(false);

    // Grant fica válido até expirar ou ser revogado
    const active = store.validateVncGrant(exchanged.grant.sessionId, 50_000);
    expect(active?.canal).toBe('enjoei');
    expect(store.activeGrantsCount()).toBe(1);

    // Revogação ao encerrar navegador limpa o acesso imediatamente
    expect(store.revokeVncGrantsForUserChannel('user-1', 'enjoei')).toBe(1);
    expect(store.validateVncGrant(exchanged.grant.sessionId, 55_000)).toBeNull();
  });

  it('mantém limite máximo de tickets ativos sob flood (memória limitada)', () => {
    const store = new EphemeralSessionStore(300_000, 600_000, 3);
    const t1 = store.issue('user-1', 'enjoei', 1_000);
    store.issue('user-1', 'enjoei', 1_001);
    store.issue('user-1', 'enjoei', 1_002);
    store.issue('user-1', 'enjoei', 1_003);

    expect(store.size()).toBe(3);
    // Ticket mais antigo foi descartado
    expect(store.consume(t1.token, 'user-1', 1_004).valid).toBe(false);
  });

  it('revokeAllForUserChannel revoga tickets e grants apenas do par (userId, canal) alvo', () => {
    const store = new EphemeralSessionStore(300_000, 600_000, 8);
    const pendingTarget = store.issue('user-1', 'enjoei', 1_000);
    const exchangedTarget = store.issue('user-1', 'enjoei', 1_000);
    const otherChannel = store.issue('user-1', 'facebook_marketplace', 1_000);
    const otherUser = store.issue('user-2', 'enjoei', 1_000);

    const grant = store.exchangeForVncGrant(exchangedTarget.token, 'user-1', 1_100);
    expect(grant.valid).toBe(true);
    if (!grant.valid) return;

    const revoked = store.revokeAllForUserChannel('user-1', 'enjoei');
    expect(revoked).toEqual({ tickets: 1, grants: 1 });
    expect(store.consume(pendingTarget.token, 'user-1', 1_200).valid).toBe(false);
    expect(store.validateVncGrant(grant.grant.sessionId, 1_200)).toBeNull();
    expect(store.consume(otherChannel.token, 'user-1', 1_200).valid).toBe(true);
    expect(store.consume(otherUser.token, 'user-2', 1_200).valid).toBe(true);
  });
});
