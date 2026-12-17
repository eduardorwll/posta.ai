import { describe, expect, it } from 'bun:test';

import {
  createInitialAuthMachineState,
  deriveAuthFlags,
  transitionAuthState,
} from '@/domain/authState';
import {
  INITIAL_CHANNEL_PANEL_STATE,
  reconcilePersistedChannelStatus,
  transitionChannelPanelState,
} from '@/domain/channelSessionMachine';
import {
  createInitialProbeState,
  transitionProbeState,
} from '@/domain/probeMachine';
import { canTransitionProductStatus, canTriggerProductAi } from '@/domain/product';
import { createDefaultChannelSessions } from '@/domain/rpaChannels';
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
  it('trava sincronamente em importing_cookies/verifying_profile/running_job e impede concorrência', () => {
    const first = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'BEGIN_IMPORT_COOKIES',
      userId: 'u1',
      canal: 'enjoei',
      nowMs: 1_000,
    });
    expect(first.accepted).toBe(true);
    expect(first.state.phase).toBe('importing_cookies');

    const concurrentVerify = transitionBrowserSession(first.state, {
      type: 'BEGIN_VERIFY_PROFILE',
      userId: 'u1',
      canal: 'facebook_marketplace',
      nowMs: 1_001,
    });
    expect(concurrentVerify.accepted).toBe(false);
    expect(concurrentVerify.state.phase).toBe('importing_cookies');

    const concurrentJob = transitionBrowserSession(first.state, {
      type: 'BEGIN_JOB',
      userId: 'u1',
      canal: 'enjoei',
      jobId: 'job-1',
      nowMs: 1_002,
    });
    expect(concurrentJob.accepted).toBe(false);

    const closing = transitionBrowserSession(first.state, {
      type: 'BEGIN_CLOSE',
      authenticated: true,
    });
    expect(closing.accepted).toBe(true);
    expect(closing.state.phase).toBe('closing');
    if (closing.state.phase === 'closing') {
      expect(closing.state.authenticated).toBe(true);
    }

    const finished = transitionBrowserSession(closing.state, { type: 'FINISH_CLOSE' });
    expect(finished.accepted).toBe(true);
    expect(finished.state.phase).toBe('idle');
  });

  it('suporta BEGIN_VERIFY_PROFILE e BEGIN_JOB e impede FINISH_CLOSE fora de closing', () => {
    const noFinish = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'FINISH_CLOSE',
    });
    expect(noFinish.accepted).toBe(false);

    const verifying = transitionBrowserSession(INITIAL_BROWSER_SESSION_STATE, {
      type: 'BEGIN_VERIFY_PROFILE',
      userId: 'u1',
      canal: 'olx',
      nowMs: 2_000,
    });
    expect(verifying.accepted).toBe(true);
    expect(verifying.state.phase).toBe('verifying_profile');

    let idleAgain = transitionBrowserSession(verifying.state, {
      type: 'BEGIN_CLOSE',
      authenticated: false,
    }).state;
    idleAgain = transitionBrowserSession(idleAgain, { type: 'FINISH_CLOSE' }).state;
    expect(idleAgain.phase).toBe('idle');

    const job = transitionBrowserSession(idleAgain, {
      type: 'BEGIN_JOB',
      userId: 'u1',
      canal: 'facebook_marketplace',
      jobId: 'j-99',
      nowMs: 3_000,
    });
    expect(job.accepted).toBe(true);
    expect(job.state.phase).toBe('running_job');
  });
});

