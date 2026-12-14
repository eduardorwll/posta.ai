export type SupportedRpaChannel = 'enjoei' | 'facebook_marketplace' | 'olx';

export interface EphemeralSessionTicket {
  token: string;
  userId: string;
  canal: SupportedRpaChannel;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface VncSessionGrant {
  sessionId: string;
  userId: string;
  canal: SupportedRpaChannel;
  expiresAtMs: number;
}

const DEFAULT_TICKET_TTL_MS = 5 * 60 * 1000; // 5 minutos para trocar o ticket único
const DEFAULT_GRANT_TTL_MS = 10 * 60 * 1000; // 10 minutos máximos de janela noVNC
const DEFAULT_MAX_ACTIVE = 32;

function generateHexToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Gerenciador de tokens efêmeros de uso único (TTL 5 min) e grants de cookie noVNC
 * para abertura autenticada do navegador do worker a partir do app mobile.
 *
 * Compatível com `node --experimental-strip-types` (zero parameter properties) e `bun test`.
 */
export class EphemeralSessionStore {
  private readonly ttlMs: number;
  private readonly grantTtlMs: number;
  private readonly maxActive: number;
  private readonly tickets = new Map<string, EphemeralSessionTicket>();
  private readonly grants = new Map<string, VncSessionGrant>();

  constructor(
    ttlMs: number = DEFAULT_TICKET_TTL_MS,
    grantTtlMs: number = DEFAULT_GRANT_TTL_MS,
    maxActive: number = DEFAULT_MAX_ACTIVE
  ) {
    this.ttlMs = ttlMs;
    this.grantTtlMs = grantTtlMs;
    this.maxActive = Math.max(1, maxActive);
  }

  issue(userId: string, canal: SupportedRpaChannel, nowMs = Date.now()): EphemeralSessionTicket {
    this.pruneExpired(nowMs);

    // Mantém capacidade estritamente limitada (descarta ticket mais antigo em caso de flood)
    while (this.tickets.size >= this.maxActive) {
      const oldestKey = this.tickets.keys().next().value;
      if (!oldestKey) break;
      this.tickets.delete(oldestKey);
    }

    const token = generateHexToken(32);
    const ticket: EphemeralSessionTicket = {
      token,
      userId,
      canal,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + this.ttlMs,
    };
    this.tickets.set(token, ticket);
    return ticket;
  }

  consume(
    candidateToken: string,
    expectedUserId?: string,
    nowMs = Date.now()
  ): { valid: true; ticket: EphemeralSessionTicket } | { valid: false; reason: string } {
    this.pruneExpired(nowMs);
    if (!candidateToken || candidateToken.length < 32) {
      return { valid: false, reason: 'invalid_token' };
    }

    // Varredura completa sem early-break para evitar vazamento por tempo de resposta
    let matched: EphemeralSessionTicket | null = null;
    for (const [key, value] of this.tickets.entries()) {
      if (safeEquals(key, candidateToken)) {
        matched = value;
      }
    }

    if (!matched) {
      return { valid: false, reason: 'not_found_or_expired' };
    }

    if (nowMs > matched.expiresAtMs) {
      this.tickets.delete(matched.token);
      return { valid: false, reason: 'expired' };
    }

    if (expectedUserId && matched.userId !== expectedUserId) {
      return { valid: false, reason: 'tenant_mismatch' };
    }

    this.tickets.delete(matched.token);
    return { valid: true, ticket: matched };
  }

  /**
   * Troca um ticket efêmero de uso único por um grant de sessão HttpOnly para o proxy `/vnc/*`.
   */
  exchangeForVncGrant(
    candidateToken: string,
    expectedUserId?: string,
    nowMs = Date.now()
  ): { valid: true; grant: VncSessionGrant } | { valid: false; reason: string } {
    const consumed = this.consume(candidateToken, expectedUserId, nowMs);
    if (!consumed.valid) {
      return consumed;
    }

    while (this.grants.size >= this.maxActive) {
      const oldestKey = this.grants.keys().next().value;
      if (!oldestKey) break;
      this.grants.delete(oldestKey);
    }

    const sessionId = generateHexToken(32);
    const grant: VncSessionGrant = {
      sessionId,
      userId: consumed.ticket.userId,
      canal: consumed.ticket.canal,
      expiresAtMs: nowMs + this.grantTtlMs,
    };
    this.grants.set(sessionId, grant);
    return { valid: true, grant };
  }

  validateVncGrant(candidateSessionId: string, nowMs = Date.now()): VncSessionGrant | null {
    this.pruneExpired(nowMs);
    if (!candidateSessionId || candidateSessionId.length < 32) {
      return null;
    }

    let matched: VncSessionGrant | null = null;
    for (const [key, value] of this.grants.entries()) {
      if (safeEquals(key, candidateSessionId)) {
        matched = value;
      }
    }

    if (!matched || nowMs > matched.expiresAtMs) {
      return null;
    }
    return matched;
  }

  revokeVncGrantsForUserChannel(userId: string, canal: SupportedRpaChannel): number {
    let revoked = 0;
    for (const [key, grant] of this.grants.entries()) {
      if (grant.userId === userId && grant.canal === canal) {
        this.grants.delete(key);
        revoked += 1;
      }
    }
    return revoked;
  }

  /**
   * Revoga tanto tickets pendentes quanto grants VNC ativos para `(userId, canal)`.
   */
  revokeAllForUserChannel(
    userId: string,
    canal: SupportedRpaChannel
  ): { tickets: number; grants: number } {
    let tickets = 0;
    for (const [key, ticket] of this.tickets.entries()) {
      if (ticket.userId === userId && ticket.canal === canal) {
        this.tickets.delete(key);
        tickets += 1;
      }
    }
    const grants = this.revokeVncGrantsForUserChannel(userId, canal);
    return { tickets, grants };
  }

  pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [key, ticket] of this.tickets.entries()) {
      if (nowMs > ticket.expiresAtMs) {
        this.tickets.delete(key);
        removed += 1;
      }
    }
    for (const [key, grant] of this.grants.entries()) {
      if (nowMs > grant.expiresAtMs) {
        this.grants.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  size(): number {
    return this.tickets.size;
  }

  activeGrantsCount(): number {
    return this.grants.size;
  }
}
