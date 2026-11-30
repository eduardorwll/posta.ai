-- ==============================================================================
-- posta.ai — Migração Etapa 5: Fila RPA Multicanal, Metadados de Sessão e Heartbeat
-- Data: 2026-12-01
-- Segurança:
--   - ZERO cookies ou tokens de marketplace são armazenados no banco de dados.
--   - `canal_sessoes` guarda apenas status/validade; os perfis persistentes do
--     Playwright vivem criptografados localmente no volume do Worker Docker.
--   - `claim_next_publication_job` usa FOR UPDATE SKIP LOCKED + lease de 5 min
--     (reclaim automático em caso de queda do PC) e execução restrita à service_role.
-- ==============================================================================

DO $$ BEGIN
    CREATE TYPE public.canal_venda AS ENUM (
        'mercado_livre',
        'enjoei',
        'olx',
        'facebook_marketplace'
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

-- 1. Metadados de Sessão por Vendedor e Canal (sem cookies)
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

ALTER TABLE public.canal_sessoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor gerencia suas sessoes de canal" ON public.canal_sessoes;
CREATE POLICY "Vendedor gerencia suas sessoes de canal"
    ON public.canal_sessoes FOR ALL
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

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

CREATE INDEX IF NOT EXISTS idx_publicacao_jobs_queue
    ON public.publicacao_jobs(user_id, status, locked_until, created_at ASC);

ALTER TABLE public.publicacao_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor gerencia seus jobs de publicacao" ON public.publicacao_jobs;
CREATE POLICY "Vendedor gerencia seus jobs de publicacao"
    ON public.publicacao_jobs FOR ALL
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

-- 3. Heartbeat do Worker Local (PC Linux via Tailscale)
CREATE TABLE IF NOT EXISTS public.worker_heartbeat (
    worker_id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    hostname TEXT NOT NULL,
    tailscale_url TEXT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    active_channels TEXT[] NOT NULL DEFAULT '{}'
);

ALTER TABLE public.worker_heartbeat ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Vendedor visualiza seus workers" ON public.worker_heartbeat;
CREATE POLICY "Vendedor visualiza seus workers"
    ON public.worker_heartbeat FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- 4. RPC Atômica de Claim com FOR UPDATE SKIP LOCKED e Lease (auto-reclaim após queda do PC)
CREATE OR REPLACE FUNCTION public.claim_next_publication_job(
    p_worker_id TEXT,
    p_user_id UUID,
    p_lease_seconds INT DEFAULT 300
)
RETURNS SETOF public.publicacao_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    claimed_id UUID;
BEGIN
    SELECT id INTO claimed_id
    FROM public.publicacao_jobs
    WHERE user_id = p_user_id
      AND (
          status = 'queued'
          OR (status = 'running' AND locked_until IS NOT NULL AND locked_until < NOW())
      )
      AND attempts < 5
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF claimed_id IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    UPDATE public.publicacao_jobs
    SET status = 'running',
        worker_id = p_worker_id,
        locked_until = NOW() + make_interval(secs => GREATEST(60, LEAST(p_lease_seconds, 900))),
        attempts = attempts + 1,
        updated_at = NOW()
    WHERE id = claimed_id
    RETURNING *;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_next_publication_job(TEXT, UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_publication_job(TEXT, UUID, INT) TO service_role;

NOTIFY pgrst, 'reload schema';
