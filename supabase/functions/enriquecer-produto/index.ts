import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const CATEGORIAS_CANONICAS = [
  'roupas_acessorios',
  'eletronicos',
  'livros',
  'instrumentos_musicais',
  'casa_decoracao',
  'diversos',
] as const;

const CONDICOES_CANONICAS = ['novo', 'como_novo', 'seminovo', 'usado'] as const;

const FATORES_DEPRECIACAO: Record<string, number> = {
  novo: 0.95,
  como_novo: 0.85,
  seminovo: 0.7,
  usado: 0.55,
};

const TONS_VOZ_GUIA: Record<string, string> = {
  Direto: 'Tom objetivo, enxuto e focado em especificações técnicas e preço justo.',
  Brechó: 'Tom acolhedor, estiloso e curado, valorizando história, caimento e consumo consciente.',
  Detalhado: 'Tom minucioso, listando medidas/características, estado de conservação e benefícios completos.',
};

function jsonResponse(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function sanitizarValorPositivo(valor: unknown): number | null {
  const num = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

function arredondarComercial(valor: number): number {
  if (valor < 20) {
    return Math.max(1, Math.round(valor));
  }
  if (valor < 200) {
    return Math.round(valor / 5) * 5;
  }
  return Math.round(valor / 10) * 10;
}

function calcularPrecoSugerido(precoMedioMercado: number | null, condicao: string): number | null {
  if (precoMedioMercado === null) return null;
  const fator = FATORES_DEPRECIACAO[condicao] ?? 0.65;
  return arredondarComercial(precoMedioMercado * fator);
}

// Conversor seguro de ArrayBuffer para base64 em blocos para evitar estouro de pilha
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, len)));
  }
  return btoa(binary);
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  let supabaseAdmin: ReturnType<typeof createClient> | null = null;
  let produtoIdEmProcessamento: string | null = null;

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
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
        {
          error:
            'Chave GEMINI_API_KEY não configurada nos secrets do Supabase. Configure com: supabase secrets set GEMINI_API_KEY=sua_chave',
        },
        500
      );
    }

    // 1. Validação da Autenticação do Usuário via JWT (ou service role para diagnóstico)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Cabeçalho de autorização não fornecido.' }, 401);
    }

    supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const body = await req.json().catch(() => ({}));

    if (body?.action === 'verify_ai') {
      if (!token) {
        return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
      }

      const isServiceCaller = token === supabaseServiceKey;
      if (!isServiceCaller) {
        const {
          data: { user: callerUser },
          error: callerError,
        } = await supabaseAdmin.auth.getUser(token);
        if (callerError || !callerUser) {
          return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
        }
      }

      const probeEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}`;
      const probeRes = await fetch(probeEndpoint, {
        method: 'GET',
        headers: { 'x-goog-api-key': geminiApiKey },
        signal: AbortSignal.timeout(10_000),
      });

      const probeData = (await probeRes.json().catch(() => null)) as {
        name?: string;
        displayName?: string;
        error?: { status?: string; message?: string };
      } | null;

      if (probeRes.ok) {
        return jsonResponse(
          {
            ok: true,
            valid: true,
            model: geminiModel,
            displayName: probeData?.displayName ?? geminiModel,
          },
          200
        );
      }

      const errStatus = probeData?.error?.status ? `${probeData.error.status}: ` : '';
      const errMsg = (probeData?.error?.message ?? `HTTP ${probeRes.status}`).slice(0, 200);
      return jsonResponse(
        {
          ok: false,
          valid: false,
          model: geminiModel,
          status: probeRes.status,
          error: `${errStatus}${errMsg}`,
        },
        200
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
    }

    // 2. Extração e Validação do Payload
    const produtoId = typeof body?.produto_id === 'string' ? body.produto_id.trim() : '';
    const tomVoz = typeof body?.tom_voz === 'string' && body.tom_voz in TONS_VOZ_GUIA ? body.tom_voz : 'Brechó';

    if (!produtoId) {
      return jsonResponse({ error: 'O campo produto_id é obrigatório.' }, 400);
    }

    // 3. Busca do Produto Ativo e Verificação de Posse (Isolamento RLS)
    const { data: produto, error: produtoError } = await supabaseAdmin
      .from('produtos')
      .select('*')
      .eq('id', produtoId)
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .single();

    if (produtoError || !produto) {
      return jsonResponse(
        { error: 'Produto não encontrado ou você não tem permissão para alterá-lo.' },
        404
      );
    }

    // 4. Gating Defensivo: Recusa enriquecimento sem fotos ANTES de consumir cota global de IA
    const fotos = Array.isArray(produto.fotos)
      ? produto.fotos.filter((url: unknown): url is string => typeof url === 'string' && url.trim().length > 0).slice(0, 5)
      : [];

    if (fotos.length === 0) {
      return jsonResponse(
        {
          error:
            'Aguardando upload das fotos do produto. Conecte-se ao Wi-Fi ou conclua o envio das imagens antes de gerar o anúncio com IA.',
          code: 'MEDIA_PENDING',
        },
        422
      );
    }

    // 5. Download das fotos com timeout explícito ANTES de consumir cota
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    for (const fotoUrl of fotos) {
      try {
        const res = await fetch(fotoUrl, { signal: AbortSignal.timeout(10_000) });
        if (res.ok) {
          const contentType = res.headers.get('content-type') || 'image/jpeg';
          if (contentType.toLowerCase().startsWith('image/')) {
            const buffer = await res.arrayBuffer();
            const base64Data = arrayBufferToBase64(buffer);
            imageParts.push({
              inlineData: {
                mimeType: contentType,
                data: base64Data,
              },
            });
          }
        }
      } catch (err) {
        console.warn(`[enriquecer-produto] Falha ao carregar foto ${fotoUrl}:`, err);
      }
    }

    if (imageParts.length === 0) {
      return jsonResponse(
        {
          error: 'Não foi possível carregar nenhuma foto válida do produto para análise visual.',
          code: 'MEDIA_UNREACHABLE',
        },
        422
      );
    }

    // 6. Barreira Atômica Global de Rate Limiting (Máx 5 requisições/minuto no sistema inteiro)
    const { data: quotaLiberada, error: quotaError } = await supabaseAdmin.rpc('consumir_quota_ia', {
      max_por_minuto: 5,
    });

    if (quotaError || quotaLiberada === false) {
      console.warn(
        '[enriquecer-produto] Quota global de IA excedida (limite estrito de 5/min):',
        quotaError?.message
      );
      return jsonResponse(
        {
          error:
            'Limite global de segurança atingido (máx 5 análises com IA por minuto em todo o sistema). Aguarde alguns instantes e tente novamente.',
        },
        429
      );
    }

    // 7. Marca produto como 'processando_ia'
    await supabaseAdmin
      .from('produtos')
      .update({ status: 'processando_ia' })
      .eq('id', produtoId)
      .eq('user_id', user.id);
    produtoIdEmProcessamento = produtoId;

    // 8. Prompt de Visão Computacional + Inteligência de Mercado C2C Brasil
    const promptText = `Você é um especialista sênior em e-commerce e precificação C2C no Brasil (Enjoei, Facebook Marketplace e OLX).
