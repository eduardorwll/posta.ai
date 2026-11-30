export interface DefensiveFetchOptions {
  apiTimeoutMs?: number;
  uploadTimeoutMs?: number;
  userAgent?: string;
}

const DEFAULT_API_TIMEOUT_MS = 15_000;
const DEFAULT_UPLOAD_TIMEOUT_MS = 45_000;
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 posta-ai/2.0';

function extractUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url || '';
}

function isStorageUploadUrl(url: string): boolean {
  return url.includes('/storage/v1/object/');
}

function isJsonApiEndpoint(url: string): boolean {
  return (
    url.includes('/auth/v1/') ||
    url.includes('/rest/v1/') ||
    url.includes('/functions/v1/')
  );
}

function extractHtmlTitle(snippet: string): string {
  const match = snippet.match(/<title[^>]*>(.*?)<\/title>/i);
  return match ? match[1].replace(/[\r\n\t]+/g, ' ').trim() : '';
}

function buildSyntheticGatewayResponse(params: {
  status: number;
  statusText: string;
  errorCode: string;
  message: string;
}): Response {
  return new Response(
    JSON.stringify({
      message: params.message,
      msg: params.message,
      error: params.errorCode,
      status: params.status,
    }),
    {
      status: params.status,
      statusText: params.statusText,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

/**
 * Cria um wrapper defensivo de `fetch` para o cliente Supabase:
 * 1. Injeta cabeçalhos canônicos (Accept e User-Agent) contra desafios anti-bot.
 * 2. Aplica timeouts explícitos (15s API / 45s upload) preservando cancelamento externo.
 * 3. Intercepta páginas HTML de Portal Cativo MESMO em HTTP 200 nos endpoints JSON.
 * 4. Converte páginas HTML de erro (Cloudflare 403, 429, 502-504) em JSON estruturado,
 *    eliminando crashes de `JSON Parse error: Unexpected character: <` no Hermes.
 */
export function createDefensiveFetch(
  baseFetch: typeof fetch = fetch,
  options: DefensiveFetchOptions = {}
): typeof fetch {
  const apiTimeoutMs = options.apiTimeoutMs ?? DEFAULT_API_TIMEOUT_MS;
  const uploadTimeoutMs = options.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = extractUrl(input);
    const timeoutMs = isStorageUploadUrl(url) ? uploadTimeoutMs : apiTimeoutMs;

    const headers = new Headers(init?.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json, text/plain, */*');
    }
    if (!headers.has('User-Agent')) {
      headers.set('User-Agent', userAgent);
    }

    const controller = new AbortController();
    let timedOut = false;

    const externalSignal = init?.signal;
    const onExternalAbort = () => controller.abort(externalSignal?.reason);

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Timeout após ${timeoutMs}ms`));
    }, timeoutMs);

    try {
      const response = await baseFetch(input, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      // Caso 1: HTTP 2xx com HTML em endpoint JSON (Portal Cativo de Wi-Fi público/universidade)
      if (response.ok) {
        if (isJsonApiEndpoint(url) && contentType.includes('text/html')) {
          const rawText = await response.text();
          const snippet = rawText.slice(0, 1500);
          const pageTitle = extractHtmlTitle(snippet);
          const msg = `Rede Wi-Fi interceptou a conexão (${pageTitle || 'Portal Cativo'}). Autentique-se no Wi-Fi ou alterne para dados móveis (4G/5G).`;

          return buildSyntheticGatewayResponse({
            status: 503,
            statusText: 'Captive Portal Intercepted',
            errorCode: 'captive_portal',
            message: msg,
          });
        }
        return response;
      }

      // Caso 2: Resposta de erro não-2xx em HTML ou texto plano
      if (contentType.includes('text/html') || contentType.includes('text/plain')) {
        const rawText = await response.text();

        if (rawText.trim().startsWith('<')) {
          const snippet = rawText.slice(0, 1500);
          const pageTitle = extractHtmlTitle(snippet);
          const lowerRaw = snippet.toLowerCase();

          let msgAmigavel =
            'Instabilidade temporária na conexão com o servidor. Tente novamente em instantes.';
          let errorCode = 'gateway_error';

          if (
            response.status === 403 ||
            lowerRaw.includes('cloudflare') ||
            lowerRaw.includes('access denied') ||
            lowerRaw.includes('just a moment')
          ) {
            errorCode = 'cloudflare_blocked';
            msgAmigavel = `Acesso bloqueado por segurança (HTTP ${response.status}${pageTitle ? `: ${pageTitle}` : ''}). Se estiver com VPN ativa ou no Wi-Fi da universidade, tente alternar para dados móveis (4G/5G).`;
          } else if (
            lowerRaw.includes('captive') ||
            lowerRaw.includes('portal') ||
            lowerRaw.includes('hotspot') ||
            lowerRaw.includes('autentica')
          ) {
            errorCode = 'captive_portal';
            msgAmigavel = `Rede Wi-Fi interceptou a conexão (${pageTitle || 'Portal Cativo'}). Verifique sua conexão ou use dados móveis.`;
          } else if (response.status === 429 || lowerRaw.includes('rate limit')) {
            errorCode = 'rate_limit';
            msgAmigavel =
              'Limite temporário de requisições atingido no Supabase (HTTP 429). Aguarde alguns instantes e tente novamente.';
          } else if (response.status >= 500 && response.status <= 504) {
            errorCode = 'server_unavailable';
            msgAmigavel = `Servidor indisponível temporariamente (HTTP ${response.status}${pageTitle ? `: ${pageTitle}` : ''}). Tente em instantes.`;
          } else if (pageTitle) {
            msgAmigavel = `Erro de rede (HTTP ${response.status}: ${pageTitle}). Verifique sua conexão.`;
          }

          return buildSyntheticGatewayResponse({
            status: response.status,
            statusText: response.statusText,
            errorCode,
            message: msgAmigavel,
          });
        }

        return new Response(rawText, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }

      return response;
    } catch (err: unknown) {
      if (timedOut) {
        throw new Error(
          `Tempo limite excedido (${Math.round(timeoutMs / 1000)}s) ao conectar com o servidor. Verifique sua rede.`
        );
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}
