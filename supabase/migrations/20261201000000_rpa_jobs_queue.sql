-- ==============================================================================
-- posta.ai — Migração Etapa 5: Fila RPA Multicanal, Metadados de Sessão e Heartbeat
-- Data: 2026-12-01 (Hardening R22.2)
-- Segurança e Confiabilidade:
--   - ZERO cookies ou tokens de marketplace são armazenados no banco de dados.
--   - `canal_sessoes` guarda apenas status/validade; os perfis persistentes do
--     Playwright vivem apenas no volume local do host do Worker Docker (`chmod 700`),
--     nunca trafegando pelo Supabase.
--   - RLS restritivo: cliente autenticado só lê `canal_sessoes` e só enfileira
--     novos jobs (`status = 'queued'`); transições de lease/status pertencem à `service_role`.
--   - `claim_next_publication_job` faz dead-letter de leases vencidos (>= 5 tentativas),
--     exige sessão conectada, evita 2 jobs concorrentes no mesmo (user_id, canal) e
--     respeita `p_allowed_channels` (OLX opcional).
-- ==============================================================================

DO $$ BEGIN
    CREATE TYPE public.canal_venda AS ENUM (
        'enjoei',
        'facebook_marketplace',
        'olx'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE public.status_sessao_canal AS ENUM (
        'desconectado',
        'aguardando_login',
        'conectado',
        'expirado'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE public.status_publicacao_job AS ENUM (
        'queued',
        'running',
        'aguardando_reauth',
        'aguardando_intervencao',
        'completed',
        'failed'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

CREATE OR REPLACE FUNCTION public.touch_rpa_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

-- 1. Metadados de Sessão por Vendedor e Canal (sem cookies; somente leitura pelo app)
CREATE TABLE IF NOT EXISTS public.canal_sessoes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    canal public.canal_venda NOT NULL,
    status public.status_sessao_canal NOT NULL DEFAULT 'desconectado',
    ultima_validacao_at TIMESTAMPTZ NULL,
    ultimo_erro TEXT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, canal)
);

DROP TRIGGER IF EXISTS trg_canal_sessoes_updated_at ON public.canal_sessoes;
CREATE TRIGGER trg_canal_sessoes_updated_at
    BEFORE UPDATE ON public.canal_sessoes
    FOR EACH ROW
    EXECUTE FUNCTION public.touch_rpa_updated_at();

ALTER TABLE public.canal_sessoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor gerencia suas sessoes de canal" ON public.canal_sessoes;
DROP POLICY IF EXISTS "Vendedor visualiza suas sessoes de canal" ON public.canal_sessoes;
CREATE POLICY "Vendedor visualiza suas sessoes de canal"
    ON public.canal_sessoes FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- 2. Fila de Jobs de Publicação Multicanal (Pull-Worker)
CREATE TABLE IF NOT EXISTS public.publicacao_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    produto_id UUID NOT NULL REFERENCES public.produtos(id) ON DELETE CASCADE,
    canal public.canal_venda NOT NULL,
    status public.status_publicacao_job NOT NULL DEFAULT 'queued',
    worker_id TEXT NULL,
    locked_until TIMESTAMPTZ NULL,
    attempts INT NOT NULL DEFAULT 0,
    url_anuncio TEXT NULL,
    last_error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_publicacao_jobs_updated_at ON public.publicacao_jobs;
CREATE TRIGGER trg_publicacao_jobs_updated_at
    BEFORE UPDATE ON public.publicacao_jobs
    FOR EACH ROW
    EXECUTE FUNCTION public.touch_rpa_updated_at();

CREATE INDEX IF NOT EXISTS idx_publicacao_jobs_queue
    ON public.publicacao_jobs(user_id, status, locked_until, created_at ASC);

-- Impede enfileiramento duplicado do mesmo produto no mesmo canal enquanto há job ativo
CREATE UNIQUE INDEX IF NOT EXISTS idx_publicacao_jobs_active_unique
    ON public.publicacao_jobs(user_id, produto_id, canal)
    WHERE status IN ('queued', 'running', 'aguardando_reauth', 'aguardando_intervencao');

ALTER TABLE public.publicacao_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor gerencia seus jobs de publicacao" ON public.publicacao_jobs;
DROP POLICY IF EXISTS "Vendedor visualiza seus jobs de publicacao" ON public.publicacao_jobs;
DROP POLICY IF EXISTS "Vendedor enfileira novos jobs de publicacao" ON public.publicacao_jobs;

CREATE POLICY "Vendedor visualiza seus jobs de publicacao"
    ON public.publicacao_jobs FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "Vendedor enfileira novos jobs de publicacao"
    ON public.publicacao_jobs FOR INSERT
    TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND status = 'queued'
        AND attempts = 0
        AND worker_id IS NULL
        AND locked_until IS NULL
    );

