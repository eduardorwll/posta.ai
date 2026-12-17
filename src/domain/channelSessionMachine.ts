import {
  createDefaultChannelSessions,
  type CanalSessaoInfo,
  type CanalVenda,
  type DurableChannelStatus,
  type SimpleCookie,
} from '@/domain/rpaChannels';

export interface ChannelWorkerSummary {
  online: boolean;
  hostname?: string;
  tailscaleUrl?: string | null;
  lastSeenAt?: string;
  activeChannels?: CanalVenda[];
  browserPhase?: string;
  activeCanal?: CanalVenda | null;
}

export type ChannelCollectionSubPhase =
  | 'clearing_jar'
  | 'awaiting_user_login'
  | 'extracting_cookies'
  | 'syncing_to_worker'
  | 'sync_failed'
  | 'verification_failed';

export type ChannelPanelMachineState =
  | {
      phase: 'checking_status';
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
      actionError: string | null;
    }
  | {
      phase: 'idle';
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
      actionError: string | null;
    }
  | {
      phase: 'verifying_channel';
      canal: CanalVenda;
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
      actionError: string | null;
    }
  | {
      phase: 'collecting';
      canal: CanalVenda;
      subPhase: ChannelCollectionSubPhase;
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
      actionError: string | null;
      modalNotice: string | null;
      pendingCookies: SimpleCookie[] | null;
    }
  | {
      phase: 'error';
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
      actionError: string;
    };

export type ChannelPanelEvent =
  | { type: 'REFRESH_REQUESTED' }
  | { type: 'APP_FOREGROUND' }
  | {
      type: 'STATUS_LOADED';
      requestSeq: number;
      worker: ChannelWorkerSummary;
      sessions: Record<CanalVenda, CanalSessaoInfo>;
      diagnosticError: string | null;
    }
  | { type: 'STATUS_LOAD_FAILED'; requestSeq: number; error: string }
  | { type: 'USER_TAPPED_CHANNEL'; canal: CanalVenda; mode: 'connect' | 'verify' }
  | { type: 'COLLECTION_BLOCKED'; error: string }
  | { type: 'MODAL_READY' }
  | { type: 'OAUTH_BLOCKED_DETECTED'; notice: string }
  | { type: 'AUTH_CANDIDATE_DETECTED' }
  | { type: 'USER_CONFIRMED_LOGIN' }
  | { type: 'COOKIES_NOT_READY'; notice?: string }
  | { type: 'COOKIES_CAPTURED'; cookies: SimpleCookie[] }
  | { type: 'IMPORT_SUCCEEDED'; validatedAt: string }
  | { type: 'IMPORT_NETWORK_ERROR'; error: string }
  | { type: 'IMPORT_VERIFICATION_FAILED'; error: string }
  | { type: 'RETRY_IMPORT_TAPPED' }
  | { type: 'RETRY_LOGIN_IN_MODAL' }
  | { type: 'MODAL_DISMISSED' }
  | { type: 'VERIFY_COMPLETED'; canal: CanalVenda; status: DurableChannelStatus; error: string | null };

/**
 * Normaliza qualquer status legado (`aguardando_login`) lido do banco para estado durável válido.
 * Garante que nenhum canal apareça em "Aguardando" espontaneamente ao abrir o app.
 */
export function reconcilePersistedChannelStatus(
  rawStatus: string | null | undefined,
  ultimaValidacaoAt: string | null
): DurableChannelStatus {
  if (rawStatus === 'conectado') return 'conectado';
  if (rawStatus === 'expirado') return 'expirado';
  if (rawStatus === 'aguardando_login') {
    return ultimaValidacaoAt ? 'expirado' : 'desconectado';
  }
  return 'desconectado';
}

export function reconcileAllChannelSessions(
  rawSessions: Record<CanalVenda, Omit<CanalSessaoInfo, 'status'> & { status: string }>
): Record<CanalVenda, CanalSessaoInfo> {
  return {
    enjoei: {
      ...rawSessions.enjoei,
      status: reconcilePersistedChannelStatus(
        rawSessions.enjoei.status,
        rawSessions.enjoei.ultima_validacao_at
      ),
    },
    facebook_marketplace: {
      ...rawSessions.facebook_marketplace,
      status: reconcilePersistedChannelStatus(
        rawSessions.facebook_marketplace.status,
        rawSessions.facebook_marketplace.ultima_validacao_at
      ),
    },
    olx: {
      ...rawSessions.olx,
      status: reconcilePersistedChannelStatus(
        rawSessions.olx.status,
        rawSessions.olx.ultima_validacao_at
      ),
    },
  };
}

