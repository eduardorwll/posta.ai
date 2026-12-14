export type EmailRecipientRole = 'default' | 'current_email' | 'new_email';

export interface HookUserPayload {
  email?: string;
  new_email?: string;
}

export interface HookEmailDataPayload {
  token?: string;
  token_hash?: string;
  token_new?: string;
  token_hash_new?: string;
  email_action_type: string;
}

export interface ResolvedEmailRecipient {
  to: string;
  token: string;
  tokenHash: string;
  recipientRole: EmailRecipientRole;
}

export interface AuthEmailContent {
  subject: string;
  html: string;
  text: string;
}

const MAX_IDEMPOTENCY_KEY_LENGTH = 256;

export function normalizeHookSecret(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('v1,whsec_') ? trimmed.slice('v1,whsec_'.length) : trimmed;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isSecurityNotificationAction(actionType: string): boolean {
  return actionType.endsWith('_notification');
}

/**
 * Gera chave determinística <= 256 chars preservando o sufixo de índice
 * para evitar colisão em `email_change` com dois destinatários.
 */
export function buildIdempotencyKey(
  webhookId: string | undefined,
  recipientIndex: number
): string | undefined {
  const trimmed = webhookId?.trim();
  if (!trimmed) {
    return undefined;
  }

  const safeId =
    trimmed.length > 200 ? `${trimmed.slice(0, 180)}-${trimmed.slice(-20)}` : trimmed;
  const key = `auth-hook/${safeId}/${recipientIndex}`;
  return key.length <= MAX_IDEMPOTENCY_KEY_LENGTH
    ? key
    : key.slice(0, MAX_IDEMPOTENCY_KEY_LENGTH);
}

/**
 * Resolve destinatários e mapeamento oficial do Supabase Auth Hook,
 * incluindo a inversão `token` <-> `token_hash_new` em `email_change` duplo.
 */
export function resolveEmailRecipients(
  user: HookUserPayload,
  emailData: HookEmailDataPayload
): ResolvedEmailRecipient[] {
  const actionType = emailData.email_action_type?.trim();
  if (!actionType) {
    throw new Error('Missing email_action_type');
  }

  const isNotification = isSecurityNotificationAction(actionType);
  let recipients: ResolvedEmailRecipient[];

  if (actionType === 'email_change' && user.new_email && emailData.token_hash_new) {
    recipients = [
      {
        to: (user.email ?? '').trim(),
        token: (emailData.token ?? '').trim(),
        tokenHash: emailData.token_hash_new.trim(),
        recipientRole: 'current_email',
      },
      {
        to: user.new_email.trim(),
        token: (emailData.token_new ?? '').trim(),
        tokenHash: (emailData.token_hash ?? '').trim(),
        recipientRole: 'new_email',
      },
    ];
  } else if (actionType === 'email_change') {
    recipients = [
      {
        to: (user.new_email || user.email || '').trim(),
        token: (emailData.token ?? '').trim(),
        tokenHash: (emailData.token_hash ?? '').trim(),
        recipientRole: 'default',
      },
    ];
  } else {
    recipients = [
      {
        to: (user.email ?? '').trim(),
        token: (emailData.token ?? '').trim(),
        tokenHash: (emailData.token_hash ?? '').trim(),
        recipientRole: 'default',
      },
    ];
  }

  for (const recipient of recipients) {
    if (!recipient.to) {
      throw new Error(`Missing recipient email for ${actionType}`);
    }
    if (!isNotification && !recipient.token) {
      throw new Error(`Missing OTP token for ${actionType}`);
    }
  }

  return recipients;
}

const ACTION_COPY: Record<
  string,
  { subject: string; title: string; lead: string; securityNotice?: boolean }
> = {
  recovery: {
    subject: 'Código para redefinir sua senha no posta.ai',
    title: 'Recuperação de senha',
    lead: 'Digite o código abaixo dentro do aplicativo posta.ai para cadastrar sua nova senha:',
  },
  signup: {
    subject: 'Confirme seu cadastro no posta.ai',
    title: 'Confirme seu e-mail',
    lead: 'Use o código de verificação abaixo no aplicativo posta.ai para ativar sua conta:',
  },
  magiclink: {
    subject: 'Seu código de acesso ao posta.ai',
    title: 'Acesso rápido',
    lead: 'Digite o código abaixo no aplicativo posta.ai para entrar na sua conta:',
  },
  email_change: {
    subject: 'Confirme a alteração de e-mail no posta.ai',
    title: 'Alteração de e-mail',
    lead: 'Use o código abaixo para confirmar a atualização do endereço de e-mail da sua conta:',
  },
  invite: {
    subject: 'Convite de acesso ao posta.ai',
    title: 'Você foi convidado',
    lead: 'Use o código abaixo para concluir a ativação do seu acesso ao posta.ai:',
  },
  reauthentication: {
    subject: 'Código de confirmação de segurança — posta.ai',
    title: 'Confirme sua identidade',
    lead: 'Digite o código abaixo no aplicativo posta.ai para confirmar esta ação:',
  },
  password_changed_notification: {
    subject: 'Sua senha no posta.ai foi alterada',
    title: 'Senha alterada',
    lead: 'A senha da sua conta posta.ai acabou de ser atualizada. Se não foi você, recupere seu acesso imediatamente.',
    securityNotice: true,
  },
  email_changed_notification: {
    subject: 'Seu e-mail no posta.ai foi alterado',
    title: 'E-mail alterado',
    lead: 'O endereço de e-mail da sua conta posta.ai foi atualizado. Se você não reconhece esta alteração, entre em contato com o suporte.',
    securityNotice: true,
  },
};

export function buildAuthEmailContent(params: {
  actionType: string;
  token: string;
  recipientRole?: EmailRecipientRole;
}): AuthEmailContent {
  const { actionType, token, recipientRole = 'default' } = params;
  const isNotification = isSecurityNotificationAction(actionType);

  const fallbackCopy = isNotification
    ? {
        subject: 'Alerta de segurança na sua conta posta.ai',
        title: 'Atualização de segurança',
        lead: 'Houve uma alteração de segurança na sua conta posta.ai. Se não foi você, revise suas credenciais imediatamente.',
        securityNotice: true,
      }
    : {
        subject: 'Seu código de verificação — posta.ai',
        title: 'Código de verificação',
        lead: 'Use o código abaixo dentro do aplicativo posta.ai para continuar:',
      };

  const baseCopy = ACTION_COPY[actionType] ?? fallbackCopy;
  let lead = baseCopy.lead;
  if (actionType === 'email_change' && recipientRole === 'current_email') {
    lead = 'Use o código abaixo para autorizar a saída do seu e-mail atual no posta.ai:';
  } else if (actionType === 'email_change' && recipientRole === 'new_email') {
    lead = 'Use o código abaixo para confirmar este novo endereço de e-mail no posta.ai:';
  }

  const safeTitle = escapeHtml(baseCopy.title);
  const safeLead = escapeHtml(lead);
  const safeToken = escapeHtml(token.trim());

  const otpSectionHtml = isNotification
    ? ''
    : `
      <div style="margin:24px 0;padding:18px 16px;background-color:#EAF4EE;border:1px solid #CFE3D8;border-radius:14px;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:6px;color:#1F6F5B;">${safeToken}</span>
      </div>`;

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px 12px;background-color:#F6FAF7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#132A23;">
  <div style="max-width:480px;margin:0 auto;background-color:#FFFFFF;border:1px solid #CFE3D8;border-radius:18px;padding:28px 24px;">
    <p style="margin:0 0 12px;font-size:13px;font-weight:800;letter-spacing:0.5px;color:#1F6F5B;text-transform:uppercase;">posta.ai</p>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:28px;font-weight:800;color:#132A23;">${safeTitle}</h1>
    <p style="margin:0;font-size:15px;line-height:22px;color:#3E5D53;">${safeLead}</p>
    ${otpSectionHtml}
    <p style="margin:20px 0 0;font-size:12px;line-height:18px;color:#3E5D53;">Se você não solicitou esta ação, pode ignorar este e-mail com segurança.</p>
  </div>
</body>
</html>`;

  const text = isNotification
    ? `posta.ai — ${baseCopy.title}\n\n${lead}\n\nSe você não solicitou esta ação, revise sua conta imediatamente.`
    : `posta.ai — ${baseCopy.title}\n\n${lead}\n\nCódigo: ${token.trim()}\n\nSe você não solicitou esta ação, ignore este e-mail.`;

  return {
    subject: baseCopy.subject,
    html,
    text,
  };
}