-- 3. Heartbeat do Worker Local (PC Linux via Tailscale), isolado por (user_id, worker_id)
CREATE TABLE IF NOT EXISTS public.worker_heartbeat (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    worker_id TEXT NOT NULL,
    hostname TEXT NOT NULL,
    tailscale_url TEXT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    active_channels TEXT[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (user_id, worker_id)
);

CREATE INDEX IF NOT EXISTS idx_worker_heartbeat_user_seen
    ON public.worker_heartbeat(user_id, last_seen_at DESC);

ALTER TABLE public.worker_heartbeat ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor visualiza seus workers" ON public.worker_heartbeat;
CREATE POLICY "Vendedor visualiza seus workers"
    ON public.worker_heartbeat FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- 4. RPC Atômica de Claim com Dead-Letter, Exclusividade por Canal e Filtro de Canais Ativos
DROP FUNCTION IF EXISTS public.claim_next_publication_job(TEXT, UUID, INT);
CREATE OR REPLACE FUNCTION public.claim_next_publication_job(
    p_worker_id TEXT,
    p_user_id UUID,
    p_lease_seconds INT DEFAULT 300,
    p_allowed_channels public.canal_venda[] DEFAULT NULL
)
RETURNS SETOF public.publicacao_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    claimed_id UUID;
    effective_lease INT := GREATEST(60, LEAST(COALESCE(p_lease_seconds, 300), 900));
BEGIN
    -- 4.1 Dead-letter: encerra jobs presos em 'running' cujo lease expirou e esgotaram tentativas
    UPDATE public.publicacao_jobs
    SET status = 'failed',
        last_error = COALESCE(last_error, 'Lease expirado após atingir limite máximo de tentativas.'),
        locked_until = NULL,
        updated_at = NOW()
    WHERE user_id = p_user_id
      AND status = 'running'
      AND locked_until IS NOT NULL
      AND locked_until < NOW()
      AND attempts >= 5;

    -- 4.2 Reivindica próximo job elegível apenas em canal conectado e livre de outro job ativo
    SELECT j.id INTO claimed_id
    FROM public.publicacao_jobs j
    WHERE j.user_id = p_user_id
      AND (
          j.status = 'queued'
          OR (j.status = 'running' AND j.locked_until IS NOT NULL AND j.locked_until < NOW())
      )
      AND j.attempts < 5
      AND (p_allowed_channels IS NULL OR j.canal = ANY(p_allowed_channels))
      AND EXISTS (
          SELECT 1
          FROM public.canal_sessoes cs
          WHERE cs.user_id = j.user_id
            AND cs.canal = j.canal
            AND cs.status = 'conectado'
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.publicacao_jobs active_j
          WHERE active_j.user_id = j.user_id
            AND active_j.canal = j.canal
            AND active_j.id <> j.id
            AND active_j.status = 'running'
            AND active_j.locked_until IS NOT NULL
            AND active_j.locked_until >= NOW()
      )
    ORDER BY j.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF claimed_id IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    UPDATE public.publicacao_jobs
    SET status = 'running',
        worker_id = p_worker_id,
        locked_until = NOW() + make_interval(secs => effective_lease),
        attempts = attempts + 1,
        updated_at = NOW()
    WHERE id = claimed_id
    RETURNING *;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_next_publication_job(TEXT, UUID, INT, public.canal_venda[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_publication_job(TEXT, UUID, INT, public.canal_venda[]) TO service_role;

NOTIFY pgrst, 'reload schema';
