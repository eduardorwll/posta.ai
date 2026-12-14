import {
  CheckmarkCircle02Icon,
  LockPasswordIcon,
  Mail01Icon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/AppHeader';
import { AppButton, AppInput, ErrorBanner, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { isValidAuthEmail } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';

export default function RecuperarSenhaScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const requestPasswordReset = useAuthStore((state) => state.requestPasswordReset);
  const verifyRecoveryOtp = useAuthStore((state) => state.verifyRecoveryOtp);
  const isPasswordActionPending = useAuthStore((state) => state.isPasswordActionPending);
  const clearError = useAuthStore((state) => state.clearError);

  const initialEmail = typeof params.email === 'string' ? params.email : '';
  const [email, setEmail] = useState(initialEmail);
  const [otpCode, setOtpCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [resentNotice, setResentNotice] = useState(false);

  const handleSendReset = async () => {
    setLocalError(null);
    setResentNotice(false);
    clearError();

    const trimmedEmail = (sentEmail ?? email).trim();
    if (!isValidAuthEmail(trimmedEmail)) {
      haptic.warning();
      setLocalError('Informe um e-mail válido para receber o código de recuperação.');
      return;
    }

    const result = await requestPasswordReset(trimmedEmail);
    if (result.success) {
      haptic.success();
      if (sentEmail) {
        setOtpCode('');
        setResentNotice(true);
      } else {
        setSentEmail(trimmedEmail);
      }
    } else {
      haptic.error();
      setLocalError(result.error || 'Não foi possível enviar o código de recuperação.');
    }
  };

  const handleVerifyOtp = async () => {
    if (!sentEmail) return;
    setLocalError(null);
    setResentNotice(false);
    clearError();

    const normalized = otpCode.replace(/\D/g, '');
    if (normalized.length < 6 || normalized.length > 8) {
      haptic.warning();
      setLocalError('Digite o código numérico de 6 a 8 dígitos enviado para o seu e-mail.');
      return;
    }

    const result = await verifyRecoveryOtp(sentEmail, normalized);
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
      setLocalError(result.error || 'Código inválido ou expirado.');
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: palette.background }]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + Spacing.four,
            paddingBottom: insets.bottom + Spacing.four,
          },
        ]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.headerWrap}>
          <AppHeader subtitle="Recupere o acesso à sua conta sem perder seus dados salvos no aparelho." />
        </View>

        {sentEmail ? (
          <Surface variant="card" style={styles.card} padding={Spacing.four}>
            <View style={[styles.confirmIcon, { backgroundColor: palette.pastelMint }]}>
              <HugeiconsIcon
                icon={CheckmarkCircle02Icon}
                size={30}
                color={palette.onPastelMint}
                strokeWidth={2.2}
              />
            </View>
            <Text style={[styles.confirmTitle, { color: palette.text }]}>
              Digite o código enviado
            </Text>
            <Text style={[styles.confirmBody, { color: palette.textMuted }]}>
              Se <Text style={[styles.boldText, { color: palette.text }]}>{sentEmail}</Text> estiver
              cadastrado, enviamos um código de verificação para sua caixa de entrada (ou spam).
            </Text>

            {localError ? <ErrorBanner message={localError} /> : null}
            {resentNotice && !localError ? (
              <Surface variant="mint" padding={12} style={styles.resentBox}>
                <Text style={[styles.resentText, { color: palette.onPastelMint }]}>
                  Novo código enviado. Confira sua caixa de entrada.
                </Text>
              </Surface>
            ) : null}

            <AppInput
              label="Código de verificação (6 a 8 dígitos)"
              value={otpCode}
              onChangeText={(text) => {
                setOtpCode(text.replace(/\D/g, '').slice(0, 8));
                if (localError) {
                  setLocalError(null);
                }
              }}
              placeholder="000000"
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={8}
              returnKeyType="done"
              onSubmitEditing={() => {
                void handleVerifyOtp();
              }}
            />

            <AppButton
              label="Verificar código"
              variant="primary"
              loading={isPasswordActionPending}
              icon={
                <HugeiconsIcon
                  icon={LockPasswordIcon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                void handleVerifyOtp();
              }}
            />

            <AppButton
              label="Reenviar código"
              variant="soft"
              disabled={isPasswordActionPending}
              icon={
                <HugeiconsIcon
                  icon={RefreshIcon}
                  size={18}
                  color={palette.text}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                void handleSendReset();
              }}
            />

            <AppButton
              label="Usar outro e-mail"
              variant="soft"
              disabled={isPasswordActionPending}
              onPress={() => {
                haptic.selection();
                clearError();
                setLocalError(null);
                setResentNotice(false);
                setOtpCode('');
                setSentEmail(null);
              }}
            />
          </Surface>
        ) : (
          <Surface variant="card" style={styles.card} padding={Spacing.four}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Recuperar Senha</Text>
            <Text style={[styles.cardDescription, { color: palette.textMuted }]}>
              Digite o e-mail da sua conta. Você receberá um código de verificação para cadastrar
              uma nova senha dentro do app.
            </Text>

            {localError ? <ErrorBanner message={localError} /> : null}

            <AppInput
              label="E-mail cadastrado"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (localError) {
                  setLocalError(null);
                }
              }}
              placeholder="seu.email@exemplo.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="done"
              onSubmitEditing={() => {
                void handleSendReset();
              }}
            />

            <AppButton
              label="Enviar código de recuperação"
              variant="primary"
              loading={isPasswordActionPending}
              icon={
                <HugeiconsIcon
                  icon={Mail01Icon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                void handleSendReset();
              }}
            />
          </Surface>
        )}

        <View style={styles.footerRow}>
          <Pressable
            onPress={() => {
              haptic.selection();
              clearError();
              router.replace('/(auth)/login' as never);
            }}
            accessibilityRole="button"
            style={styles.footerLinkBtn}>
            <Text style={[styles.footerLink, { color: palette.primary }]}>Voltar para o Login</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    gap: Spacing.three,
  },
  headerWrap: {
    marginBottom: Spacing.two,
  },
  card: {
    gap: Spacing.three,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    includeFontPadding: false,
  },
  cardDescription: {
    fontSize: 13,
    lineHeight: 19,
    includeFontPadding: false,
  },
  confirmIcon: {
    width: 56,
    height: 56,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  confirmTitle: {
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  confirmBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    includeFontPadding: false,
  },
  boldText: {
    fontWeight: '800',
  },
  resentBox: {
    borderRadius: Radii.md,
  },
  resentText: {
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },
  footerRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLinkBtn: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  footerLink: {
    fontSize: 14,
    fontWeight: '800',
    textDecorationLine: 'underline',
    includeFontPadding: false,
  },
});
