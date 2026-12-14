import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CHANNEL_LOGIN_SPECS,
  isAuthenticatedChannelSession,
} from './channelDetectors.ts';
import {
  INITIAL_BROWSER_SESSION_STATE,
  transitionBrowserSession,
  type BrowserSessionState,
} from './sessionMachine.ts';
import type { EphemeralSessionStore, SupportedRpaChannel } from './sessionTokens.ts';

const INTERACTIVE_SESSION_TIMEOUT_MS = 5 * 60 * 1000;
const AUTH_FLUSH_DELAY_MS = 4_000;

export type CloseReason = 'timeout' | 'error' | 'user_cancelled';

export class HttpPayloadError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface BrowserSessionPersistence {
  upsertSessionStatus(params: {
    userId: string;
    canal: SupportedRpaChannel;
    status: 'aguardando_login' | 'conectado' | 'desconectado' | 'expirado';
    ultimaValidacaoAt?: string;
    ultimoErro: string | null;
  }): Promise<void>;
  requeueReauthJobs(userId: string, canal: SupportedRpaChannel): Promise<void>;
}

export interface BrowserContextLike {
  pages: () => unknown[];
  newPage: () => Promise<unknown>;
  cookies: () => Promise<{ name: string; value: string; domain?: string }[]>;
  close: () => Promise<void>;
  on: (event: string, listener: () => void) => void;
}

export interface InteractiveBrowserManagerDeps {
  profilesDir: string;
  sessionStore: Pick<EphemeralSessionStore, 'revokeAllForUserChannel'>;
  persistence: BrowserSessionPersistence;
  launchPersistentContext?: (
    profileDir: string,
    options: Record<string, unknown>
  ) => Promise<BrowserContextLike>;
}

async function defaultLaunchPersistentContext(
  profileDir: string,
  options: Record<string, unknown>
): Promise<BrowserContextLike> {
  const { chromium } = await import('patchright');
  const launched = await chromium.launchPersistentContext(profileDir, options);
  return launched as unknown as BrowserContextLike;
}

async function ensureProfileDir(
  profilesDir: string,
  userId: string,
  canal: SupportedRpaChannel
): Promise<string> {
  const safeUser = userId.replace(/[^a-zA-Z0-9-]/g, '');
  const dir = join(profilesDir, safeUser, canal);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await Promise.all([
    rm(join(dir, 'SingletonLock'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonSocket'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonCookie'), { force: true }).catch(() => {}),
  ]);
  return dir;
}

/**
 * Gerencia o ciclo de vida single-flight do Chromium interativo (Patchright)
 * governado por `BrowserSessionState`.
 */
export class InteractiveBrowserManager {
  private readonly profilesDir: string;
  private readonly sessionStore: Pick<EphemeralSessionStore, 'revokeAllForUserChannel'>;
  private readonly persistence: BrowserSessionPersistence;
  private readonly launchPersistentContextFn: (
    profileDir: string,
    options: Record<string, unknown>
  ) => Promise<BrowserContextLike>;

  private browserState: BrowserSessionState = INITIAL_BROWSER_SESSION_STATE;
  private activeCloseHandler: ((errorMessage?: string, reason?: CloseReason) => Promise<void>) | null =
    null;
  private activeRecheckAuth: (() => Promise<boolean>) | null = null;
  private inFlightLaunchPromise: Promise<void> | null = null;
  private shuttingDown = false;
  private readonly lastAuthenticatedByChannel = new Map<SupportedRpaChannel, number>();

  constructor(deps: InteractiveBrowserManagerDeps) {
    this.profilesDir = deps.profilesDir;
    this.sessionStore = deps.sessionStore;
    this.persistence = deps.persistence;
    this.launchPersistentContextFn = deps.launchPersistentContext ?? defaultLaunchPersistentContext;
  }

  getState(): BrowserSessionState {
    return this.browserState;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  isRecentlyAuthenticated(canal: SupportedRpaChannel, windowMs = 60_000): boolean {
    const recentAuthMs = this.lastAuthenticatedByChannel.get(canal) ?? 0;
    return Date.now() - recentAuthMs < windowMs;
  }

  async recheckActiveSession(userId: string, canal: SupportedRpaChannel): Promise<boolean> {
    if (
      this.browserState.phase === 'idle' ||
      this.browserState.userId !== userId ||
      this.browserState.canal !== canal
    ) {
      return false;
    }
    if (this.activeRecheckAuth) {
      return await this.activeRecheckAuth();
    }
    return this.browserState.phase === 'authenticated_flushing';
  }

  async cancelSession(requestedCanal: string): Promise<{
    cancelled: boolean;
    alreadyAuthenticated?: boolean;
  }> {
    if (this.browserState.phase === 'authenticated_flushing') {
      return { cancelled: false, alreadyAuthenticated: true };
    }
    if (this.browserState.phase === 'idle') {
      return { cancelled: false };
    }
    if (requestedCanal && this.browserState.canal !== requestedCanal) {
      throw new HttpPayloadError(
        409,
        `Outro canal (${this.browserState.canal}) está em andamento no momento.`
      );
    }
    if (this.activeCloseHandler) {
      await this.activeCloseHandler(undefined, 'user_cancelled');
    }
    return { cancelled: true };
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.inFlightLaunchPromise) {
      await this.inFlightLaunchPromise.catch(() => {});
    }
    if (this.activeCloseHandler) {
      await this.activeCloseHandler().catch(() => {});
    }
  }