Analise as fotos anexadas deste item e as observações fornecidas pelo vendedor para criar um anúncio atraente e estimar a referência de preço de mercado brasileiro em reais (BRL).

DADOS FORNECIDOS PELO VENDEDOR:
- Nome/identificação inicial: "${produto.nome || 'Não informado'}"
- Observações: "${produto.observacoes_usuario || 'Nenhuma'}"
- Categoria declarada: "${produto.categoria}"
- Condição declarada: "${produto.condicao}"
- Preço desejado: "R$ ${produto.preco_usuario}"
- Tom de voz preferido: "${tomVoz}" (${TONS_VOZ_GUIA[tomVoz]})

DIRETRIZES OBRIGATÓRIAS:
1. nome: Título objetivo, claro e de alto clique (máximo 60 caracteres). Sem pontuações excessivas.
2. descricao_curta: Destaque em 2 a 3 linhas com os principais diferenciais e estilo da peça.
3. descricao_longa: Copywriting completo para marketplace com detalhes do item, estado visual real de conservação, ocasiões/uso e chamada para fechamento.
4. categoria: Escolha estritamente uma das opções do enum permitido.
5. condicao_sugerida: Avalie visualmente com base nas fotos.
6. tags: 5 a 8 termos de busca relevantes em português.
7. preco_medio_mercado, preco_minimo_mercado, preco_maximo_mercado: Valores realistas em BRL de referência de mercado para item equivalente novo/padrão no Brasil (apenas números positivos).
8. justificativa_preco: Resumo objetivo (máx 180 caracteres) explicando a referência de mercado estimada.`;

    const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`;

    const geminiPayload = {
      contents: [
        {
          role: 'user',
          parts: [...imageParts, { text: promptText }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            nome: {
              type: 'STRING',
              description: 'Título comercial atraente para marketplace, máximo 60 caracteres',
            },
            descricao_curta: {
              type: 'STRING',
              description: 'Resumo em 2 a 3 linhas destacando os pontos fortes do produto',
            },
            descricao_longa: {
              type: 'STRING',
              description: 'Descrição comercial completa para e-commerce',
            },
            categoria: {
              type: 'STRING',
              enum: [...CATEGORIAS_CANONICAS],
              description: 'Categoria canônica do PostgreSQL que melhor classifica o item',
            },
            condicao_sugerida: {
              type: 'STRING',
              enum: [...CONDICOES_CANONICAS],
              description: 'Condição avaliada visualmente com base no desgaste das fotos',
            },
            tags: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Palavras-chave e tags de busca para marketplaces',
            },
            preco_medio_mercado: {
              type: 'NUMBER',
              description: 'Preço médio de mercado estimado em BRL',
            },
            preco_minimo_mercado: {
              type: 'NUMBER',
              description: 'Menor valor típico encontrado em marketplaces C2C em BRL',
            },
            preco_maximo_mercado: {
              type: 'NUMBER',
              description: 'Maior valor típico encontrado para item impecável em BRL',
            },
            justificativa_preco: {
              type: 'STRING',
              description: 'Resumo sucinto do referencial comparativo de mercado',
            },
          },
          required: ['nome', 'descricao_curta', 'descricao_longa'],
        },
      },
    };

    const geminiResponse = await fetch(geminiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiApiKey,
      },
      body: JSON.stringify(geminiPayload),
      signal: AbortSignal.timeout(25_000),
    });

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      console.error('[enriquecer-produto] Erro na API do Gemini:', errorText);

      await supabaseAdmin
        .from('produtos')
        .update({ status: 'pendente' })
        .eq('id', produtoId)
        .eq('user_id', user.id);
      produtoIdEmProcessamento = null;

      return jsonResponse(
        {
          error: 'Falha ao processar imagens com a IA. Tente novamente mais tarde.',
          detalhes: errorText.slice(0, 500),
        },
        502
      );
    }

    const geminiJson = await geminiResponse.json();
    const candidateText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!candidateText) {
      throw new Error('Resposta vazia da API do Gemini.');
    }

    const resultadoIa = JSON.parse(candidateText);

    // 9. Sanitização Defensiva + Cálculo Determinístico de Depreciação por Condição
    const precoMedio = sanitizarValorPositivo(resultadoIa.preco_medio_mercado);
    let precoMin = sanitizarValorPositivo(resultadoIa.preco_minimo_mercado);
    let precoMax = sanitizarValorPositivo(resultadoIa.preco_maximo_mercado);
    if (precoMin !== null && precoMax !== null && precoMin > precoMax) {
      [precoMin, precoMax] = [precoMax, precoMin];
    }
    const precoSugerido = calcularPrecoSugerido(precoMedio, produto.condicao);
    const justificativaPreco =
      typeof resultadoIa.justificativa_preco === 'string'
        ? resultadoIa.justificativa_preco.trim().slice(0, 240)
        : null;
    const tags = Array.isArray(resultadoIa.tags)
      ? resultadoIa.tags
          .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t: string) => t.trim().slice(0, 40))
          .slice(0, 8)
      : [];

    // 10. Atualização Atômica do Produto (transiciona para 'aguardando_aprovacao' — Etapa 4 Human-in-the-Loop)
    const { error: updateError } = await supabaseAdmin
      .from('produtos')
      .update({
        nome: (typeof resultadoIa.nome === 'string' && resultadoIa.nome.trim()) || produto.nome,
        descricao_curta:
          typeof resultadoIa.descricao_curta === 'string' ? resultadoIa.descricao_curta.trim() : null,
        descricao_longa:
          typeof resultadoIa.descricao_longa === 'string' ? resultadoIa.descricao_longa.trim() : null,
        preco_medio_mercado: precoMedio,
        preco_minimo_mercado: precoMin,
        preco_maximo_mercado: precoMax,
        preco_sugerido: precoSugerido,
        justificativa_preco: justificativaPreco,
        tags,
        status: 'aguardando_aprovacao',
      })
      .eq('id', produtoId)
      .eq('user_id', user.id);

    if (updateError) {
      console.error('[enriquecer-produto] Erro ao gravar dados no banco:', updateError);
      throw updateError;
    }

    produtoIdEmProcessamento = null;

    return jsonResponse(
      {
        success: true,
        produto_id: produtoId,
        resultado: {
          nome: resultadoIa.nome,
          descricao_curta: resultadoIa.descricao_curta,
          descricao_longa: resultadoIa.descricao_longa,
          categoria: CATEGORIAS_CANONICAS.includes(resultadoIa.categoria)
            ? resultadoIa.categoria
            : produto.categoria,
          condicao_sugerida: CONDICOES_CANONICAS.includes(resultadoIa.condicao_sugerida)
            ? resultadoIa.condicao_sugerida
            : produto.condicao,
          tags,
          preco_medio_mercado: precoMedio ?? undefined,
          preco_minimo_mercado: precoMin ?? undefined,
          preco_maximo_mercado: precoMax ?? undefined,
          preco_sugerido: precoSugerido ?? undefined,
          justificativa_preco: justificativaPreco ?? undefined,
          status: 'aguardando_aprovacao',
        },
      },
      200
    );
  } catch (error: unknown) {
    console.error('[enriquecer-produto] Exceção inesperada:', error);

    if (supabaseAdmin && produtoIdEmProcessamento) {
      await supabaseAdmin
        .from('produtos')
        .update({ status: 'pendente' })
        .eq('id', produtoIdEmProcessamento)
        .catch(() => {});
    }

    const message = error instanceof Error ? error.message : 'Erro interno no processamento da IA.';
    return jsonResponse({ error: message }, 500);
  }
});
