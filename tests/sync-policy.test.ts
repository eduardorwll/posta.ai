import { describe, expect, it } from 'bun:test';

import {
  canSyncMedia,
  canSyncMetadata,
  canTriggerAiEnrichment,
  computeRetryDelayMs,
  isRetryableSyncError,
  type NetworkSnapshot,
} from '@/domain/syncPolicy';

const NET_OFFLINE: NetworkSnapshot = {
  isConnected: false,
  isInternetReachable: false,
  transport: 'none',
  isMetered: false,
};

const NET_CAPTIVE: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: false,
  isCaptivePortal: true,
};

const NET_WIFI_UNMETERED: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: false,
};

const NET_WIFI_METERED: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: true,
};

const NET_CELLULAR: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'cellular',
  isMetered: true,
};

describe('src/domain/syncPolicy', () => {
  it('bloqueia tudo quando offline ou em portal cativo', () => {
    expect(canSyncMetadata('wifi_and_cellular', NET_OFFLINE).reason).toBe('offline');
    expect(canSyncMedia('wifi_and_cellular', NET_OFFLINE).reason).toBe('offline');
    expect(canSyncMetadata('hybrid', NET_CAPTIVE).reason).toBe('captive_portal');
    expect(canSyncMedia('hybrid', NET_CAPTIVE).reason).toBe('captive_portal');
  });

  it('modo hybrid: permite metadados no 4G/hotspot mas segura fotos para Wi-Fi não-medido', () => {
    expect(canSyncMetadata('hybrid', NET_CELLULAR).allowed).toBe(true);
    expect(canSyncMedia('hybrid', NET_CELLULAR)).toEqual({
      allowed: false,
      reason: 'waiting_unmetered_wifi',
    });

    expect(canSyncMedia('hybrid', NET_WIFI_METERED).allowed).toBe(false);
    expect(canSyncMedia('hybrid', NET_WIFI_UNMETERED).allowed).toBe(true);

    // Override explícito "Forçar envio no 4G"
    expect(canSyncMedia('hybrid', NET_CELLULAR, { forceCellular: true }).allowed).toBe(true);
  });

  it('modo wifi_only: bloqueia metadados e fotos no 4G e hotspot medido', () => {
    expect(canSyncMetadata('wifi_only', NET_CELLULAR).allowed).toBe(false);
    expect(canSyncMetadata('wifi_only', NET_WIFI_METERED).allowed).toBe(false);
    expect(canSyncMetadata('wifi_only', NET_WIFI_UNMETERED).allowed).toBe(true);
    expect(canSyncMedia('wifi_only', NET_WIFI_UNMETERED).allowed).toBe(true);
  });

  it('modo wifi_and_cellular: sincroniza metadados e fotos em qualquer rede válida', () => {
    expect(canSyncMetadata('wifi_and_cellular', NET_CELLULAR).allowed).toBe(true);
    expect(canSyncMedia('wifi_and_cellular', NET_CELLULAR).allowed).toBe(true);
  });

  it('modo manual: bloqueia automático e libera quando acionado manualmente', () => {
    expect(canSyncMetadata('manual', NET_WIFI_UNMETERED)).toEqual({
      allowed: false,
      reason: 'manual_policy',
    });
    expect(canSyncMedia('manual', NET_WIFI_UNMETERED)).toEqual({
      allowed: false,
      reason: 'manual_policy',
    });
    expect(canSyncMetadata('manual', NET_WIFI_UNMETERED, { manualTrigger: true }).allowed).toBe(true);
    expect(canSyncMedia('manual', NET_WIFI_UNMETERED, { manualTrigger: true }).allowed).toBe(true);
  });

  it('canTriggerAiEnrichment impede IA quando ainda há fotos locais pendentes (gating do modo hybrid)', () => {
    expect(
      canTriggerAiEnrichment(
        { fotos: ['file:///media_queue/1.jpg'], pending_media_count: 1 },
        NET_CELLULAR
      )
    ).toEqual({ allowed: false, reason: 'media_pending' });

    expect(
      canTriggerAiEnrichment({ fotos: [], pending_media_count: 0 }, NET_WIFI_UNMETERED)
    ).toEqual({ allowed: false, reason: 'no_photos' });

    expect(
      canTriggerAiEnrichment(
        { fotos: ['https://cdn.supabase.co/produtos/u/p/m.jpg'], pending_media_count: 0 },
        NET_CELLULAR
      )
    ).toEqual({ allowed: true, reason: 'allowed' });
  });

  it('isRetryableSyncError rejeita 4xx permanentes e aceita 408/429/5xx/rede', () => {
    expect(isRetryableSyncError(400)).toBe(false);
    expect(isRetryableSyncError(401)).toBe(false);
    expect(isRetryableSyncError(403)).toBe(false);
    expect(isRetryableSyncError(404)).toBe(false);
    expect(isRetryableSyncError(422)).toBe(false);

    expect(isRetryableSyncError(408)).toBe(true);
    expect(isRetryableSyncError(429)).toBe(true);
    expect(isRetryableSyncError(502)).toBe(true);
    expect(isRetryableSyncError(undefined, 'timeout')).toBe(true);
  });

  it('computeRetryDelayMs aplica backoff exponencial limitado com jitter determinístico', () => {
    expect(computeRetryDelayMs(0, 0.5)).toBe(2_000);
    expect(computeRetryDelayMs(1, 0.5)).toBe(4_000);
    expect(computeRetryDelayMs(2, 0.5)).toBe(8_000);
    expect(computeRetryDelayMs(0, 0)).toBe(1_600);
    expect(computeRetryDelayMs(0, 1)).toBe(2_400);
    expect(computeRetryDelayMs(20, 1)).toBe(300_000);
  });
});