  async launchSession(
    userId: string,
    canal: SupportedRpaChannel
  ): Promise<'already_authenticated' | 'awaiting_login'> {
    if (this.shuttingDown) {
      throw new HttpPayloadError(503, 'Worker em encerramento.');
    }

    // Trava síncrona ANTES do primeiro `await` — elimina corrida de SingletonLock
    const begin = transitionBrowserSession(this.browserState, {
      type: 'BEGIN_LAUNCH',
      userId,
      canal,
      nowMs: Date.now(),
    });
    if (!begin.accepted) {
      const busyCanal = this.browserState.phase !== 'idle' ? this.browserState.canal : canal;
      throw new HttpPayloadError(
        409,
        `Já existe uma sessão interativa em andamento (${busyCanal}). Conclua ou aguarde o encerramento.`
      );
    }
    this.browserState = begin.state;

    let context: BrowserContextLike | null = null;
    let sessionTimeoutId: ReturnType<typeof setTimeout> | null = null;
    let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const closeSession = async (errorMessage?: string, reason?: CloseReason) => {
      const closing = transitionBrowserSession(this.browserState, { type: 'BEGIN_CLOSE' });
      if (!closing.accepted || closing.state.phase !== 'closing') {
        return;
      }
      this.browserState = closing.state;
      const wasAuthenticated = closing.state.authenticated;

      if (sessionTimeoutId) {
        clearTimeout(sessionTimeoutId);
        sessionTimeoutId = null;
      }
      if (flushTimeoutId) {
        clearTimeout(flushTimeoutId);
        flushTimeoutId = null;
      }

      this.activeRecheckAuth = null;
      this.sessionStore.revokeAllForUserChannel(userId, canal);

      if (context) {
        const ctxToClose = context;
        context = null;
        await ctxToClose.close().catch(() => {});
      }

      if (!wasAuthenticated) {
        if (reason === 'user_cancelled') {
          await this.persistence
            .upsertSessionStatus({
              userId,
              canal,
              status: 'desconectado',
              ultimoErro: null,
            })
            .catch(() => {});
        } else if (errorMessage) {
          await this.persistence
            .upsertSessionStatus({
              userId,
              canal,
              status: 'expirado',
              ultimoErro: errorMessage,
            })
            .catch(() => {});
        }
      }

      this.activeCloseHandler = null;
      this.browserState = transitionBrowserSession(this.browserState, {
        type: 'FINISH_CLOSE',
      }).state;
    };

    this.activeCloseHandler = closeSession;

    const persistAuthenticatedSession = async () => {
      if (sessionTimeoutId) {
        clearTimeout(sessionTimeoutId);
        sessionTimeoutId = null;
      }
      this.lastAuthenticatedByChannel.set(canal, Date.now());
      await this.persistence.upsertSessionStatus({
        userId,
        canal,
        status: 'conectado',
        ultimaValidacaoAt: new Date().toISOString(),
        ultimoErro: null,
      });
      await this.persistence.requeueReauthJobs(userId, canal);
    };

    const verifyAuthState = async (candidateUrl: string) => {
      const nav = transitionBrowserSession(this.browserState, {
        type: 'NAVIGATION_DETECTED',
        url: candidateUrl,
      });
      this.browserState = nav.state;
      if (!nav.accepted || !context) return;

      let urlToCheck: string | null = candidateUrl;
      while (urlToCheck && context && this.browserState.phase === 'verifying') {
        try {
          const cookies = await context.cookies();
          if (this.browserState.phase !== 'verifying') {
            return;
          }

          if (isAuthenticatedChannelSession(canal, urlToCheck, cookies)) {
            const authDone = transitionBrowserSession(this.browserState, {
              type: 'VERIFY_AUTHENTICATED',
            });
            this.browserState = authDone.state;
            if (!authDone.accepted) return;

            await persistAuthenticatedSession();

            flushTimeoutId = setTimeout(() => {
              void closeSession();
            }, AUTH_FLUSH_DELAY_MS);
            return;
          }

          const unauth = transitionBrowserSession(this.browserState, {
            type: 'VERIFY_UNAUTHENTICATED',
          });
          this.browserState = unauth.state;

          if (unauth.recheckUrl) {
            const nextCheck = transitionBrowserSession(this.browserState, {
              type: 'NAVIGATION_DETECTED',
              url: unauth.recheckUrl,
            });
            this.browserState = nextCheck.state;
            urlToCheck = nextCheck.accepted ? unauth.recheckUrl : null;
          } else {
            urlToCheck = null;
          }
        } catch (err) {
          console.error('[rpa-worker] Erro ao verificar conclusão de login:', err);
          const fallback = transitionBrowserSession(this.browserState, {
            type: 'VERIFY_UNAUTHENTICATED',
          });
          this.browserState = fallback.state;
          urlToCheck = null;
        }
      }
    };

    const launchTask = (async (): Promise<'already_authenticated' | 'awaiting_login'> => {
      try {
        const spec = CHANNEL_LOGIN_SPECS[canal];
        if (this.shuttingDown) throw new Error('Worker encerrado durante inicialização.');

        const profileDir = await ensureProfileDir(this.profilesDir, userId, canal);
        if (this.shuttingDown) throw new Error('Worker encerrado durante preparação do perfil.');

        await this.persistence.upsertSessionStatus({
          userId,
          canal,
          status: 'aguardando_login',
          ultimoErro: null,
        });
        if (this.shuttingDown) throw new Error('Worker encerrado antes de abrir o navegador.');

        const launchedContext = await this.launchPersistentContextFn(profileDir, {
          headless: false,
          viewport: { width: 430, height: 900 },
          args: [
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--kiosk',
            '--window-position=0,0',
            '--window-size=430,900',
          ],
        });
        context = launchedContext;

        if (this.shuttingDown) {
          throw new Error('Worker encerrado logo após abrir o navegador.');
        }

        const page = (launchedContext.pages()[0] ??
          (await launchedContext.newPage())) as {
          on: (ev: string, fn: (frame: unknown) => void) => void;
          mainFrame: () => unknown;
          goto: (url: string, opts: { waitUntil: string; timeout: number }) => Promise<void>;
          waitForLoadState: (state: string, opts: { timeout: number }) => Promise<void>;
          url: () => string;
        };

        // Conecta o listener antes do goto para não perder redirecionamentos imediatos
        page.on('framenavigated', (frame) => {
          if (frame !== page.mainFrame()) return;
          const typedFrame = frame as { url: () => string };
          void verifyAuthState(typedFrame.url());
        });

        await page.goto(spec.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});

        if (this.shuttingDown) {
          throw new Error('Worker encerrado após carregamento da página de login.');
        }

        const initialCookies = await launchedContext.cookies();
        if (isAuthenticatedChannelSession(canal, page.url(), initialCookies)) {
          const readyFast = transitionBrowserSession(this.browserState, { type: 'LAUNCH_READY' });
          if (readyFast.accepted) this.browserState = readyFast.state;
          const navFast = transitionBrowserSession(this.browserState, {
            type: 'NAVIGATION_DETECTED',
            url: page.url(),
          });
          if (navFast.accepted) this.browserState = navFast.state;
          const authFast = transitionBrowserSession(this.browserState, {
            type: 'VERIFY_AUTHENTICATED',
          });
          if (authFast.accepted) this.browserState = authFast.state;

          await persistAuthenticatedSession();
          await closeSession();
          return 'already_authenticated';
        }

        const ready = transitionBrowserSession(this.browserState, { type: 'LAUNCH_READY' });
        if (!ready.accepted) {
          throw new Error('Sessão foi cancelada antes de ficar pronta.');
        }
        this.browserState = ready.state;

        sessionTimeoutId = setTimeout(() => {
          void closeSession(
            'Tempo limite de 5 minutos esgotado antes de concluir o login.',
            'timeout'
          );
        }, INTERACTIVE_SESSION_TIMEOUT_MS);

        this.activeRecheckAuth = async () => {
          if (this.browserState.phase === 'authenticated_flushing') return true;
          if (
            this.browserState.phase !== 'awaiting_login' &&
            this.browserState.phase !== 'verifying'
          ) {
            return false;
          }
          await verifyAuthState(page.url());
          return this.getState().phase === 'authenticated_flushing';
        };

        launchedContext.on('close', () => {
          void closeSession('Navegador encerrado antes de confirmar o login.', 'error');
        });

        return 'awaiting_login';
      } catch (err) {
        console.error(`[rpa-worker] Falha ao abrir navegador para ${canal}:`, err);
        await closeSession('Falha ao abrir página de login do canal.', 'error');
        throw new HttpPayloadError(
          502,
          `Não foi possível abrir o navegador para ${canal}. Tente novamente em instantes.`
        );
      } finally {
        this.inFlightLaunchPromise = null;
      }
    })();

    this.inFlightLaunchPromise = launchTask.then(
      () => undefined,
      () => undefined
    );
    return await launchTask;
  }
}
