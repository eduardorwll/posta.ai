import type { NetworkPolicy } from '@/types/product';

export type NetworkTransport = 'wifi' | 'cellular' | 'other' | 'none';

export interface NetworkSnapshot {
  isConnected: boolean;
  isInternetReachable: boolean;
  transport: NetworkTransport;
  /** True em dados móveis ou hotspot Wi-Fi marcado como rede medida */
  isMetered: boolean;
  /** True quando o interceptor detectou resposta HTML em endpoint JSON */
  isCaptivePortal?: boolean;
}

export interface SyncDecision {
  allowed: boolean;
  reason:
    | 'allowed'
    | 'offline'
    | 'captive_portal'
    | 'manual_policy'
    | 'waiting_unmetered_wifi';
}

export interface SyncTriggerOptions {
  manualTrigger?: boolean;
  forceCellular?: boolean;
}

function hasUsableInternet(net: NetworkSnapshot): SyncDecision | null {
  if (!net.isConnected || !net.isInternetReachable || net.transport === 'none') {
    return { allowed: false, reason: 'offline' };
  }
  if (net.isCaptivePortal) {
    return { allowed: false, reason: 'captive_portal' };
  }
  return null;
}

function isUnmeteredWifi(net: NetworkSnapshot): boolean {
  return (net.transport === 'wifi' || net.transport === 'other') && !net.isMetered;
}

/**
 * Strategy declarativa para sincronização de metadados (texto, preço, status, tombstones).
 */
export function canSyncMetadata(
  policy: NetworkPolicy,
  net: NetworkSnapshot,
  options: SyncTriggerOptions = {}
): SyncDecision {
  const blocked = hasUsableInternet(net);
  if (blocked) return blocked;

  if (options.manualTrigger) {
    return { allowed: true, reason: 'allowed' };
  }

  switch (policy) {
    case 'manual':
      return { allowed: false, reason: 'manual_policy' };
    case 'wifi_only':
      return isUnmeteredWifi(net)
        ? { allowed: true, reason: 'allowed' }
        : { allowed: false, reason: 'waiting_unmetered_wifi' };
    case 'hybrid':
    case 'wifi_and_cellular':
      return { allowed: true, reason: 'allowed' };
  }
}

/**
 * Strategy declarativa para upload binário de fotos (1-5 JPEGs no Supabase Storage).
 */
export function canSyncMedia(
  policy: NetworkPolicy,
  net: NetworkSnapshot,
  options: SyncTriggerOptions = {}
): SyncDecision {
  const blocked = hasUsableInternet(net);
  if (blocked) return blocked;

  if (options.forceCellular) {
    return { allowed: true, reason: 'allowed' };
  }

  if (policy === 'manual') {
    return options.manualTrigger
      ? { allowed: true, reason: 'allowed' }
      : { allowed: false, reason: 'manual_policy' };
  }

  if (policy === 'wifi_and_cellular') {
    return { allowed: true, reason: 'allowed' };
  }

  // `hybrid` e `wifi_only`: fotos aguardam Wi-Fi não-medido (salvo override explícito `forceCellular`)
  return isUnmeteredWifi(net)
    ? { allowed: true, reason: 'allowed' }
    : { allowed: false, reason: 'waiting_unmetered_wifi' };
}

/**
 * Invariante crítica: nunca dispara IA multimodal enquanto houver fotos locais
 * pendentes de upload (evita alucinação sem imagem e queima da quota global 5/min).
 */
export function canTriggerAiEnrichment(
  produto: { fotos: string[]; pending_media_count?: number },
  net: NetworkSnapshot
): { allowed: boolean; reason: 'allowed' | 'offline' | 'captive_portal' | 'media_pending' | 'no_photos' } {
  const blocked = hasUsableInternet(net);
  if (blocked) {
    return {
      allowed: false,
      reason: blocked.reason === 'captive_portal' ? 'captive_portal' : 'offline',
    };
  }

  if ((produto.pending_media_count ?? 0) > 0) {
    return { allowed: false, reason: 'media_pending' };
  }

  const uploadedRemotePhotos = produto.fotos.filter((uri) => uri.startsWith('http'));
  if (uploadedRemotePhotos.length === 0) {
    return { allowed: false, reason: 'no_photos' };
  }

  return { allowed: true, reason: 'allowed' };
}

export const MAX_SYNC_ATTEMPTS = 6;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 300_000; // 5 minutos

/**
 * Distingue falhas transitórias (elegíveis para retry) de erros permanentes 4xx.
 */
export function isRetryableSyncError(statusCode?: number, errorCode?: string): boolean {
  if (errorCode === 'captive_portal' || errorCode === 'timeout' || errorCode === 'network_error') {
    return true;
  }
  if (statusCode === undefined) return true;
  if (statusCode === 408 || statusCode === 429) return true;
  if (statusCode >= 500) return true;
  return false;
}

/**
 * Calcula atraso exponencial limitado (2s -> 4s -> 8s -> ... -> máx 5min) com jitter ±20%.
 * Aceita `randomUnit` em [0, 1] para testes determinísticos.
 */
export function computeRetryDelayMs(attempt: number, randomUnit = Math.random()): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const clampedRandom = Math.min(1, Math.max(0, randomUnit));
  const raw = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, safeAttempt));
  const jitterFactor = 0.8 + clampedRandom * 0.4; // [0.8, 1.2]
  return Math.round(Math.min(MAX_BACKOFF_MS, raw * jitterFactor));
}