describe('ChannelPanelMachineState (src/domain/channelSessionMachine.ts)', () => {
  it('verificação passiva reconcilia aguardando_login legado sem iniciar coleta nem exibir cancelar', () => {
    expect(reconcilePersistedChannelStatus('aguardando_login', null)).toBe('desconectado');
    expect(reconcilePersistedChannelStatus('aguardando_login', '2026-12-01T10:00:00Z')).toBe(
      'expirado'
    );

    const rawSessions = createDefaultChannelSessions();
    const withLegacy = {
      ...rawSessions,
      enjoei: {
        ...rawSessions.enjoei,
        status: 'aguardando_login' as const,
      },
    };

    const loaded = transitionChannelPanelState(INITIAL_CHANNEL_PANEL_STATE, {
      type: 'STATUS_LOADED',
      requestSeq: INITIAL_CHANNEL_PANEL_STATE.requestSeq,
      worker: { online: false },
      sessions: withLegacy as unknown as ReturnType<typeof createDefaultChannelSessions>,
      diagnosticError: null,
    });

    expect(loaded.phase).toBe('idle');
    expect(loaded.sessions.enjoei.status).toBe('desconectado');

    // Resposta obsoleta é descartada
    const refreshed = transitionChannelPanelState(loaded, { type: 'REFRESH_REQUESTED' });
    const stale = transitionChannelPanelState(refreshed, {
      type: 'STATUS_LOADED',
      requestSeq: loaded.requestSeq,
      worker: { online: true },
      sessions: createDefaultChannelSessions(),
      diagnosticError: null,
    });
    expect(stale.phase).toBe('checking_status');
  });

  it('protege fluxo 2FA contra APP_FOREGROUND, evita corrida de extração e preserva cookies no sync_failed', () => {
    let state = transitionChannelPanelState(INITIAL_CHANNEL_PANEL_STATE, {
      type: 'STATUS_LOADED',
      requestSeq: 1,
      worker: { online: true, tailscaleUrl: 'https://pc.tailnet.ts.net' },
      sessions: createDefaultChannelSessions(),
      diagnosticError: null,
    });

    state = transitionChannelPanelState(state, {
      type: 'USER_TAPPED_CHANNEL',
      canal: 'enjoei',
      mode: 'connect',
    });
    expect(state.phase).toBe('collecting');

    state = transitionChannelPanelState(state, { type: 'MODAL_READY' });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('awaiting_user_login');
    }

    // Usuário troca para app SMS/Authenticator e volta -> APP_FOREGROUND não interrompe coleta!
    state = transitionChannelPanelState(state, { type: 'APP_FOREGROUND' });
    expect(state.phase).toBe('collecting');
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('awaiting_user_login');
    }

    // Trava síncrona contra múltiplos onNavigationStateChange
    state = transitionChannelPanelState(state, { type: 'AUTH_CANDIDATE_DETECTED' });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('extracting_cookies');
    }

    const cookies = [{ name: 'enjoei_token', value: 'tok_123456', domain: '.enjoei.com.br' }];
    state = transitionChannelPanelState(state, { type: 'COOKIES_CAPTURED', cookies });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('syncing_to_worker');
    }

    // Queda do Tailscale preserva pendingCookies para retry em 1 toque
    state = transitionChannelPanelState(state, {
      type: 'IMPORT_NETWORK_ERROR',
      error: 'Tailscale inacessível',
    });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('sync_failed');
      expect(state.pendingCookies).toEqual(cookies);
    }

    state = transitionChannelPanelState(state, { type: 'RETRY_IMPORT_TAPPED' });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('syncing_to_worker');
    }

    state = transitionChannelPanelState(state, {
      type: 'IMPORT_SUCCEEDED',
      validatedAt: '2026-12-16T19:00:00Z',
    });
    expect(state.phase).toBe('checking_status');
    expect(state.sessions.enjoei.status).toBe('conectado');
  });

  it('cobre todos os ramos restantes da ChannelPanelMachineState (verify, erros, OAuth, cookies_not_ready, dismiss)', () => {
    // STATUS_LOAD_FAILED -> error -> USER_TAPPED_CHANNEL(verify) -> VERIFY_COMPLETED -> idle
    let state = transitionChannelPanelState(INITIAL_CHANNEL_PANEL_STATE, {
      type: 'STATUS_LOAD_FAILED',
      requestSeq: INITIAL_CHANNEL_PANEL_STATE.requestSeq,
      error: 'Falha de rede',
    });
    expect(state.phase).toBe('error');

    state = transitionChannelPanelState(state, {
      type: 'USER_TAPPED_CHANNEL',
      canal: 'enjoei',
      mode: 'verify',
    });
    expect(state.phase).toBe('verifying_channel');

    // Ignora USER_TAPPED_CHANNEL enquanto verificando
    expect(
      transitionChannelPanelState(state, {
        type: 'USER_TAPPED_CHANNEL',
        canal: 'olx',
        mode: 'connect',
      }).phase
    ).toBe('verifying_channel');

    state = transitionChannelPanelState(state, {
      type: 'VERIFY_COMPLETED',
      canal: 'enjoei',
      status: 'conectado',
      error: null,
    });
    expect(state.phase).toBe('idle');
    expect(state.sessions.enjoei.status).toBe('conectado');

    // Fluxo de COLLECTION_BLOCKED quando não há CookieBridge/worker
    state = transitionChannelPanelState(state, {
      type: 'USER_TAPPED_CHANNEL',
      canal: 'olx',
      mode: 'connect',
    });
    state = transitionChannelPanelState(state, {
      type: 'COLLECTION_BLOCKED',
      error: 'Requer Dev Build',
    });
    expect(state.phase).toBe('idle');
    expect(state.actionError).toBe('Requer Dev Build');

    // OAuth bloqueado, cookies not ready, verification_failed -> retry_login -> dismiss
    state = transitionChannelPanelState(state, {
      type: 'USER_TAPPED_CHANNEL',
      canal: 'facebook_marketplace',
      mode: 'connect',
    });
    state = transitionChannelPanelState(state, { type: 'MODAL_READY' });
    state = transitionChannelPanelState(state, {
      type: 'OAUTH_BLOCKED_DETECTED',
      notice: 'Use e-mail e senha.',
    });
    if (state.phase === 'collecting') {
      expect(state.modalNotice).toBe('Use e-mail e senha.');
    }

    state = transitionChannelPanelState(state, { type: 'USER_CONFIRMED_LOGIN' });
    state = transitionChannelPanelState(state, {
      type: 'COOKIES_NOT_READY',
      notice: 'Conclua o login.',
    });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('awaiting_user_login');
      expect(state.modalNotice).toBe('Conclua o login.');
    }

    state = transitionChannelPanelState(state, { type: 'USER_CONFIRMED_LOGIN' });
    state = transitionChannelPanelState(state, {
      type: 'COOKIES_CAPTURED',
      cookies: [{ name: 'c_user', value: '10000123', domain: '.facebook.com' }],
    });
    state = transitionChannelPanelState(state, {
      type: 'IMPORT_VERIFICATION_FAILED',
      error: 'Checkpoint detectado.',
    });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('verification_failed');
      expect(state.pendingCookies).toBeNull();
    }

    state = transitionChannelPanelState(state, { type: 'RETRY_LOGIN_IN_MODAL' });
    if (state.phase === 'collecting') {
      expect(state.subPhase).toBe('awaiting_user_login');
    }

    state = transitionChannelPanelState(state, { type: 'MODAL_DISMISSED' });
    expect(state.phase).toBe('idle');
  });
});

describe('DiagnosticProbeState (src/domain/probeMachine.ts)', () => {
  it('ignora START duplicado, descarta RESOLVED obsoleto e suporta RESET', () => {
    let state = createInitialProbeState<{ success: boolean }>();
    state = transitionProbeState(state, { type: 'START' });
    expect(state.phase).toBe('running');
    expect(state.requestSeq).toBe(1);

    // Duplo clique ignorado
    const dup = transitionProbeState(state, { type: 'START' });
    expect(dup.requestSeq).toBe(1);

    // Resposta obsoleta ignorada
    const stale = transitionProbeState(state, {
      type: 'RESOLVED',
      requestSeq: 0,
      ok: true,
      result: { success: true },
    });
    expect(stale.phase).toBe('running');

    state = transitionProbeState(state, {
      type: 'RESOLVED',
      requestSeq: 1,
      ok: false,
      result: { success: false },
    });
    expect(state.phase).toBe('failed');

    state = transitionProbeState(state, { type: 'RESET' });
    expect(state.phase).toBe('idle');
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
