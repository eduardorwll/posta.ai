import { describe, expect, it } from 'bun:test';

import type { ServerProfile } from '@/domain/serverProfile';
import {
  SERVER_PROFILE_STORAGE_KEY,
  createServerProfileStore,
  originOf,
  type ServerProfileDeps,
} from '@/store/createServerProfileStore';

const anonKey = `h.${btoa(JSON.stringify({ role: 'anon' })).replace(/=+$/, '')}.s`;

const cloudA: ServerProfile = {
  mode: 'supabase_cloud',
  supabaseUrl: 'https://aaa.supabase.co',
  supabaseAnonKey: anonKey,
  workerUrl: null,
};
const cloudB: ServerProfile = { ...cloudA, supabaseUrl: 'https://bbb.supabase.co' };

function setup(initial?: ServerProfile, activeUrl: string | null = null) {
  const data = new Map<string, string>();
  if (initial) data.set(SERVER_PROFILE_STORAGE_KEY, JSON.stringify(initial));
  const calls: string[] = [];
  let active = activeUrl;
  const deps: ServerProfileDeps = {
    storage: {
      getItem: async (k) => data.get(k) ?? null,
      setItem: async (k, v) => void data.set(k, v),
      removeItem: async (k) => void data.delete(k),
    },
    getActiveSupabaseUrl: () => active,
    signOutLocal: async () => void calls.push('signOut'),
    purgeLocalData: async () => void calls.push('purge'),
    reconfigureClient: (p) => {
      calls.push(`reconfigure:${p?.supabaseUrl ?? 'null'}`);
      active = p?.supabaseUrl ?? null;
    },
  };
  return { store: createServerProfileStore(deps), data, calls };
}

describe('useServerProfileStore (createServerProfileStore)', () => {
  it('originOf normaliza esquema/host/porta', () => {
    expect(originOf('HTTPS://Abc.supabase.co/x')).toBe('https://abc.supabase.co');
    expect(originOf('nope')).toBeNull();
  });

  it('hydrate carrega perfil salvo e reconfigura o cliente; descarta JSON inválido', async () => {
    const ok = setup(cloudA);
    await ok.store.getState().hydrate();
    expect(ok.store.getState().profile).toEqual(cloudA);
    expect(ok.store.getState().isConfigured).toBe(true);
    expect(ok.calls).toEqual(['reconfigure:https://aaa.supabase.co']);

    const bad = setup();
    bad.data.set(SERVER_PROFILE_STORAGE_KEY, '{oops');
    await bad.store.getState().hydrate();
    expect(bad.store.getState().profile).toBeNull();
    expect(bad.store.getState().isConfigured).toBe(false);
  });

  it('primeiro pareamento não purga; persiste e reconfigura', async () => {
    const { store, data, calls } = setup();
    const res = await store.getState().applyProfile(cloudA);
    expect(res.switchedBackend).toBe(false);
    expect(calls).toEqual(['reconfigure:https://aaa.supabase.co']);
    expect(JSON.parse(data.get(SERVER_PROFILE_STORAGE_KEY)!)).toEqual(cloudA);
  });

  it('trocar a origem do Supabase faz signOut + purga ANTES de reconfigurar', async () => {
    const { store, calls } = setup(cloudA);
    await store.getState().hydrate();
    calls.length = 0;
    expect(store.getState().willSwitchBackend(cloudB)).toBe(true);
    const res = await store.getState().applyProfile(cloudB);
    expect(res.switchedBackend).toBe(true);
    expect(calls).toEqual(['signOut', 'purge', 'reconfigure:https://bbb.supabase.co']);
  });

  it('mesma origem (só chave/worker mudam) preserva dados locais', async () => {
    const { store, calls } = setup(cloudA);
    await store.getState().hydrate();
    calls.length = 0;
    const res = await store.getState().applyProfile({ ...cloudA, workerUrl: 'https://pc.tail.ts.net' });
    expect(res.switchedBackend).toBe(false);
    expect(calls).not.toContain('purge');
  });

  it('updateWorkerUrl não purga nem reconfigura o cliente', async () => {
    const { store, data, calls } = setup(cloudA);
    await store.getState().hydrate();
    calls.length = 0;
    expect(await store.getState().updateWorkerUrl('https://pc.tail.ts.net')).toBe(true);
    expect(calls).toEqual([]);
    expect(JSON.parse(data.get(SERVER_PROFILE_STORAGE_KEY)!).workerUrl).toBe('https://pc.tail.ts.net');
    expect(await store.getState().updateWorkerUrl('ftp://x')).toBe(false);
  });

  it('resetProfile purga, apaga o storage e desconfigura o cliente', async () => {
    const { store, data, calls } = setup(cloudA);
    await store.getState().hydrate();
    calls.length = 0;
    await store.getState().resetProfile();
    expect(calls).toEqual(['signOut', 'purge', 'reconfigure:null']);
    expect(data.has(SERVER_PROFILE_STORAGE_KEY)).toBe(false);
    expect(store.getState().isConfigured).toBe(false);
  });

  it('mesmo seed de dev ativo + pareamento em outra origem conta como troca', async () => {
    const { store, calls } = setup(undefined, 'https://dev.supabase.co');
    await store.getState().hydrate();
    expect(store.getState().isConfigured).toBe(true);
    const res = await store.getState().applyProfile(cloudA);
    expect(res.switchedBackend).toBe(true);
    expect(calls[0]).toBe('signOut');
  });
});
