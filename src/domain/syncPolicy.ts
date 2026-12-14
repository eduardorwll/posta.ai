import type { NetworkPolicy, ProductStatus } from '@/types/product';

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
 * pendentes de upload ou se o item já estiver publicado (evita alucinação e queima de cota).
 */
export function canTriggerAiEnrichment(
  produto: { fotos: string[]; pending_media_count?: number; status?: ProductStatus },
  net: NetworkSnapshot
): {
  allowed: boolean;
  reason:
    | 'allowed'
    | 'offline'
    | 'captive_portal'
    | 'media_pending'
    | 'no_photos'
    | 'already_published';
} {
  if (produto.status === 'publicado') {
    return { allowed: false, reason: 'already_published' };
  }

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

export type SyncBannerState =
  | { kind: 'hidden' }
  | { kind: 'captive_portal'; message: string }
  | { kind: 'syncing'; message: string }
  | { kind: 'offline'; unsyncedCount: number; message: string }
  | { kind: 'sync_error'; unsyncedCount: number; message: string }
  | { kind: 'waiting_wifi'; unsyncedCount: number; message: string }
  | { kind: 'pending'; unsyncedCount: number; message: string };

export interface SyncBannerInput {
  isSyncing: boolean;
  unsyncedCount: number;
  blockedReason: string | null;
  lastSyncError: string | null;
  network: NetworkSnapshot;
}

/**
 * Deriva um único estado discriminado para a barra de sincronização (`SyncStatusBar`),
 * eliminando prioridades implícitas entre 6 variáveis independentes.
 */
export function deriveSyncBannerState(input: SyncBannerInput): SyncBannerState {
  const { isSyncing, unsyncedCount, blockedReason, lastSyncError, network } = input;
  const isOffline =
    !network.isConnected || !network.isInternetReachable || network.transport === 'none';

  if (network.isCaptivePortal) {
    return {
      kind: 'captive_portal',
      message: 'Wi-Fi com Portal Cativo — alterne para 4G/5G ou autentique-se',
    };
  }

  if (isSyncing && unsyncedCount > 0) {
    return {
      kind: 'syncing',
      message: 'Sincronizando…',
    };
  }

  if (isOffline) {
    return {
      kind: 'offline',
      unsyncedCount,
      message:
        unsyncedCount > 0
          ? `Sem conexão • ${unsyncedCount} salvo(s) no aparelho`
          : 'Sem conexão • catálogo local',
    };
  }

  if (lastSyncError) {
    return {
      kind: 'sync_error',
      unsyncedCount,
      message:
        unsyncedCount > 0
          ? `Pendência no envio (${unsyncedCount}) — toque para ver`
          : 'Falha ao atualizar — toque para tentar novamente',
    };
  }

  if (blockedReason === 'waiting_unmetered_wifi' && unsyncedCount > 0) {
    return {
      kind: 'waiting_wifi',
      unsyncedCount,
      message: `${unsyncedCount} envio(s) aguardando Wi-Fi`,
    };
  }

  if (unsyncedCount > 0) {
    return {
      kind: 'pending',
      unsyncedCount,
      message: `${unsyncedCount} item(ns) aguardando envio — toque para sincronizar`,
    };
  }

  return { kind: 'hidden' };
}

export function areSnapshotsEqual(a: NetworkSnapshot, b: NetworkSnapshot): boolean {
  return (
    a.isConnected === b.isConnected &&
    a.isInternetReachable === b.isInternetReachable &&
    a.transport === b.transport &&
    a.isMetered === b.isMetered &&
    Boolean(a.isCaptivePortal) === Boolean(b.isCaptivePortal)
  );
}

export function formatNetworkStatus(net: NetworkSnapshot): string {
  const transport = net.isConnected ? net.transport.toUpperCase() : 'OFFLINE';
  return `Rede atual: ${transport}${net.isMetered ? ' (medida)' : ''}`;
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
