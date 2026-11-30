-- ==============================================================================
-- posta.ai — Script Canônico Consolidado de Setup para Supabase Cloud
-- Execute este script no SQL Editor do seu projeto Supabase (Dashboard -> SQL Editor)
-- Inclui suporte completo a Multi-Usuário, RLS e Isolamento de Fotos por Vendedor.
-- ==============================================================================

-- 1. Extensões
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Tipos ENUM Canônicos
DO $$ BEGIN
    CREATE TYPE status_produto AS ENUM (
        'pendente',
        'processando_ia',
        'aguardando_aprovacao',
        'pronto',
        'publicado',
        'erro'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE condicao_produto AS ENUM (
        'novo',
        'como_novo',
        'seminovo',
        'usado'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE categoria_produto AS ENUM (
        'roupas_acessorios',
        'eletronicos',
        'livros',
        'instrumentos_musicais',
        'casa_decoracao',
        'diversos'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 3. Tabela Principal de Produtos
CREATE SEQUENCE IF NOT EXISTS public.produtos_sync_rev_seq;

CREATE TABLE IF NOT EXISTS produtos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sync_rev BIGINT NOT NULL DEFAULT nextval('public.produtos_sync_rev_seq'),
    deleted_at TIMESTAMPTZ NULL,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    fotos TEXT[] NOT NULL DEFAULT '{}',
    observacoes_usuario TEXT DEFAULT '',
    preco_usuario NUMERIC(10,2) NOT NULL,
    status status_produto NOT NULL DEFAULT 'pendente',
    condicao condicao_produto NOT NULL,
    categoria categoria_produto NOT NULL,
    nome TEXT,
    descricao_curta TEXT,
    descricao_longa TEXT,
    preco_medio_mercado NUMERIC(10,2),
    preco_minimo_mercado NUMERIC(10,2),
    preco_maximo_mercado NUMERIC(10,2),
    preco_sugerido NUMERIC(10,2),
    justificativa_preco TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}'
);

-- Garantir colunas aditivas caso a tabela já existisse
DO $$ BEGIN
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid();
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS sync_rev BIGINT NOT NULL DEFAULT nextval('public.produtos_sync_rev_seq');
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_minimo_mercado NUMERIC(10,2);
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS preco_maximo_mercado NUMERIC(10,2);
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS justificativa_preco TEXT;
    ALTER TABLE produtos ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
EXCEPTION
    WHEN others THEN null;
END $$;

-- Trigger de servidor para manter updated_at e cursor monotônico sync_rev
CREATE OR REPLACE FUNCTION public.touch_produtos_sync_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.updated_at := COALESCE(NEW.updated_at, NOW());
        NEW.sync_rev := nextval('public.produtos_sync_rev_seq');
    ELSIF TG_OP = 'UPDATE' THEN
        NEW.updated_at := NOW();
        NEW.sync_rev := nextval('public.produtos_sync_rev_seq');
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_produtos_sync_metadata ON public.produtos;
CREATE TRIGGER trg_produtos_sync_metadata
    BEFORE INSERT OR UPDATE ON public.produtos
    FOR EACH ROW
    EXECUTE FUNCTION public.touch_produtos_sync_metadata();

-- Índices de Catálogo, Delta Pull e Desempenho
CREATE INDEX IF NOT EXISTS idx_produtos_created_at ON produtos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_produtos_user_created ON produtos(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_produtos_user_sync_rev ON produtos(user_id, sync_rev ASC);
CREATE INDEX IF NOT EXISTS idx_produtos_user_active_created ON produtos(user_id, created_at DESC) WHERE deleted_at IS NULL;

-- 4. Row Level Security (RLS) na Tabela de Produtos
ALTER TABLE produtos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permitir leitura pública de produtos" ON produtos;
DROP POLICY IF EXISTS "Permitir inserção de produtos" ON produtos;
DROP POLICY IF EXISTS "Permitir atualização de produtos" ON produtos;
DROP POLICY IF EXISTS "Vendedores visualizam apenas seus próprios produtos" ON produtos;
DROP POLICY IF EXISTS "Vendedores inserem apenas seus próprios produtos" ON produtos;
DROP POLICY IF EXISTS "Vendedores atualizam apenas seus próprios produtos" ON produtos;
DROP POLICY IF EXISTS "Vendedores removem apenas seus próprios produtos" ON produtos;

-- Políticas de isolamento restrito por vendedor autenticado
CREATE POLICY "Vendedores visualizam apenas seus próprios produtos"
    ON produtos FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "Vendedores inserem apenas seus próprios produtos"
    ON produtos FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "Vendedores atualizam apenas seus próprios produtos"
    ON produtos FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "Vendedores removem apenas seus próprios produtos"
    ON produtos FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

-- 5. Configuração do Bucket 'produtos' no Supabase Storage
INSERT INTO storage.buckets (id, name, public)
VALUES ('produtos', 'produtos', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Políticas de Acesso ao Storage com isolamento de pasta {user_id}/{produto_id}/...
DROP POLICY IF EXISTS "Fotos de produtos públicas para leitura" ON storage.objects;
DROP POLICY IF EXISTS "Permitir upload de fotos de produtos" ON storage.objects;
DROP POLICY IF EXISTS "Permitir remoção de fotos de produtos" ON storage.objects;
DROP POLICY IF EXISTS "Fotos de produtos acessíveis publicamente" ON storage.objects;
DROP POLICY IF EXISTS "Vendedor visualiza e lista fotos de sua pasta" ON storage.objects;
DROP POLICY IF EXISTS "Vendedor faz upload de fotos em sua pasta" ON storage.objects;
DROP POLICY IF EXISTS "Vendedor remove fotos de sua pasta" ON storage.objects;
DROP POLICY IF EXISTS "Vendedor atualiza fotos de sua pasta" ON storage.objects;

-- Permite visualização e listagem via RLS apenas para o vendedor autenticado em sua pasta
-- (URLs públicas das fotos continuam acessíveis diretamente pelo CDN nativo do bucket público)
CREATE POLICY "Vendedor visualiza e lista fotos de sua pasta"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'produtos' AND
        (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "Vendedor faz upload de fotos em sua pasta"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'produtos' AND
        (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "Vendedor atualiza fotos de sua pasta"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'produtos' AND
        (storage.foldername(name))[1] = (select auth.uid())::text
    )
    WITH CHECK (
        bucket_id = 'produtos' AND
        (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "Vendedor remove fotos de sua pasta"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'produtos' AND
        (storage.foldername(name))[1] = (select auth.uid())::text
    );

-- 6. Semáforo Atômico Global para Rate Limiting de IA (Trava Rígida Anti-Spike)
CREATE TABLE IF NOT EXISTS public.ia_rate_limiter (
    chave TEXT PRIMARY KEY,
    chamadas INT NOT NULL DEFAULT 0,
    janela_inicio TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.ia_rate_limiter (chave, chamadas, janela_inicio)
VALUES ('gemini_global', 0, NOW())
ON CONFLICT (chave) DO NOTHING;

ALTER TABLE public.ia_rate_limiter ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consumir_quota_ia(max_por_minuto INT DEFAULT 5)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    rec RECORD;
    agora TIMESTAMPTZ := NOW();
BEGIN
    SELECT * INTO rec 
    FROM public.ia_rate_limiter 
    WHERE chave = 'gemini_global' 
    FOR UPDATE;

    IF agora >= rec.janela_inicio + INTERVAL '60 seconds' THEN
        UPDATE public.ia_rate_limiter 
        SET chamadas = 1, janela_inicio = agora 
        WHERE chave = 'gemini_global';
        RETURN TRUE;
    END IF;

    IF rec.chamadas >= max_por_minuto THEN
        RETURN FALSE;
    END IF;

    UPDATE public.ia_rate_limiter 
    SET chamadas = rec.chamadas + 1 
    WHERE chave = 'gemini_global';

    RETURN TRUE;
END;
$$;

-- Revoga execução pública e anônima; restringe execução do rate limiter à service_role
REVOKE EXECUTE ON FUNCTION public.consumir_quota_ia(INT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.consumir_quota_ia(INT) FROM anon;
REVOKE EXECUTE ON FUNCTION public.consumir_quota_ia(INT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.consumir_quota_ia(INT) TO service_role;

-- Revoga execução pública de funções utilitárias administrativas (se existirem)
DO $$ BEGIN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO postgres, service_role;
EXCEPTION
    WHEN undefined_function THEN null;
END $$;

-- 7. Etapa 5: Fila RPA Multicanal, Metadados de Sessão (sem cookies) e Heartbeat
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

DROP POLICY IF EXISTS "Vendedor visualiza suas sessoes de canal" ON public.canal_sessoes;
CREATE POLICY "Vendedor visualiza suas sessoes de canal"
    ON public.canal_sessoes FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_publicacao_jobs_active_unique
    ON public.publicacao_jobs(user_id, produto_id, canal)
    WHERE status IN ('queued', 'running', 'aguardando_reauth', 'aguardando_intervencao');

ALTER TABLE public.publicacao_jobs ENABLE ROW LEVEL SECURITY;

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

-- 8. Força recarga imediata do cache de schemas do PostgREST
NOTIFY pgrst, 'reload schema';
