-- ==============================================================================
-- posta.ai — Migração Aditiva (Expand-and-Contract): Offline-First Sync & Mercado
-- Data: 2026-11-30
-- Objetivo:
--   1. Adicionar colunas `updated_at`, `sync_rev` (cursor monotônico imune a
--      lacunas MVCC e clock-skew) e `deleted_at` (soft-delete tombstone).
--   2. Adicionar colunas opcionais de inteligência de mercado (Etapa 3) e `tags`.
--   3. Criar trigger BEFORE INSERT OR UPDATE com `SET search_path = public`.
--   4. Manter RLS estritamente por `(select auth.uid()) = user_id` sem filtrar
--      `deleted_at` na policy SELECT, garantindo propagação de tombstones e
--      evitando erro PGRST116 no `.update({ deleted_at }).select().single()`.
-- ==============================================================================

-- 1. Sequence monotônica de revisão para Delta Pull confiável
CREATE SEQUENCE IF NOT EXISTS public.produtos_sync_rev_seq;

-- 2. Colunas aditivas de sincronização offline e precificação C2C
ALTER TABLE public.produtos
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS sync_rev BIGINT NOT NULL DEFAULT nextval('public.produtos_sync_rev_seq'),
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS preco_minimo_mercado NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS preco_maximo_mercado NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS justificativa_preco TEXT,
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

-- Backfill seguro de updated_at para registros legados
UPDATE public.produtos
SET updated_at = COALESCE(created_at, NOW())
WHERE updated_at IS NULL;

-- 3. Trigger de servidor para `updated_at` e `sync_rev` monotônico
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

-- 4. Índices de Delta Pull e listagem ativa por vendedor
CREATE INDEX IF NOT EXISTS idx_produtos_user_sync_rev
    ON public.produtos(user_id, sync_rev ASC);

CREATE INDEX IF NOT EXISTS idx_produtos_user_active_created
    ON public.produtos(user_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- 5. Recarrega imediatamente o cache de schemas do PostgREST
NOTIFY pgrst, 'reload schema';