export const INITIAL_CHANNEL_PANEL_STATE: ChannelPanelMachineState = {
  phase: 'checking_status',
  requestSeq: 1,
  worker: { online: false },
  sessions: createDefaultChannelSessions(),
  diagnosticError: null,
  actionError: null,
};

/**
 * Máquina de estados pura para o painel Canais de Venda & coleta in-app.
 *
 * Invariantes:
 * - Verificação passiva (`checking_status` -> `idle`) nunca inicia coleta nem exibe "Aguardando/Cancelar".
 * - `APP_FOREGROUND` e `REFRESH_REQUESTED` são ignorados durante `collecting`/`verifying_channel` (protege fluxo 2FA).
 * - Respostas obsoletas (`event.requestSeq !== current.requestSeq`) são descartadas.
 * - `sync_failed` preserva `pendingCookies` para retry em 1 toque sem refazer login.
 */
export function transitionChannelPanelState(
  current: ChannelPanelMachineState,
  event: ChannelPanelEvent
): ChannelPanelMachineState {
  switch (event.type) {
    case 'APP_FOREGROUND':
    case 'REFRESH_REQUESTED': {
      if (current.phase === 'collecting' || current.phase === 'verifying_channel') {
        return current;
      }
      return {
        phase: 'checking_status',
        requestSeq: current.requestSeq + 1,
        worker: current.worker,
        sessions: current.sessions,
        diagnosticError: current.diagnosticError,
        actionError: event.type === 'REFRESH_REQUESTED' ? null : current.actionError,
      };
    }

    case 'STATUS_LOADED': {
      if (current.phase !== 'checking_status' || event.requestSeq !== current.requestSeq) {
        return current;
      }
      return {
        phase: 'idle',
        requestSeq: current.requestSeq,
        worker: event.worker,
        sessions: reconcileAllChannelSessions(event.sessions),
        diagnosticError: event.diagnosticError,
        actionError: current.actionError,
      };
    }

    case 'STATUS_LOAD_FAILED': {
      if (current.phase !== 'checking_status' || event.requestSeq !== current.requestSeq) {
        return current;
      }
      return {
        phase: 'error',
        requestSeq: current.requestSeq,
        worker: current.worker,
        sessions: current.sessions,
        diagnosticError: current.diagnosticError,
        actionError: event.error,
      };
    }

    case 'USER_TAPPED_CHANNEL': {
      if (current.phase !== 'idle' && current.phase !== 'error') {
        return current;
      }
      if (event.mode === 'verify') {
        return {
          phase: 'verifying_channel',
          canal: event.canal,
          requestSeq: current.requestSeq,
          worker: current.worker,
          sessions: current.sessions,
          diagnosticError: current.diagnosticError,
          actionError: null,
        };
      }
      return {
        phase: 'collecting',
        canal: event.canal,
        subPhase: 'clearing_jar',
        requestSeq: current.requestSeq,
        worker: current.worker,
        sessions: current.sessions,
        diagnosticError: current.diagnosticError,
        actionError: null,
        modalNotice: null,
        pendingCookies: null,
      };
    }

    case 'COLLECTION_BLOCKED': {
      if (current.phase !== 'collecting' && current.phase !== 'verifying_channel') {
        return {
          ...current,
          actionError: event.error,
        };
      }
      return {
        phase: 'idle',
        requestSeq: current.requestSeq,
        worker: current.worker,
        sessions: current.sessions,
        diagnosticError: current.diagnosticError,
        actionError: event.error,
      };
    }

    case 'MODAL_READY': {
      if (current.phase !== 'collecting' || current.subPhase !== 'clearing_jar') {
        return current;
      }
      return {
        ...current,
        subPhase: 'awaiting_user_login',
        modalNotice: null,
      };
    }

    case 'OAUTH_BLOCKED_DETECTED': {
      if (current.phase !== 'collecting') {
        return current;
      }
      return {
        ...current,
        subPhase: 'awaiting_user_login',
        modalNotice: event.notice,
      };
    }

    case 'AUTH_CANDIDATE_DETECTED':
    case 'USER_CONFIRMED_LOGIN': {
      if (current.phase !== 'collecting' || current.subPhase !== 'awaiting_user_login') {
        return current;
      }
      return {
        ...current,
        subPhase: 'extracting_cookies',
        modalNotice: null,
      };
    }

    case 'COOKIES_NOT_READY': {
      if (current.phase !== 'collecting' || current.subPhase !== 'extracting_cookies') {
        return current;
      }
      return {
        ...current,
        subPhase: 'awaiting_user_login',
        modalNotice: event.notice ?? null,
      };
    }

    case 'COOKIES_CAPTURED': {
      if (current.phase !== 'collecting' || current.subPhase !== 'extracting_cookies') {
        return current;
      }
      return {
        ...current,
        subPhase: 'syncing_to_worker',
        modalNotice: null,
        pendingCookies: event.cookies,
      };
    }

    case 'IMPORT_SUCCEEDED': {
      if (current.phase !== 'collecting') {
        return current;
      }
      const nextSessions: Record<CanalVenda, CanalSessaoInfo> = {
        ...current.sessions,
        [current.canal]: {
          ...current.sessions[current.canal],
          canal: current.canal,
          status: 'conectado',
          ultima_validacao_at: event.validatedAt,
          ultimo_erro: null,
          has_local_profile: true,
        },
      };
      return {
        phase: 'checking_status',
        requestSeq: current.requestSeq + 1,
        worker: current.worker,
        sessions: nextSessions,
        diagnosticError: current.diagnosticError,
        actionError: null,
      };
    }

    case 'IMPORT_NETWORK_ERROR': {
      if (current.phase !== 'collecting' || current.subPhase !== 'syncing_to_worker') {
        return current;
      }
      return {
        ...current,
        subPhase: 'sync_failed',
        modalNotice: event.error,
      };
    }

    case 'IMPORT_VERIFICATION_FAILED': {
      if (current.phase !== 'collecting' || current.subPhase !== 'syncing_to_worker') {
        return current;
      }
      return {
        ...current,
        subPhase: 'verification_failed',
        modalNotice: event.error,
        pendingCookies: null,
      };
    }

    case 'RETRY_IMPORT_TAPPED': {
      if (
        current.phase !== 'collecting' ||
        current.subPhase !== 'sync_failed' ||
        !current.pendingCookies
      ) {
        return current;
      }
      return {
        ...current,
        subPhase: 'syncing_to_worker',
        modalNotice: null,
      };
    }

    case 'RETRY_LOGIN_IN_MODAL': {
      if (current.phase !== 'collecting') {
        return current;
      }
      return {
        ...current,
        subPhase: 'awaiting_user_login',
        modalNotice: null,
        pendingCookies: null,
      };
    }

    case 'MODAL_DISMISSED': {
      if (current.phase !== 'collecting') {
        return current;
      }
      return {
        phase: 'idle',
        requestSeq: current.requestSeq,
        worker: current.worker,
        sessions: current.sessions,
        diagnosticError: current.diagnosticError,
        actionError: null,
      };
    }

    case 'VERIFY_COMPLETED': {
      if (current.phase !== 'verifying_channel') {
        return current;
      }
      const nextSessions: Record<CanalVenda, CanalSessaoInfo> = {
        ...current.sessions,
        [event.canal]: {
          ...current.sessions[event.canal],
          canal: event.canal,
          status: event.status,
          ultima_validacao_at:
            event.status === 'conectado'
              ? new Date().toISOString()
              : current.sessions[event.canal].ultima_validacao_at,
          ultimo_erro: event.error,
        },
      };
      return {
        phase: 'idle',
        requestSeq: current.requestSeq,
        worker: current.worker,
        sessions: nextSessions,
        diagnosticError: current.diagnosticError,
        actionError: event.error,
      };
    }
  }
}
