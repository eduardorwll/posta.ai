import { createClient } from 'npm:@supabase/supabase-js@2';

import { buildGeminiPayload, callGeminiVision, sanitizeAiResult, TONS_VOZ_GUIA } from './gemini.ts';
import { downloadValidatedProductImages } from './mediaFetch.ts';
import { handleVerifyAi } from './verifyAi.ts';

function createAdminClient(url: string, key: string) {
  return createClient(url, key);
}

type AdminSupabaseClient = ReturnType<typeof createAdminClient>;

function buildCorsHeaders(req: Request): Record<string, string> {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const requestOrigin = req.headers.get('Origin')?.trim() ?? '';

  let allowOrigin = '*';
  if (configured.length > 0) {
    allowOrigin = requestOrigin && configured.includes(requestOrigin) ? requestOrigin : configured[0]!;
  }

  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
  if (allowOrigin !== '*') {
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function makeJsonResponder(corsHeaders: Record<string, string>) {
  return (payload: Record<string, unknown>, status = 200): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
}

async function rollbackProcessingStatus(
  supabaseAdmin: AdminSupabaseClient | null,
  produtoId: string | null,
  userId: string | null
): Promise<void> {
  if (!supabaseAdmin || !produtoId || !userId) return;
  try {
    const { error } = await supabaseAdmin
      .from('produtos')
      .update({ status: 'pendente' })
      .eq('id', produtoId)
      .eq('user_id', userId);
    if (error) {
      console.warn('[enriquecer-produto] Falha ao reverter status para pendente:', error.message);
    }
  } catch (err) {
    console.warn('[enriquecer-produto] Exceção ao reverter status para pendente:', err);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = buildCorsHeaders(req);
  const jsonResponse = makeJsonResponder(corsHeaders);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  let supabaseAdmin: AdminSupabaseClient | null = null;
  let produtoIdEmProcessamento: string | null = null;
  let userIdEmProcessamento: string | null = null;

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
    const rawGeminiModel = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite').trim();
    const geminiModel = /^[a-zA-Z0-9._-]+$/.test(rawGeminiModel)
      ? rawGeminiModel
      : 'gemini-3.5-flash-lite';

    if (!supabaseUrl || !supabaseServiceKey) {
      return jsonResponse({ error: 'Configuração do Supabase incompleta na Edge Function.' }, 500);
    }

    if (!geminiApiKey) {
      return jsonResponse(
        { error: 'Chave GEMINI_API_KEY não configurada nos secrets do Supabase.' },
        500
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Cabeçalho de autorização não fornecido.' }, 401);
    }

    const adminClient = createAdminClient(supabaseUrl, supabaseServiceKey);
    supabaseAdmin = adminClient;

    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (body?.action === 'verify_ai') {
      return await handleVerifyAi({
        token,
        supabaseServiceKey,
        geminiApiKey,
        geminiModel,
        getUserByToken: async (jwt) => {
          const {
            data: { user: callerUser },
            error: callerError,
          } = await adminClient.auth.getUser(jwt);
          return { hasUser: Boolean(!callerError && callerUser) };
        },
        jsonResponse,
      });
    }

    const {
      data: { user },
      error: userError,
    } = await adminClient.auth.getUser(token);

    if (userError || !user) {
      return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
    }

    const produtoId = typeof body?.produto_id === 'string' ? body.produto_id.trim() : '';
    const tomVoz =
      typeof body?.tom_voz === 'string' && body.tom_voz in TONS_VOZ_GUIA ? body.tom_voz : 'Brechó';

    if (!produtoId) {
      return jsonResponse({ error: 'O campo produto_id é obrigatório.' }, 400);
    }

    const { data: produtoRow, error: produtoError } = await adminClient
      .from('produtos')
      .select('*')
      .eq('id', produtoId)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .single();

    if (produtoError || !produtoRow) {
      return jsonResponse(
        { error: 'Produto não encontrado ou você não tem permissão para alterá-lo.' },
        404
      );
    }

    const produto = {
      nome: typeof produtoRow.nome === 'string' ? produtoRow.nome : '',
      observacoes_usuario:
        typeof produtoRow.observacoes_usuario === 'string' ? produtoRow.observacoes_usuario : '',
      categoria: typeof produtoRow.categoria === 'string' ? produtoRow.categoria : 'diversos',
      condicao: typeof produtoRow.condicao === 'string' ? produtoRow.condicao : 'usado',
      preco_usuario: Number(produtoRow.preco_usuario ?? 0),
      fotos: Array.isArray(produtoRow.fotos)
        ? produtoRow.fotos
            .filter((url: unknown): url is string => typeof url === 'string' && url.trim().length > 0)
            .slice(0, 5)
        : [],
    };

    if (produto.fotos.length === 0) {
      return jsonResponse(
        {
          error:
            'Aguardando upload das fotos do produto. Conecte-se ao Wi-Fi ou conclua o envio das imagens antes de gerar o anúncio com IA.',
          code: 'MEDIA_PENDING',
        },
        422
      );
    }

    const allowInternalHttp = Deno.env.get('ALLOW_INTERNAL_HTTP_STORAGE') === 'true';
    const imageParts = await downloadValidatedProductImages(
      produto.fotos,
      supabaseUrl,
      user.id,
      fetch,
      allowInternalHttp,
      (Deno.env.get('SUPABASE_PUBLIC_URL') ?? '').trim().replace(/\/+$/, '')
    );
    if (imageParts.length === 0) {
      return jsonResponse(
        {
          error: 'Não foi possível carregar nenhuma foto válida do produto para análise visual.',
          code: 'MEDIA_UNREACHABLE',
        },
        422
      );
    }

    const { data: quotaLiberada, error: quotaError } = await adminClient.rpc('consumir_quota_ia', {
      max_por_minuto: 5,
    });

    if (quotaError || quotaLiberada === false) {
      console.warn('[enriquecer-produto] Quota global de IA excedida:', quotaError?.message);
      return jsonResponse(
        {
          error:
            'Limite global de segurança atingido (máx 5 análises com IA por minuto em todo o sistema). Aguarde alguns instantes e tente novamente.',
        },
        429
      );
    }

    await adminClient
      .from('produtos')
      .update({ status: 'processando_ia' })
      .eq('id', produtoId)
      .eq('user_id', user.id);
    produtoIdEmProcessamento = produtoId;
    userIdEmProcessamento = user.id;

    const geminiPayload = buildGeminiPayload(imageParts, produto, tomVoz);
    const geminiResult = await callGeminiVision({
      geminiModel,
      geminiApiKey,
      payload: geminiPayload,
    });

    if (!geminiResult.ok) {
      await rollbackProcessingStatus(adminClient, produtoIdEmProcessamento, userIdEmProcessamento);
      produtoIdEmProcessamento = null;
      userIdEmProcessamento = null;
      return jsonResponse(
        { error: 'Falha ao processar imagens com a IA. Tente novamente mais tarde.' },
        502
      );
    }

    const sanitized = sanitizeAiResult(geminiResult.rawResult, produto);

    const { error: updateError } = await adminClient
      .from('produtos')
      .update({
        nome: sanitized.nome,
        descricao_curta: sanitized.descricaoCurta,
        descricao_longa: sanitized.descricaoLonga,
        preco_medio_mercado: sanitized.precoMedio,
        preco_minimo_mercado: sanitized.precoMin,
        preco_maximo_mercado: sanitized.precoMax,
        preco_sugerido: sanitized.precoSugerido,
        justificativa_preco: sanitized.justificativaPreco,
        tags: sanitized.tags,
        status: 'aguardando_aprovacao',
      })
      .eq('id', produtoId)
      .eq('user_id', user.id);

    if (updateError) {
      console.error('[enriquecer-produto] Erro ao gravar dados no banco:', updateError.message);
      throw new Error('Falha ao persistir resultado da IA.');
    }

    produtoIdEmProcessamento = null;
    userIdEmProcessamento = null;

    return jsonResponse(
      {
        success: true,
        produto_id: produtoId,
        resultado: {
          nome: sanitized.nome,
          descricao_curta: sanitized.descricaoCurta ?? undefined,
          descricao_longa: sanitized.descricaoLonga ?? undefined,
          categoria: sanitized.categoria,
          condicao_sugerida: sanitized.condicaoSugerida,
          tags: sanitized.tags,
          preco_medio_mercado: sanitized.precoMedio ?? undefined,
          preco_minimo_mercado: sanitized.precoMin ?? undefined,
          preco_maximo_mercado: sanitized.precoMax ?? undefined,
          preco_sugerido: sanitized.precoSugerido ?? undefined,
          justificativa_preco: sanitized.justificativaPreco ?? undefined,
          status: 'aguardando_aprovacao',
        },
      },
      200
    );
  } catch (error: unknown) {
    console.error('[enriquecer-produto] Exceção inesperada:', error);
    await rollbackProcessingStatus(supabaseAdmin, produtoIdEmProcessamento, userIdEmProcessamento);
    return jsonResponse({ error: 'Erro interno no processamento da IA.' }, 500);
  }
});
