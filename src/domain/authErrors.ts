/**
 * Tradutor e sanitizador defensivo de mensagens de erro de autenticação (domínio puro).
 */
export function traduzirErroAuth(err: unknown): string {
  if (!err) return 'Ocorreu um erro inesperado. Tente novamente.';

  const errObj = err as { message?: string; msg?: string; error_description?: string };
  const rawMsg =
    typeof err === 'string'
      ? err
      : errObj?.message || errObj?.msg || errObj?.error_description || '';
  const msg = rawMsg.toLowerCase();

  if (
    msg.includes('rate limit') ||
    msg.includes('over_email_send_rate_limit') ||
    msg.includes('too many requests')
  ) {
    return 'Limite de envio de e-mails atingido temporariamente no Supabase. Aguarde alguns minutos ou confirme o usuário pelo painel.';
  }

  if (msg.includes('email not confirmed') || msg.includes('email_not_confirmed')) {
    return 'E-mail ainda não confirmado. Verifique sua caixa de entrada (ou spam) para ativar a conta antes de entrar.';
  }

  if (
    msg.includes('invalid login credentials') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid_grant')
  ) {
    return 'E-mail ou senha incorretos. Verifique os dados digitados.';
  }

  if (
    msg.includes('user already registered') ||
    msg.includes('already exists') ||
    msg.includes('email_exists')
  ) {
    return 'Este e-mail já está cadastrado. Toque em "Entrar" abaixo para acessar sua conta.';
  }

  if (msg.includes('password should be at least')) {
    return 'A senha deve conter no mínimo 6 caracteres.';
  }

  if (
    msg.includes('same_password') ||
    msg.includes('different from the old password') ||
    msg.includes('should be different from the old')
  ) {
    return 'A nova senha deve ser diferente da senha atual.';
  }

  if (
    msg.includes('token has expired or is invalid') ||
    (msg.includes('invalid') && (msg.includes('otp') || msg.includes('token')))
  ) {
    return 'Código inválido ou expirado. Confira os dígitos ou solicite um novo código.';
  }

  if (
    msg.includes('otp_expired') ||
    msg.includes('token has expired') ||
    msg.includes('email link is invalid or has expired') ||
    msg.includes('access_denied')
  ) {
    return 'Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.';
  }

  if (msg.includes('auth session missing') || msg.includes('session missing')) {
    return 'Sessão de recuperação inválida ou expirada. Solicite um novo link de recuperação.';
  }

  if (msg.includes('code verifier') || msg.includes('pkce')) {
    return 'Abra o link de recuperação no mesmo aparelho onde você solicitou a troca de senha, ou solicite um novo link.';
  }

  if (
    rawMsg.includes('HTTP ') ||
    rawMsg.includes('Cloudflare') ||
    rawMsg.includes('Portal Cativo') ||
    rawMsg.includes('Acesso bloqueado') ||
    rawMsg.includes('Rede Wi-Fi interceptou') ||
    rawMsg.includes('dados móveis') ||
    rawMsg.includes('Tempo limite excedido')
  ) {
    return rawMsg;
  }

  if (
    msg.includes('unexpected character') ||
    msg.includes('json parse error') ||
    msg.includes('syntaxerror')
  ) {
    return 'Instabilidade temporária no servidor ou na conexão de rede. Verifique sua internet e tente novamente.';
  }

  if (msg.includes('network request failed') || msg.includes('failed to fetch')) {
    return 'Falha de conexão com a internet. Verifique sua rede e tente novamente.';
  }

  return rawMsg || 'Falha na autenticação. Tente novamente.';
}
