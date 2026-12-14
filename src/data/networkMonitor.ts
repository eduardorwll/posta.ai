import * as Network from 'expo-network';

import type { NetworkSnapshot, NetworkTransport } from '@/domain/syncPolicy';

let captivePortalFlag = false;
let latestSnapshot: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: false,
  isCaptivePortal: false,
};

const listeners = new Set<(snapshot: NetworkSnapshot) => void>();
let sharedNativeSub: { remove: () => void } | null = null;

function mapNetworkState(state: Network.NetworkState): NetworkSnapshot {
  let transport: NetworkTransport = 'none';
  let isMetered = false;

  switch (state.type) {
    case Network.NetworkStateType.WIFI:
      transport = 'wifi';
      isMetered = false;
      break;
    case Network.NetworkStateType.ETHERNET:
      transport = 'other';
      isMetered = false;
      break;
    case Network.NetworkStateType.CELLULAR:
      transport = 'cellular';
      isMetered = true;
      break;
    case Network.NetworkStateType.VPN:
    case Network.NetworkStateType.OTHER:
    case Network.NetworkStateType.BLUETOOTH:
    case Network.NetworkStateType.WIMAX:
      transport = 'other';
      isMetered = false;
      break;
    case Network.NetworkStateType.NONE:
    case Network.NetworkStateType.UNKNOWN:
    default:
      transport = state.isConnected ? 'other' : 'none';
      isMetered = false;
      break;
  }

  const isConnected = Boolean(state.isConnected);
  const isInternetReachable =
    state.isInternetReachable === undefined ? isConnected : Boolean(state.isInternetReachable);

  return {
    isConnected,
    isInternetReachable,
    transport,
    isMetered,
    isCaptivePortal: captivePortalFlag,
  };
}

function areSnapshotsEqual(a: NetworkSnapshot, b: NetworkSnapshot): boolean {
  return (
    a.isConnected === b.isConnected &&
    a.isInternetReachable === b.isInternetReachable &&
    a.transport === b.transport &&
    a.isMetered === b.isMetered &&
    Boolean(a.isCaptivePortal) === Boolean(b.isCaptivePortal)
  );
}

function notifyAll(next: NetworkSnapshot) {
  if (areSnapshotsEqual(latestSnapshot, next)) {
    return;
  }
  latestSnapshot = next;
  for (const listener of listeners) {
    listener(next);
  }
}

export function getLastNetworkSnapshot(): NetworkSnapshot {
  return latestSnapshot;
}

export async function refreshNetworkSnapshot(): Promise<NetworkSnapshot> {
  try {
    const state = await Network.getNetworkStateAsync();
    const mapped = mapNetworkState(state);
    notifyAll(mapped);
    return mapped;
  } catch {
    return latestSnapshot;
  }
}

export function setCaptivePortalDetected(detected: boolean): void {
  if (captivePortalFlag === detected) return;
  captivePortalFlag = detected;
  notifyAll({ ...latestSnapshot, isCaptivePortal: detected });
}

export function subscribeNetworkSnapshot(
  listener: (snapshot: NetworkSnapshot) => void
): () => void {
  listeners.add(listener);
  listener(latestSnapshot);

  // Mantém um único listener nativo compartilhado entre todos os assinantes (evita fan-out N×)
  if (!sharedNativeSub) {
    try {
      sharedNativeSub = Network.addNetworkStateListener((event) => {
        captivePortalFlag = false;
        notifyAll(mapNetworkState(event));
      });
    } catch {
      sharedNativeSub = null;
    }
  }

  void refreshNetworkSnapshot();

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && sharedNativeSub) {
      sharedNativeSub.remove();
      sharedNativeSub = null;
    }
  };
}
