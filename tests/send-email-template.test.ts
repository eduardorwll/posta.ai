import { describe, expect, it } from 'bun:test';

import {
  buildAuthEmailContent,
  buildIdempotencyKey,
  escapeHtml,
  normalizeHookSecret,
  resolveEmailRecipients,
} from '../supabase/functions/send-email/template';

describe('send-email Auth Hook helpers (supabase/functions/send-email/template.ts)', () => {
  it('normalizeHookSecret remove prefixo v1,whsec_ e espaços', () => {
    expect(normalizeHookSecret('  v1,whsec_YWJjMTIz==  ')).toBe('YWJjMTIz==');
    expect(normalizeHookSecret('YWJjMTIz==')).toBe('YWJjMTIz==');
  });

  it('resolveEmailRecipients aplica mapeamento invertido em email_change duplo e rejeita OTP vazio', () => {
    const dual = resolveEmailRecipients(
      { email: 'atual@exemplo.com', new_email: 'novo@exemplo.com' },
      {
        email_action_type: 'email_change',
        token: '111222',
        token_hash: 'hash-for-new',
        token_new: '333444',
        token_hash_new: 'hash-for-current',
      }
    );

    expect(dual).toEqual([
      {
        to: 'atual@exemplo.com',
        token: '111222',
        tokenHash: 'hash-for-current',
        recipientRole: 'current_email',
      },
      {
        to: 'novo@exemplo.com',
        token: '333444',
        tokenHash: 'hash-for-new',
        recipientRole: 'new_email',
      },
    ]);

    const singleChange = resolveEmailRecipients(
      { email: 'atual@exemplo.com', new_email: 'novo@exemplo.com' },
      {
        email_action_type: 'email_change',
        token: '654321',
        token_hash: 'hash-single',
      }
    );
    expect(singleChange).toEqual([
      {
        to: 'novo@exemplo.com',
        token: '654321',
        tokenHash: 'hash-single',
        recipientRole: 'default',
      },
    ]);

    expect(() =>
      resolveEmailRecipients(
        { email: 'user@exemplo.com' },
        { email_action_type: 'recovery', token: '' }
      )
    ).toThrow('Missing OTP token for recovery');
  });

  it('buildAuthEmailContent renderiza OTP de recuperação, escapa HTML e omite caixa OTP em notificações', () => {
    expect(escapeHtml('<script>"test"&\'x\'')).toBe('&lt;script&gt;&quot;test&quot;&amp;&#39;x&#39;');

    const recovery = buildAuthEmailContent({
      actionType: 'recovery',
      token: '482910',
    });
    expect(recovery.subject).toContain('redefinir');
    expect(recovery.html).toContain('482910');
    expect(recovery.html).toContain('#1F6F5B');
    expect(recovery.text).toContain('482910');

    const notification = buildAuthEmailContent({
      actionType: 'password_changed_notification',
      token: '',
    });
    expect(notification.subject).toContain('alterada');
    expect(notification.html).not.toContain('letter-spacing:6px');
    expect(notification.text).not.toContain('Código:');

    const notifyRecipients = resolveEmailRecipients(
      { email: 'user@exemplo.com' },
      { email_action_type: 'password_changed_notification', token: '' }
    );
    expect(notifyRecipients).toHaveLength(1);
  });

  it('buildIdempotencyKey evita colisão de índice mesmo com webhookId > 256 chars', () => {
    const longId = 'wh_' + 'a'.repeat(260);
    const key0 = buildIdempotencyKey(longId, 0);
    const key1 = buildIdempotencyKey(longId, 1);

    expect(key0).toBeDefined();
    expect(key1).toBeDefined();
    expect(key0!.length).toBeLessThanOrEqual(256);
    expect(key1!.length).toBeLessThanOrEqual(256);
    expect(key0).not.toBe(key1);
    expect(key0!.endsWith('/0')).toBe(true);
    expect(key1!.endsWith('/1')).toBe(true);
    expect(buildIdempotencyKey(undefined, 0)).toBeUndefined();
  });
});
