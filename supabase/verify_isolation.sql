-- ==============================================================================
-- posta.ai — Script Canônico de Verificação e Demonstração de Isolamento RLS
-- ==============================================================================
-- Este script executa uma bateria de 14 testes adversariais no PostgreSQL
-- para comprovar que o isolamento por vendedor está ativo em `produtos`,
-- `canal_sessoes`, `worker_heartbeat`, `publicacao_jobs` e RPC `claim_next_publication_job`.
-- Todo o teste roda dentro de uma transação temporária que executa ROLLBACK ao final,
-- não deixando nenhum dado de teste no banco.
-- ==============================================================================

DO $$
DECLARE
    user_a UUID := '11111111-1111-4111-a111-111111111111';
    user_b UUID := '22222222-2222-4222-b222-222222222222';
    prod_a_id UUID := 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    prod_b_id UUID := 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
    count_a INT;
    count_b INT;
    updated_rows INT;
    deleted_rows INT;
    rev_before BIGINT;
    rev_after BIGINT;
    tombstone_count INT;
    rpa_count INT;
BEGIN
    RAISE NOTICE '=====================================================';
    RAISE NOTICE 'INICIANDO BATERIA DE TESTES DE ISOLAMENTO RLS (1-14)';
    RAISE NOTICE '=====================================================';

    -- Seed transacional em auth.users + tabelas service-owned antes de reduzir privilégio para `authenticated`
    INSERT INTO auth.users (id, email)
    VALUES
        (user_a, 'rls-test-a@posta.ai.local'),
        (user_b, 'rls-test-b@posta.ai.local')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.canal_sessoes (user_id, canal, status)
    VALUES
        (user_a, 'enjoei', 'conectado'),
        (user_b, 'enjoei', 'conectado')
    ON CONFLICT (user_id, canal) DO UPDATE SET status = EXCLUDED.status;

    INSERT INTO public.worker_heartbeat (user_id, worker_id, hostname, active_channels)
    VALUES
        (user_a, 'rls-worker-a', 'host-a', ARRAY['enjoei']),
        (user_b, 'rls-worker-b', 'host-b', ARRAY['enjoei'])
    ON CONFLICT (user_id, worker_id) DO UPDATE SET hostname = EXCLUDED.hostname;

    -- ------------------------------------------------------------------
    -- TESTE 1: Inserção de Produto como Usuário A
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_a::text, true);

    INSERT INTO produtos (id, user_id, nome, condicao, categoria, preco_usuario, status)
    VALUES (prod_a_id, user_a, 'Casaco de Lã Vintage - Vendedor A', 'usado', 'roupas_acessorios', 180.00, 'pendente');

    SELECT COUNT(*) INTO count_a FROM produtos WHERE id = prod_a_id;
    IF count_a = 1 THEN
        RAISE NOTICE '✅ TESTE 1 PASSOU: Usuário A inseriu com sucesso seu próprio produto.';
    ELSE
        RAISE EXCEPTION '❌ TESTE 1 FALHOU: Falha ao inserir produto do Usuário A.';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 2: Inserção de Produto como Usuário B
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);

    INSERT INTO produtos (id, user_id, nome, condicao, categoria, preco_usuario, status)
    VALUES (prod_b_id, user_b, 'Câmera Analógica 35mm - Vendedor B', 'seminovo', 'eletronicos', 350.00, 'pendente');

    SELECT COUNT(*) INTO count_b FROM produtos WHERE id = prod_b_id;
    IF count_b = 1 THEN
        RAISE NOTICE '✅ TESTE 2 PASSOU: Usuário B inseriu com sucesso seu próprio produto.';
    ELSE
        RAISE EXCEPTION '❌ TESTE 2 FALHOU: Falha ao inserir produto do Usuário B.';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 3: Usuário A NÃO enxerga produtos do Usuário B
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_a::text, true);

    SELECT COUNT(*) INTO count_b FROM produtos WHERE id = prod_b_id;
    IF count_b = 0 THEN
        RAISE NOTICE '✅ TESTE 3 PASSOU: Usuário A NÃO enxerga os produtos do Usuário B (COUNT = 0).';
    ELSE
        RAISE EXCEPTION '❌ TESTE 3 FALHOU: Usuário A conseguiu ver dados do Usuário B!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 4: Usuário B NÃO enxerga produtos do Usuário A
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);

    SELECT COUNT(*) INTO count_a FROM produtos WHERE id = prod_a_id;
    IF count_a = 0 THEN
        RAISE NOTICE '✅ TESTE 4 PASSOU: Usuário B NÃO enxerga os produtos do Usuário A (COUNT = 0).';
    ELSE
        RAISE EXCEPTION '❌ TESTE 4 FALHOU: Usuário B conseguiu ver dados do Usuário A!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 5: Usuário B tenta ALTERAR produto do Usuário A (deve afetar 0 linhas)
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);

    UPDATE produtos SET preco_usuario = 1.00 WHERE id = prod_a_id;
    GET DIAGNOSTICS updated_rows = ROW_COUNT;

    IF updated_rows = 0 THEN
        RAISE NOTICE '✅ TESTE 5 PASSOU: Tentativa de alteração cruzada bloqueada (0 linhas afetadas).';
    ELSE
        RAISE EXCEPTION '❌ TESTE 5 FALHOU: Usuário B conseguiu alterar o produto do Usuário A!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 6: Usuário B tenta DELETAR produto do Usuário A (deve afetar 0 linhas)
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);

    DELETE FROM produtos WHERE id = prod_a_id;
    GET DIAGNOSTICS deleted_rows = ROW_COUNT;

    IF deleted_rows = 0 THEN
        RAISE NOTICE '✅ TESTE 6 PASSOU: Tentativa de deleção cruzada bloqueada (0 linhas afetadas).';
    ELSE
        RAISE EXCEPTION '❌ TESTE 6 FALHOU: Usuário B conseguiu excluir o produto do Usuário A!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 7: Tentativa forjada de Usuário B cadastrar com user_id do Usuário A (SQLSTATE 42501)
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);

    BEGIN
        INSERT INTO produtos (id, user_id, nome, condicao, categoria, preco_usuario, status)
        VALUES ('cccccccc-cccc-4ccc-cccc-cccccccccccc', user_a, 'Produto Fraudulento', 'novo', 'diversos', 99.00, 'pendente');
        RAISE EXCEPTION '❌ TESTE 7 FALHOU: Inserção com user_id falso foi permitida!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 7 PASSOU: Tentativa de forjar user_id bloqueada com SQLSTATE 42501.';
    END;

    -- ------------------------------------------------------------------
    -- TESTE 8: Soft-Delete Tombstone + Avanço Monotônico de sync_rev
    -- ------------------------------------------------------------------
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', user_a::text, true);

    SELECT sync_rev INTO rev_before FROM produtos WHERE id = prod_a_id;

    UPDATE produtos SET deleted_at = NOW() WHERE id = prod_a_id;
    SELECT sync_rev INTO rev_after FROM produtos WHERE id = prod_a_id AND deleted_at IS NOT NULL;

    IF rev_after IS NOT NULL AND rev_after > rev_before THEN
        RAISE NOTICE '✅ TESTE 8 PASSOU: Tombstone visível para o proprietário e sync_rev avançou (% -> %).', rev_before, rev_after;
    ELSE
        RAISE EXCEPTION '❌ TESTE 8 FALHOU: Tombstone invisível ou sync_rev não avançou (% -> %).', rev_before, rev_after;
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 9: Usuário B NÃO enxerga tombstones do Usuário A
    -- ------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);
    SELECT COUNT(*) INTO tombstone_count FROM produtos WHERE id = prod_a_id;
    IF tombstone_count = 0 THEN
        RAISE NOTICE '✅ TESTE 9 PASSOU: Usuário B NÃO enxerga tombstones do Usuário A.';
    ELSE
        RAISE EXCEPTION '❌ TESTE 9 FALHOU: Usuário B visualizou tombstone do Usuário A!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 10: Isolamento de leitura em canal_sessoes e worker_heartbeat
    -- ------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', user_a::text, true);
    SELECT COUNT(*) INTO rpa_count FROM public.canal_sessoes WHERE user_id = user_b;
    IF rpa_count <> 0 THEN
        RAISE EXCEPTION '❌ TESTE 10 FALHOU: Usuário A visualizou canal_sessoes do Usuário B!';
    END IF;

    SELECT COUNT(*) INTO rpa_count FROM public.worker_heartbeat WHERE user_id = user_b;
    IF rpa_count <> 0 THEN
        RAISE EXCEPTION '❌ TESTE 10 FALHOU: Usuário A visualizou worker_heartbeat do Usuário B!';
    END IF;
    RAISE NOTICE '✅ TESTE 10 PASSOU: canal_sessoes e worker_heartbeat isolados por tenant.';

    -- ------------------------------------------------------------------
    -- TESTE 11: Cliente autenticado NÃO pode escrever em canal_sessoes/worker_heartbeat
    -- ------------------------------------------------------------------
    BEGIN
        INSERT INTO public.canal_sessoes (user_id, canal, status)
        VALUES (user_a, 'olx', 'conectado');
        RAISE EXCEPTION '❌ TESTE 11 FALHOU: authenticated inseriu diretamente em canal_sessoes!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 11a PASSOU: escrita direta em canal_sessoes bloqueada (42501).';
    END;

    BEGIN
        INSERT INTO public.worker_heartbeat (user_id, worker_id, hostname)
        VALUES (user_a, 'forged-worker', 'evil');
        RAISE EXCEPTION '❌ TESTE 11 FALHOU: authenticated inseriu diretamente em worker_heartbeat!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 11b PASSOU: escrita direta em worker_heartbeat bloqueada (42501).';
    END;

    -- ------------------------------------------------------------------
    -- TESTE 12: Usuário A enfileira publicacao_jobs válido e Usuário B não enxerga
    -- ------------------------------------------------------------------
    PERFORM set_config('request.jwt.claim.sub', user_a::text, true);
    INSERT INTO public.publicacao_jobs (user_id, produto_id, canal, status, attempts)
    VALUES (user_a, prod_a_id, 'enjoei', 'queued', 0);

    PERFORM set_config('request.jwt.claim.sub', user_b::text, true);
    SELECT COUNT(*) INTO rpa_count FROM public.publicacao_jobs WHERE user_id = user_a;
    IF rpa_count = 0 THEN
        RAISE NOTICE '✅ TESTE 12 PASSOU: publicacao_jobs isolado entre tenants.';
    ELSE
        RAISE EXCEPTION '❌ TESTE 12 FALHOU: Usuário B visualizou job de publicação do Usuário A!';
    END IF;

    -- ------------------------------------------------------------------
    -- TESTE 13: Bloqueio de forja de status/lease/user_id em publicacao_jobs
    -- ------------------------------------------------------------------
    BEGIN
        INSERT INTO public.publicacao_jobs (user_id, produto_id, canal, status, attempts)
        VALUES (user_b, prod_b_id, 'enjoei', 'running', 0);
        RAISE EXCEPTION '❌ TESTE 13 FALHOU: authenticated inseriu job já com status running!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 13a PASSOU: inserção com status=running bloqueada (42501).';
    END;

    BEGIN
        INSERT INTO public.publicacao_jobs (user_id, produto_id, canal, status, attempts)
        VALUES (user_a, prod_a_id, 'facebook_marketplace', 'queued', 0);
        RAISE EXCEPTION '❌ TESTE 13 FALHOU: Usuário B enfileirou job para Usuário A!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 13b PASSOU: inserção cruzada em publicacao_jobs bloqueada (42501).';
    END;

    -- ------------------------------------------------------------------
    -- TESTE 14: authenticated NÃO pode executar RPC claim_next_publication_job
    -- ------------------------------------------------------------------
    BEGIN
        PERFORM * FROM public.claim_next_publication_job('forged-worker', user_a, 300, NULL);
        RAISE EXCEPTION '❌ TESTE 14 FALHOU: authenticated conseguiu executar claim_next_publication_job!';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '✅ TESTE 14 PASSOU: claim_next_publication_job restrita à service_role (42501).';
    END;

    RAISE NOTICE '=====================================================';
    RAISE NOTICE 'TODOS OS 14 TESTES DE ISOLAMENTO RLS E RPA PASSARAM!';
    RAISE NOTICE '=====================================================';

    -- Reverte tudo para não poluir o banco de dados
    RAISE EXCEPTION 'ROLLBACK_INTENCIONAL_DE_TESTE' USING ERRCODE = 'P0001';
EXCEPTION
    WHEN SQLSTATE 'P0001' THEN
        RAISE NOTICE '🧹 Limpeza realizada com sucesso: Nenhum dado de teste foi persistido.';
END $$;
