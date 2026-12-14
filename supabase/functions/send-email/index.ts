import { Webhook } from 'npm:standardwebhooks@^1';

import {
  buildAuthEmailContent,
  buildIdempotencyKey,
  normalizeHookSecret,
  resolveEmailRecipients,
  type HookEmailDataPayload,
  type HookUserPayload,
} from './template.ts';

const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM_EMAIL = 'posta.ai <onboarding@resend.dev>';
const HOOK_SEND_TIMEOUT_MS = 4_000;

interface VerifiedHookPayload {
  user?: HookUserPayload;
  email_data?: HookEmailDataPayload;
}

function hookErrorResponse(httpCode: number, message: string): Response {
  return Response.json(
    {
      error: {
        http_code: httpCode,
        message,
      },
    },
    { status: httpCode }
  );
}

async function sendViaResend(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
  signal: AbortSignal;
}): Promise<void> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.apiKey}`,
    'Content-Type': 'application/json',
  };

  if (params.idempotencyKey) {
    headers['Idempotency-Key'] = params.idempotencyKey;
  }

  const response = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      from: params.from,
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
    }),
  });

  if (!response.ok) {
    console.error(`[send-email] Resend HTTP ${response.status}`);
    throw new Error(`Resend error (${response.status})`);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return hookErrorResponse(405, 'Method not allowed');
  }

  const rawSecret = Deno.env.get('SEND_EMAIL_HOOK_SECRET') ?? '';
  const resendApiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const configuredFromEmail = (Deno.env.get('RESEND_FROM_EMAIL') ?? '').trim();
  if (!configuredFromEmail) {
    console.warn('[send-email] RESEND_FROM_EMAIL não definido; usando remetente sandbox padrão.');
  }
  const fromEmail = configuredFromEmail || DEFAULT_FROM_EMAIL;

  if (!rawSecret.trim() || !resendApiKey) {
    console.error('[send-email] Missing SEND_EMAIL_HOOK_SECRET or RESEND_API_KEY');
    return hookErrorResponse(500, 'Auth email hook is not configured');
  }

  let webhookVerifier: Webhook;
  try {
    webhookVerifier = new Webhook(normalizeHookSecret(rawSecret));
  } catch {
    console.error('[send-email] Invalid SEND_EMAIL_HOOK_SECRET format');
    return hookErrorResponse(500, 'Invalid hook secret configuration');
  }

  const rawBody = await req.text();
  const headers = Object.fromEntries(
    Array.from(req.headers.entries(), ([key, value]) => [key.toLowerCase(), value])
  );

  let verified: VerifiedHookPayload;
  try {
    verified = webhookVerifier.verify(rawBody, headers) as VerifiedHookPayload;
  } catch {
    return hookErrorResponse(401, 'Invalid webhook signature');
  }

  if (!verified?.user || !verified?.email_data) {
    return hookErrorResponse(400, 'Invalid auth hook payload');
  }

  let recipients;
  try {
    recipients = resolveEmailRecipients(verified.user, verified.email_data);
  } catch (err) {
    return hookErrorResponse(
      400,
      err instanceof Error ? err.message : 'Invalid recipient payload'
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error('Resend dispatch timeout'));
  }, HOOK_SEND_TIMEOUT_MS);

  try {
    const actionType = verified.email_data.email_action_type.trim();
    const webhookId = headers['webhook-id'];

    await Promise.all(
      recipients.map((recipient, index) => {
        const content = buildAuthEmailContent({
          actionType,
          token: recipient.token,
          recipientRole: recipient.recipientRole,
        });

        return sendViaResend({
          apiKey: resendApiKey,
          from: fromEmail,
          to: recipient.to,
          subject: content.subject,
          html: content.html,
          text: content.text,
          idempotencyKey: buildIdempotencyKey(webhookId, index),
          signal: controller.signal,
        });
      })
    );

    return Response.json({}, { status: 200 });
  } catch {
    return hookErrorResponse(500, 'Failed to dispatch authentication email');
  } finally {
    clearTimeout(timeoutId);
  }
});
