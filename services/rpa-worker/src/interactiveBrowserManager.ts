import { randomUUID } from 'node:crypto';
import { access, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CHANNEL_LOGIN_SPECS,
  isAuthenticatedChannelSession,
  normalizeImportedCookies,
  type NormalizedPlaywrightCookie,
  type SimpleCookie,
  type SupportedRpaChannel,
} from './channelDetectors.ts';
import {
  INITIAL_BROWSER_SESSION_STATE,
  transitionBrowserSession,
  type BrowserSessionState,
} from './sessionMachine.ts';

const DEFAULT_FLUSH_DELAY_MS = 1_000;
const VERIFY_GOTO_TIMEOUT_MS = 18_000;
const VERIFY_NETWORK_IDLE_MS = 2_500;

export type DurableChannelStatus = 'desconectado' | 'conectado' | 'expirado';

export class HttpPayloadError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * Sanitiza exceções antes de escrever logs para garantir que nenhum cookie, token ou payload sensível vaze.
 */
export function sanitizeErrorForLog(err: unknown): string {
  if (err instanceof HttpPayloadError) {
    return `HttpPayloadError(${err.statusCode}): ${err.message}`;
  }
  if (err instanceof Error) {
    const cleaned = err.message
      .replace(/[{[][\s\S]*/g, '[redacted-payload]')
      .replace(/(cookie|cookies|value|token|authorization|xs|c_user)\s*[:=]\s*\S+/gi, '$1=[redacted]')
      .slice(0, 180);
    return `${err.name}: ${cleaned}`;
  }
  return 'UnknownError';
}

export interface PersistedChannelStatusInfo {
  status: DurableChannelStatus;
  ultima_validacao_at: string | null;
  ultimo_erro: string | null;
}

export interface BrowserSessionPersistence {
  upsertSessionStatus(params: {
    userId: string;
    canal: SupportedRpaChannel;
    status: DurableChannelStatus;
    ultimaValidacaoAt?: string;
    ultimoErro: string | null;
  }): Promise<void>;
  requeueReauthJobs(userId: string, canal: SupportedRpaChannel): Promise<void>;
  reconcileStaleSessions(userId: string): Promise<number>;
  listPersistedSessions(
    userId: string
  ): Promise<Record<SupportedRpaChannel, PersistedChannelStatusInfo>>;
}

export interface BrowserPageLike {
  goto: (url: string, opts: { waitUntil: string; timeout: number }) => Promise<void>;
  waitForLoadState: (state: string, opts: { timeout: number }) => Promise<void>;
  url: () => string;
}

export interface BrowserContextLike {
  pages: () => unknown[];
  newPage: () => Promise<unknown>;
  cookies: () => Promise<SimpleCookie[]>;
  addCookies: (cookies: NormalizedPlaywrightCookie[]) => Promise<void>;
  close: () => Promise<void>;
}

export interface InteractiveBrowserManagerDeps {
  profilesDir: string;
  persistence: BrowserSessionPersistence;
  flushDelayMs?: number;
  launchPersistentContext?: (
    profileDir: string,
    options: Record<string, unknown>
  ) => Promise<BrowserContextLike>;
}

export interface ImportCookiesOutcome {
  authenticated: boolean;
  reason?: 'verification_failed';
  finalHost?: string;
}

export interface VerifyProfileOutcome {
  authenticated: boolean;
  status: DurableChannelStatus;
}

export interface ChannelProfileSnapshot {
  has_local_profile: boolean;
}

async function defaultLaunchPersistentContext(
  profileDir: string,
  options: Record<string, unknown>
): Promise<BrowserContextLike> {
  const { chromium } = await import('patchright');
  const launched = await chromium.launchPersistentContext(profileDir, options);
  return launched as unknown as BrowserContextLike;
}

function sanitizeUserSegment(userId: string): string {
  return userId.replace(/[^a-zA-Z0-9-]/g, '');
}

async function clearChromiumLocks(dir: string): Promise<void> {
  await Promise.all([
    rm(join(dir, 'SingletonLock'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonSocket'), { force: true }).catch(() => {}),
    rm(join(dir, 'SingletonCookie'), { force: true }).catch(() => {}),
  ]);
}

async function ensureProfileDir(
  profilesDir: string,
  userId: string,
  canal: SupportedRpaChannel
): Promise<string> {
  const safeUser = sanitizeUserSegment(userId);
  const dir = join(profilesDir, safeUser, canal);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await clearChromiumLocks(dir);
  return dir;
}

async function hasCookieDbFile(profileDir: string): Promise<boolean> {
  try {
    await access(join(profileDir, 'Default', 'Cookies'));
    return true;
  } catch {
    return false;
  }
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gerencia o ciclo single-flight do Chromium (Patchright) no display Xvfb `:99`
 * para importação validada em staging e verificação de perfis persistentes.
 */
export class InteractiveBrowserManager {
  private readonly profilesDir: string;
  private readonly persistence: BrowserSessionPersistence;
  private readonly flushDelayMs: number;
  private readonly launchPersistentContextFn: (
    profileDir: string,
    options: Record<string, unknown>
  ) => Promise<BrowserContextLike>;

  private browserState: BrowserSessionState = INITIAL_BROWSER_SESSION_STATE;
  private activeOperationPromise: Promise<void> | null = null;
  private shuttingDown = false;

  constructor(deps: InteractiveBrowserManagerDeps) {
    this.profilesDir = deps.profilesDir;
    this.persistence = deps.persistence;
    this.flushDelayMs = deps.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS;
    this.launchPersistentContextFn = deps.launchPersistentContext ?? defaultLaunchPersistentContext;
  }

  getState(): BrowserSessionState {
    return this.browserState;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  async getProfilesSnapshot(
    userId: string,
    activeChannels: readonly SupportedRpaChannel[]
  ): Promise<Record<SupportedRpaChannel, ChannelProfileSnapshot>> {
    const safeUser = sanitizeUserSegment(userId);
    const result: Record<SupportedRpaChannel, ChannelProfileSnapshot> = {
      enjoei: { has_local_profile: false },
      facebook_marketplace: { has_local_profile: false },
      olx: { has_local_profile: false },
    };

    await Promise.all(
      activeChannels.map(async (canal) => {
        const profileDir = join(this.profilesDir, safeUser, canal);
        result[canal] = { has_local_profile: await hasCookieDbFile(profileDir) };
      })
    );

    return result;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.activeOperationPromise) {
      await this.activeOperationPromise.catch(() => {});
    }
  }

  async importAndVerifyCookies(
    userId: string,
    canal: SupportedRpaChannel,
    rawCookies: readonly SimpleCookie[]
  ): Promise<ImportCookiesOutcome> {
    if (this.shuttingDown) {
      throw new HttpPayloadError(503, 'Worker em encerramento.');
    }

    const normalized = normalizeImportedCookies(canal, rawCookies);
    if (normalized.length === 0) {
      throw new HttpPayloadError(400, 'Nenhum cookie válido encontrado para este canal.');
    }

    const begin = transitionBrowserSession(this.browserState, {
      type: 'BEGIN_IMPORT_COOKIES',
      userId,
      canal,
      nowMs: Date.now(),
    });
    if (!begin.accepted) {
      const busyCanal = this.browserState.phase !== 'idle' ? this.browserState.canal : canal;
      throw new HttpPayloadError(
        409,
        `O publicador está ocupado com outro processo (${busyCanal}). Aguarde alguns segundos.`
      );
    }
    this.browserState = begin.state;

    let authenticated = false;
    const task = (async (): Promise<ImportCookiesOutcome> => {
      const spec = CHANNEL_LOGIN_SPECS[canal];
      const stagingDir = join(tmpdir(), `posta-ai-import-${randomUUID()}`);
      let stagingCtx: BrowserContextLike | null = null;
      let realCtx: BrowserContextLike | null = null;

      try {
        await mkdir(stagingDir, { recursive: true, mode: 0o700 });
        stagingCtx = await this.launchPersistentContextFn(stagingDir, {
          headless: false,
          viewport: { width: 430, height: 900 },
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        });

        await stagingCtx.addCookies(normalized);
        const page = ((stagingCtx.pages()[0] ??
          (await stagingCtx.newPage())) as unknown) as BrowserPageLike;

        await page.goto(spec.verifyUrl, {
          waitUntil: 'domcontentloaded',
          timeout: VERIFY_GOTO_TIMEOUT_MS,
        });
        await page.waitForLoadState('networkidle', { timeout: VERIFY_NETWORK_IDLE_MS }).catch(() => {});

        const finalUrl = page.url();
        const finalCookies = await stagingCtx.cookies();
        authenticated = isAuthenticatedChannelSession(canal, finalUrl, finalCookies);

        await stagingCtx.close().catch(() => {});
        stagingCtx = null;

        if (!authenticated) {
          let finalHost: string | undefined;
          try {
            finalHost = new URL(finalUrl).hostname;
          } catch {
            finalHost = undefined;
          }
          return {
            authenticated: false,
            reason: 'verification_failed',
            finalHost,
          };
        }

        // Somente grava no perfil persistente real após confirmação bem-sucedida em staging
        const cookiesToPersist = normalizeImportedCookies(
          canal,
          finalCookies.length > 0 ? finalCookies : normalized
        );
        const profileDir = await ensureProfileDir(this.profilesDir, userId, canal);
        realCtx = await this.launchPersistentContextFn(profileDir, {
          headless: false,
          viewport: { width: 430, height: 900 },
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        });
        await realCtx.addCookies(cookiesToPersist);
        await sleepMs(this.flushDelayMs);
        await realCtx.close().catch(() => {});
        realCtx = null;

        await this.persistence.upsertSessionStatus({
          userId,
          canal,
          status: 'conectado',
          ultimaValidacaoAt: new Date().toISOString(),
          ultimoErro: null,
        });
        await this.persistence.requeueReauthJobs(userId, canal);

        return { authenticated: true };
      } catch (err) {
        if (err instanceof HttpPayloadError) {
          throw err;
        }
        console.error(`[rpa-worker] Falha ao importar/validar sessão de ${canal}: ${sanitizeErrorForLog(err)}`);
        throw new HttpPayloadError(
          502,
          `Não foi possível validar a sessão de ${canal} no navegador local.`
        );
      } finally {
        if (stagingCtx) {
          await stagingCtx.close().catch(() => {});
        }
        if (realCtx) {
          await realCtx.close().catch(() => {});
        }
        await rm(stagingDir, { recursive: true, force: true }).catch(() => {});

        this.browserState = transitionBrowserSession(this.browserState, {
          type: 'BEGIN_CLOSE',
          authenticated,
        }).state;
        this.browserState = transitionBrowserSession(this.browserState, {
          type: 'FINISH_CLOSE',
        }).state;
        this.activeOperationPromise = null;
      }
    })();

    this.activeOperationPromise = task.then(
      () => undefined,
      () => undefined
    );
    return await task;
  }

  async verifyStoredProfile(
    userId: string,
    canal: SupportedRpaChannel
  ): Promise<VerifyProfileOutcome> {
    if (this.shuttingDown) {
      throw new HttpPayloadError(503, 'Worker em encerramento.');
    }

    const begin = transitionBrowserSession(this.browserState, {
      type: 'BEGIN_VERIFY_PROFILE',
      userId,
      canal,
      nowMs: Date.now(),
    });
    if (!begin.accepted) {
      const busyCanal = this.browserState.phase !== 'idle' ? this.browserState.canal : canal;
      throw new HttpPayloadError(
        409,
        `O publicador está ocupado com outro processo (${busyCanal}). Aguarde alguns segundos.`
      );
    }
    this.browserState = begin.state;

    let authenticated = false;
    const task = (async (): Promise<VerifyProfileOutcome> => {
      const spec = CHANNEL_LOGIN_SPECS[canal];
      const safeUser = sanitizeUserSegment(userId);
      const profileDir = join(this.profilesDir, safeUser, canal);
      let ctx: BrowserContextLike | null = null;

      try {
        const exists = await hasCookieDbFile(profileDir);
        if (!exists) {
          await this.persistence.upsertSessionStatus({
            userId,
            canal,
            status: 'desconectado',
            ultimoErro: null,
          });
          return { authenticated: false, status: 'desconectado' };
        }

        await clearChromiumLocks(profileDir);
        ctx = await this.launchPersistentContextFn(profileDir, {
          headless: false,
          viewport: { width: 430, height: 900 },
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        });

        const page = ((ctx.pages()[0] ?? (await ctx.newPage())) as unknown) as BrowserPageLike;
        await page.goto(spec.verifyUrl, {
          waitUntil: 'domcontentloaded',
          timeout: VERIFY_GOTO_TIMEOUT_MS,
        });
        await page.waitForLoadState('networkidle', { timeout: VERIFY_NETWORK_IDLE_MS }).catch(() => {});

        const cookies = await ctx.cookies();
        authenticated = isAuthenticatedChannelSession(canal, page.url(), cookies);

        await ctx.close().catch(() => {});
        ctx = null;

        if (authenticated) {
          await this.persistence.upsertSessionStatus({
            userId,
            canal,
            status: 'conectado',
            ultimaValidacaoAt: new Date().toISOString(),
            ultimoErro: null,
          });
          await this.persistence.requeueReauthJobs(userId, canal);
          return { authenticated: true, status: 'conectado' };
        }

        await this.persistence.upsertSessionStatus({
          userId,
          canal,
          status: 'expirado',
          ultimoErro: 'Sessão expirada no canal. Conecte novamente.',
        });
        return { authenticated: false, status: 'expirado' };
      } catch (err) {
        if (err instanceof HttpPayloadError) {
          throw err;
        }
        console.error(`[rpa-worker] Falha ao revalidar ${canal}: ${sanitizeErrorForLog(err)}`);
        throw new HttpPayloadError(
          502,
          `Não foi possível revalidar o perfil de ${canal} agora.`
        );
      } finally {
        if (ctx) {
          await ctx.close().catch(() => {});
        }
        this.browserState = transitionBrowserSession(this.browserState, {
          type: 'BEGIN_CLOSE',
          authenticated,
        }).state;
        this.browserState = transitionBrowserSession(this.browserState, {
          type: 'FINISH_CLOSE',
        }).state;
        this.activeOperationPromise = null;
      }
    })();

    this.activeOperationPromise = task.then(
      () => undefined,
      () => undefined
    );
    return await task;
  }
}
