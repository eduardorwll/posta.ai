export type SupportedRpaChannel = 'enjoei' | 'olx' | 'facebook_marketplace';

export interface EphemeralSessionTicket {
  token: string;
  userId: string;
  canal: SupportedRpaChannel;
  createdAtMs: number;
  expiresAtMs: number;
  used: boolean;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutos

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
 * Gerenciador de tokens efêmeros de uso único (TTL 5 min) para abertura segura
 * de sessões interativas de login do navegador do worker a partir do app mobile.
 * Usa exclusivamente Web Crypto API (compatível com Node 22/26 e Bun).
 */
export class EphemeralSessionStore {
  private readonly tickets = new Map<string, EphemeralSessionTicket>();

  constructor(private readonly ttlMs: number = DEFAULT_TTL_MS) {}

  issue(userId: string, canal: SupportedRpaChannel, nowMs = Date.now()): EphemeralSessionTicket {
    this.pruneExpired(nowMs);
    const token = generateHexToken(32);
    const ticket: EphemeralSessionTicket = {
      token,
      userId,
      canal,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + this.ttlMs,
      used: false,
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

    let matched: EphemeralSessionTicket | null = null;
    for (const [key, value] of this.tickets.entries()) {
      if (safeEquals(key, candidateToken)) {
        matched = value;
        break;
      }
    }

    if (!matched) {
      return { valid: false, reason: 'not_found_or_expired' };
    }

    if (matched.used) {
      return { valid: false, reason: 'already_used' };
    }

    if (nowMs > matched.expiresAtMs) {
      this.tickets.delete(matched.token);
      return { valid: false, reason: 'expired' };
    }

    if (expectedUserId && matched.userId !== expectedUserId) {
      return { valid: false, reason: 'tenant_mismatch' };
    }

    matched.used = true;
    this.tickets.delete(matched.token);
    return { valid: true, ticket: matched };
  }

  pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [key, ticket] of this.tickets.entries()) {
      if (ticket.used || nowMs > ticket.expiresAtMs) {
        this.tickets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  size(): number {
    return this.tickets.size;
  }
}
