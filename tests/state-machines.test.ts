import { describe, expect, it } from 'bun:test';

import {
  createInitialAuthMachineState,
  deriveAuthFlags,
  transitionAuthState,
} from '@/domain/authState';
import { canTransitionProductStatus, canTriggerProductAi } from '@/domain/product';
import {
  canTriggerAiEnrichment,
  deriveSyncBannerState,
  type NetworkSnapshot,
} from '@/domain/syncPolicy';
import {
  INITIAL_BROWSER_SESSION_STATE,
  transitionBrowserSession,
} from '../services/rpa-worker/src/sessionMachine';

const WIFI_OK: NetworkSnapshot = {
  isConnected: true,
  isInternetReachable: true,
  transport: 'wifi',
  isMetered: false,
  isCaptivePortal: false,
};

describe('BrowserSessionState (Worker RPA — sessionMachine.ts)', () => {
  it('trava sincronamente em launching e impede concorrência de SingletonLock', () => {
    const first = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'BEGIN_LAUNCH',
      userId: 'u1',
      canal: 'enjoei',
      nowMs: 1_000,
    });
    expect(first.accepted).toBe(true);
    expect(first.state.phase).toBe('launching');

    const concurrent = transitionBrowserSession(first.state, {
      type: 'BEGIN_LAUNCH',
      userId: 'u1',
      canal: 'facebook_marketplace',
      nowMs: 1_001,
    });
    expect(concurrent.accepted).toBe(false);
    expect(concurrent.state.phase).toBe('launching');
  });

  it('acumula URL pendente durante verifying e re-verifica sem perder redirect SSO', () => {
    let state = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'BEGIN_LAUNCH',
      userId: 'u1',
      canal: 'enjoei',
      nowMs: 1_000,
    }).state;
    state = transitionBrowserSession(state, { type: 'LAUNCH_READY' }).state;

    const nav1 = transitionBrowserSession(state, {
      type: 'NAVIGATION_DETECTED',
      url: 'https://www.enjoei.com.br/usuario/identifique-se',
    });
    expect(nav1.accepted).toBe(true);
    expect(nav1.state.phase).toBe('verifying');

    // Novo redirect chega enquanto `cookies()` ainda está pendente
    const nav2 = transitionBrowserSession(nav1.state, {
      type: 'NAVIGATION_DETECTED',
      url: 'https://www.enjoei.com.br/vender',
    });
    expect(nav2.accepted).toBe(false);

    const doneUnauth = transitionBrowserSession(nav2.state, { type: 'VERIFY_UNAUTHENTICATED' });
    expect(doneUnauth.accepted).toBe(true);
    expect(doneUnauth.state.phase).toBe('awaiting_login');
    expect(doneUnauth.recheckUrl).toBe('https://www.enjoei.com.br/vender');
  });

  it('preserva authenticated_flushing no fechamento e impede ressurreição após close', () => {
    let state = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'BEGIN_LAUNCH',
      userId: 'u1',
      canal: 'facebook_marketplace',
      nowMs: 1_000,
    }).state;
    state = transitionBrowserSession(state, { type: 'LAUNCH_READY' }).state;
    state = transitionBrowserSession(state, {
      type: 'NAVIGATION_DETECTED',
      url: 'https://m.facebook.com/home.php',
    }).state;
    state = transitionBrowserSession(state, { type: 'VERIFY_AUTHENTICATED' }).state;
    expect(state.phase).toBe('authenticated_flushing');

    const closing = transitionBrowserSession(state, { type: 'BEGIN_CLOSE' });
    expect(closing.accepted).toBe(true);
    expect(closing.state.phase).toBe('closing');
    if (closing.state.phase === 'closing') {
      expect(closing.state.authenticated).toBe(true);
    }

    // Evento tardio não ressuscita sessão em fechamento
    const lateUnauth = transitionBrowserSession(closing.state, {
      type: 'VERIFY_UNAUTHENTICATED',
    });
    expect(lateUnauth.accepted).toBe(false);
    expect(lateUnauth.state.phase).toBe('closing');

    const finished = transitionBrowserSession(closing.state, { type: 'FINISH_CLOSE' });
    expect(finished.state.phase).toBe('idle');
  });
});

