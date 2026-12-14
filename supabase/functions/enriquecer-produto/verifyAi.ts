export interface VerifyAiParams {
  token: string;
  supabaseServiceKey: string;
  geminiApiKey: string;
  geminiModel: string;
  getUserByToken: (jwt: string) => Promise<{ hasUser: boolean }>;
  jsonResponse: (payload: Record<string, unknown>, status?: number) => Response;
  fetchFn?: typeof fetch;
}

/**
 * Comparação em tempo constante compatível com Web Crypto / Deno:
 * normaliza tamanhos via SHA-256 (32 bytes fixos) antes do XOR byte a byte.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

export async function handleVerifyAi({
  token,
  supabaseServiceKey,
  geminiApiKey,
  geminiModel,
  getUserByToken,
  jsonResponse,
  fetchFn = fetch,
}: VerifyAiParams): Promise<Response> {
  if (!token) {
    return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
  }

  const isServiceCaller = await constantTimeEqual(token, supabaseServiceKey);
  if (!isServiceCaller) {
    const { hasUser } = await getUserByToken(token);
    if (!hasUser) {
      return jsonResponse({ error: 'Token de autenticação inválido ou expirado.' }, 401);
    }
  }

  const probeEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}`;
  const probeRes = await fetchFn(probeEndpoint, {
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

  const errCode = probeData?.error?.status ?? `HTTP_${probeRes.status}`;
  console.warn(
    `[enriquecer-produto] verify_ai falhou (${errCode}):`,
    (probeData?.error?.message ?? '').slice(0, 200)
  );

  return jsonResponse(
    {
      ok: false,
      valid: false,
      model: geminiModel,
      status: probeRes.status,
      error: `Chave Gemini rejeitada ou indisponível (${errCode}).`,
    },
    200
  );
}
