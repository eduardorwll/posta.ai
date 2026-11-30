import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Login03Icon,
  UserAdd01Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { useRouter } from 'expo-router';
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
import { AppButton, AppInput, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Spacing, useAppTheme } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';
import { Radii } from '@/theme/tokens';

export default function CadastroScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const signUpWithEmail = useAuthStore((state) => state.signUpWithEmail);
  const isLoading = useAuthStore((state) => state.isLoading);
  const authError = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [emailConfirmationSent, setEmailConfirmationSent] = useState(false);

  const handleCadastro = async () => {
    setLocalError(null);
    clearError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@') || !trimmedEmail.includes('.')) {
      haptic.warning();
      setLocalError('Informe um e-mail válido para cadastrar.');
      return;
    }
    if (password.length < 6) {
      haptic.warning();
      setLocalError('A senha deve conter no mínimo 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      haptic.warning();
      setLocalError('As senhas digitadas não coincidem.');
      return;
    }

    const result = await signUpWithEmail(trimmedEmail, password);
    if (result.success) {
      haptic.success();
      if (result.requiresEmailConfirmation) {
        setEmailConfirmationSent(true);
      }
    } else {
      haptic.error();
      setLocalError(result.error || 'Falha ao criar conta.');
    }
  };

  const errorMessage = localError || authError;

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
          <AppHeader subtitle="Crie sua conta de vendedor para anunciar e sincronizar seu catálogo." />
        </View>

        {emailConfirmationSent ? (
          <Surface variant="mint" style={styles.confirmCard} padding={Spacing.four}>
            <View style={[styles.confirmIcon, { backgroundColor: palette.surface }]}>
              <HugeiconsIcon
                icon={CheckmarkCircle02Icon}
                size={32}
                color={palette.successText}
                strokeWidth={2.2}
              />
            </View>
            <Text style={[styles.confirmTitle, { color: palette.onPastelMint }]}>
              Quase lá! Verifique seu e-mail
            </Text>
            <Text style={[styles.confirmBody, { color: palette.onPastelMint }]}>
              Enviamos um link de confirmação para <Text style={{ fontWeight: '800' }}>{email}</Text>.
              Abra o link na sua caixa de entrada para ativar o acesso.
            </Text>
            <AppButton
              label="Ir para o Login"
              variant="primary"
              icon={
                <HugeiconsIcon
                  icon={Login03Icon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                clearError();
                router.replace('/(auth)/login' as never);
              }}
            />
          </Surface>
        ) : (
          <Surface variant="card" style={styles.card} padding={Spacing.four}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Criar Conta de Vendedor</Text>

            {errorMessage ? (
              <View
                style={[
                  styles.errorBox,
                  { backgroundColor: palette.dangerBg, borderColor: palette.dangerText },
                ]}
                accessibilityRole="alert">
                <HugeiconsIcon
                  icon={Alert02Icon}
                  size={18}
                  color={palette.dangerText}
                  strokeWidth={2.2}
                />
                <Text style={[styles.errorText, { color: palette.dangerText }]}>{errorMessage}</Text>
              </View>
            ) : null}

            <AppInput
              label="E-mail"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (localError || authError) {
                  setLocalError(null);
                  clearError();
                }
              }}
              placeholder="seu.email@exemplo.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
            />

            <AppInput
              label="Senha (mínimo 6 caracteres)"
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                if (localError || authError) {
                  setLocalError(null);
                  clearError();
                }
              }}
              placeholder="Crie sua senha"
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              rightElement={
                <Pressable
                  onPress={() => {
                    haptic.selection();
                    setShowPassword((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  style={styles.eyeButton}>
                  <HugeiconsIcon
                    icon={showPassword ? ViewOffSlashIcon : ViewIcon}
                    size={20}
                    color={palette.textMuted}
                    strokeWidth={1.9}
                  />
                </Pressable>
              }
            />

            <AppInput
              label="Confirmar Senha"
              value={confirmPassword}
              onChangeText={(text) => {
                setConfirmPassword(text);
                if (localError || authError) {
                  setLocalError(null);
                  clearError();
                }
              }}
              placeholder="Repita sua senha"
              secureTextEntry={!showConfirmPassword}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              returnKeyType="done"
              onSubmitEditing={handleCadastro}
              rightElement={
                <Pressable
                  onPress={() => {
                    haptic.selection();
                    setShowConfirmPassword((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showConfirmPassword ? 'Ocultar confirmação' : 'Mostrar confirmação'
                  }
                  style={styles.eyeButton}>
                  <HugeiconsIcon
                    icon={showConfirmPassword ? ViewOffSlashIcon : ViewIcon}
                    size={20}
                    color={palette.textMuted}
                    strokeWidth={1.9}
                  />
                </Pressable>
              }
            />

            <AppButton
              label="Criar Conta"
              variant="primary"
              loading={isLoading}
              icon={
                <HugeiconsIcon
                  icon={UserAdd01Icon}
                  size={20}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={handleCadastro}
            />
          </Surface>
        )}

        <View style={styles.footerRow}>
          <Text style={[styles.footerText, { color: palette.textMuted }]}>Já tem uma conta?</Text>
          <Pressable
            onPress={() => {
              haptic.selection();
              clearError();
              router.replace('/(auth)/login' as never);
            }}
            accessibilityRole="button"
            style={styles.footerLinkBtn}>
            <Text style={[styles.footerLink, { color: palette.primary }]}>Entrar</Text>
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
  confirmCard: {
    alignItems: 'center',
    gap: 14,
  },
  confirmIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  confirmBody: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    includeFontPadding: false,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: Radii.md,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    includeFontPadding: false,
  },
  eyeButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  footerText: {
    fontSize: 14,
    includeFontPadding: false,
  },
  footerLinkBtn: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  footerLink: {
    fontSize: 14,
    fontWeight: '800',
    textDecorationLine: 'underline',
    includeFontPadding: false,
  },
});