describe('AuthMachineState (src/domain/authState.ts)', () => {
  type FakeSession = { token: string };
  type FakeUser = { id: string };

  it('signUp com confirmação pendente + SIGNED_OUT NÃO ativa sessionExpiredLocked', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, { type: 'BOOT_RESOLVED', session: null, user: null });
    state = transitionAuthState(state, { type: 'AUTH_STARTED' });
    state = transitionAuthState(state, { type: 'EMAIL_CONFIRMATION_REQUIRED' });
    expect(state.phase).toBe('awaiting_email_confirmation');
    expect(state.user).toBeNull();

    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('unauthenticated');
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(false);
  });

  it('preserva sessionExpiredLocked após tentativa falha de re-login e libera no TOKEN_REFRESHED', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, {
      type: 'BOOT_RESOLVED',
      session: { token: 't1' },
      user: { id: 'u1' },
    });

    // Expiração involuntária
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('session_expired_locked');
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(true);

    // Usuário erra a senha no re-login -> continua locked!
    state = transitionAuthState(state, { type: 'AUTH_STARTED' });
    state = transitionAuthState(state, { type: 'AUTH_FAILED', error: 'Senha incorreta.' });
    expect(state.phase).toBe('session_expired_locked');
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(true);

    // Auto-refresh bem-sucedido desbloqueia
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'TOKEN_REFRESHED',
      session: { token: 't2' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('authenticated');
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(false);
  });

  it('durante signing_out limpa session imediatamente, bloqueia auth e ignora SIGNED_OUT até purga concluir', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, {
      type: 'BOOT_RESOLVED',
      session: { token: 't1' },
      user: { id: 'u1' },
    });

    state = transitionAuthState(state, { type: 'SIGN_OUT_STARTED' });
    expect(state.phase).toBe('signing_out');
    expect(state.session).toBeNull();
    expect(deriveAuthFlags(state).isLoading).toBe(true);

    // SDK dispara SIGNED_OUT antes da purga terminar -> permanece em signing_out
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('signing_out');

    // Tentativa concorrente de login/deep link é ignorada
    state = transitionAuthState(state, { type: 'AUTH_STARTED' });
    expect(state.phase).toBe('signing_out');

    state = transitionAuthState(state, { type: 'SIGN_OUT_COMPLETED' });
    expect(state.phase).toBe('unauthenticated');
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(false);
  });

  it('cold-start deep link não é sobrescrito por BOOT_RESOLVED(null) e AUTH_CANCELLED restaura fase anterior', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, { type: 'AUTH_STARTED' });
    expect(state.phase).toBe('authenticating');
    expect(state.isInitialized).toBe(false);

    // `getSession()` retorna null enquanto deep link ainda troca o código
    state = transitionAuthState(state, { type: 'BOOT_RESOLVED', session: null, user: null });
    expect(state.phase).toBe('authenticating');
    expect(state.isInitialized).toBe(true);

    state = transitionAuthState(state, {
      type: 'AUTH_SUCCEEDED',
      session: { token: 't-link' },
      user: { id: 'u-link' },
    });
    expect(state.phase).toBe('authenticated');

    // Deep link incompleto em sessão já autenticada cancela sem deslogar
    state = transitionAuthState(state, { type: 'AUTH_STARTED' });
    state = transitionAuthState(state, { type: 'AUTH_CANCELLED' });
    expect(state.phase).toBe('authenticated');
    expect(state.session?.token).toBe('t-link');
  });

  it('password_recovery resiste a SIGNED_IN/TOKEN_REFRESHED/USER_UPDATED e só libera em PASSWORD_UPDATED', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, { type: 'BOOT_RESOLVED', session: null, user: null });

    // Fluxo implícito (#access_token=...&type=recovery): setSession emite SIGNED_IN antes de resolver
    state = transitionAuthState(state, { type: 'RECOVERY_LINK_STARTED' });
    expect(state.phase).toBe('authenticating');
    expect(state.pendingRecovery).toBe(true);

    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_IN',
      session: { token: 't-rec-1' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('password_recovery');
    expect(state.pendingRecovery).toBe(false);
    expect(state.session?.token).toBe('t-rec-1');

    // Auto-refresh ou USER_UPDATED em segundo plano NÃO pode redirecionar para authenticated
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'TOKEN_REFRESHED',
      session: { token: 't-rec-2' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('password_recovery');
    expect(state.session?.token).toBe('t-rec-2');

    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'USER_UPDATED',
      session: { token: 't-rec-2' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('password_recovery');

    // Somente PASSWORD_UPDATED conclui o fluxo para authenticated
    state = transitionAuthState(state, {
      type: 'PASSWORD_UPDATED',
      session: { token: 't-rec-2' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('authenticated');
    expect(state.hasLockedOfflineData).toBe(false);
  });

  it('cancelar ou receber SIGNED_OUT em password_recovery preserva hasLockedOfflineData sem apagar dados', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, {
      type: 'BOOT_RESOLVED',
      session: { token: 't1' },
      user: { id: 'u1' },
    });
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('session_expired_locked');
    expect(state.hasLockedOfflineData).toBe(true);

    // Entra em recovery mantendo hasLockedOfflineData
    state = transitionAuthState(state, { type: 'RECOVERY_LINK_STARTED' });
    state = transitionAuthState(state, {
      type: 'RECOVERY_SESSION_READY',
      session: { token: 't-rec' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('password_recovery');
    expect(state.hasLockedOfflineData).toBe(true);
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(false);

    // signOut({ scope: 'local' }) emite SIGNED_OUT -> restaura session_expired_locked intacto
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('session_expired_locked');
    expect(state.session).toBeNull();
    expect(deriveAuthFlags(state).sessionExpiredLocked).toBe(true);

    // Novo recovery + RECOVERY_CANCELLED explícito também preserva session_expired_locked
    state = transitionAuthState(state, {
      type: 'RECOVERY_SESSION_READY',
      session: { token: 't-rec-2' },
      user: { id: 'u1' },
    });
    state = transitionAuthState(state, { type: 'RECOVERY_CANCELLED' });
    expect(state.phase).toBe('session_expired_locked');
    expect(state.session).toBeNull();
  });

  it('signing_out bloqueia todos os eventos de recuperação de senha', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, {
      type: 'BOOT_RESOLVED',
      session: { token: 't1' },
      user: { id: 'u1' },
    });
    state = transitionAuthState(state, { type: 'SIGN_OUT_STARTED' });

    state = transitionAuthState(state, { type: 'RECOVERY_LINK_STARTED' });
    state = transitionAuthState(state, {
      type: 'RECOVERY_SESSION_READY',
      session: { token: 't-rec' },
      user: { id: 'u1' },
    });
    state = transitionAuthState(state, { type: 'PASSWORD_UPDATED' });
    state = transitionAuthState(state, { type: 'RECOVERY_CANCELLED' });

    expect(state.phase).toBe('signing_out');
    expect(state.session).toBeNull();
  });

  it('falha de código OTP em RECOVERY_LINK_STARTED preserva hasLockedOfflineData e permite nova tentativa', () => {
    let state = createInitialAuthMachineState<FakeSession, FakeUser>();
    state = transitionAuthState(state, {
      type: 'BOOT_RESOLVED',
      session: { token: 't1' },
      user: { id: 'u1' },
    });
    state = transitionAuthState(state, {
      type: 'SUPABASE_EVENT',
      event: 'SIGNED_OUT',
      session: null,
      user: null,
    });
    expect(state.phase).toBe('session_expired_locked');

    // Usuário digita OTP errado -> erro exibido, pendingRecovery resetado, dados offline continuam protegidos
    state = transitionAuthState(state, { type: 'RECOVERY_LINK_STARTED' });
    state = transitionAuthState(state, { type: 'AUTH_FAILED', error: 'Código inválido.' });
    expect(state.phase).toBe('session_expired_locked');
    expect(state.pendingRecovery).toBe(false);
    expect(state.hasLockedOfflineData).toBe(true);
    expect(state.error).toBe('Código inválido.');

    // Nova tentativa com OTP correto entra em password_recovery e conclui após updateUser
    state = transitionAuthState(state, { type: 'RECOVERY_LINK_STARTED' });
    state = transitionAuthState(state, {
      type: 'RECOVERY_SESSION_READY',
      session: { token: 't-otp' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('password_recovery');

    state = transitionAuthState(state, {
      type: 'PASSWORD_UPDATED',
      session: { token: 't-otp' },
      user: { id: 'u1' },
    });
    expect(state.phase).toBe('authenticated');
    expect(state.hasLockedOfflineData).toBe(false);
  });
});

describe('ProductStatus Transitions & SyncBannerState', () => {
  it('impõe transições válidas locais e bloqueia IA em anúncios publicados', () => {
    expect(canTransitionProductStatus('aguardando_aprovacao', 'pronto')).toBe(true);
    expect(canTransitionProductStatus('pronto', 'processando_ia')).toBe(true);
    expect(canTransitionProductStatus('erro', 'processando_ia')).toBe(true);
    expect(canTransitionProductStatus('publicado', 'processando_ia')).toBe(false);
    expect(canTransitionProductStatus('pendente', 'publicado')).toBe(false);

    expect(canTriggerProductAi({ status: 'publicado' })).toEqual({
      allowed: false,
      reason: 'already_published',
    });
    expect(
      canTriggerAiEnrichment(
        { fotos: ['https://cdn/1.jpg'], pending_media_count: 0, status: 'publicado' },
        WIFI_OK
      )
    ).toEqual({
      allowed: false,
      reason: 'already_published',
    });
  });

  it('deriveSyncBannerState prioriza portal cativo, syncing, offline e trata erro de pullDelta com fila 0', () => {
    expect(
      deriveSyncBannerState({
        isSyncing: false,
        unsyncedCount: 0,
        blockedReason: null,
        lastSyncError: null,
        network: WIFI_OK,
      }).kind
    ).toBe('hidden');

    // Durante retry (`isSyncing: true`), não exibe banner de erro antigo sobrepondo o spinner
    expect(
      deriveSyncBannerState({
        isSyncing: true,
        unsyncedCount: 2,
        blockedReason: null,
        lastSyncError: 'Timeout anterior',
        network: WIFI_OK,
      }).kind
    ).toBe('syncing');

    // Erro de pullDelta com unsyncedCount === 0 exibe mensagem coerente (não "Pendência na fila (0)")
    const pullErr = deriveSyncBannerState({
      isSyncing: false,
      unsyncedCount: 0,
      blockedReason: null,
      lastSyncError: 'Falha ao buscar delta',
      network: WIFI_OK,
    });
    expect(pullErr.kind).toBe('sync_error');
    if (pullErr.kind === 'sync_error') {
      expect(pullErr.message).not.toContain('(0)');
    }

    // `transport: 'none'` é tratado como offline mesmo se flags booleanas estiverem defasadas
    expect(
      deriveSyncBannerState({
        isSyncing: false,
        unsyncedCount: 1,
        blockedReason: null,
        lastSyncError: 'Erro antigo',
        network: { ...WIFI_OK, transport: 'none' },
      }).kind
    ).toBe('offline');
  });
});
