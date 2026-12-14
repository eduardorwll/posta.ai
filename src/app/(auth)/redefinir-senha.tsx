import {
  Alert02Icon,
  ArrowLeft01Icon,
  LockPasswordIcon,
  Mail01Icon,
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
import { AppButton, AppInput, ErrorBanner, Surface } from '@/components/ui/primitives';
import { MaxContentWidth, MIN_TOUCH_TARGET, Radii, Spacing, useAppTheme } from '@/constants/theme';
import { MIN_PASSWORD_LENGTH } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';

export default function RedefinirSenhaScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const authPhase = useAuthStore((state) => state.authPhase);
  const session = useAuthStore((state) => state.session);
  const authError = useAuthStore((state) => state.error);
  const isPasswordActionPending = useAuthStore((state) => state.isPasswordActionPending);
  const updatePassword = useAuthStore((state) => state.updatePassword);
  const cancelPasswordRecovery = useAuthStore((state) => state.cancelPasswordRecovery);
  const clearError = useAuthStore((state) => state.clearError);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const hasValidRecoverySession = authPhase === 'password_recovery' && Boolean(session);

  const handleSavePassword = async () => {
    setLocalError(null);
    clearError();

    if (password.length < MIN_PASSWORD_LENGTH) {
      haptic.warning();
      setLocalError(`A nova senha deve conter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }

    if (password !== confirmPassword) {
      haptic.warning();
      setLocalError('As senhas digitadas não coincidem.');
      return;
    }

    const result = await updatePassword(password);
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
      setLocalError(result.error || 'Não foi possível salvar a nova senha.');
    }
  };

  const handleCancel = async () => {
    haptic.selection();
    clearError();
    await cancelPasswordRecovery();
    router.replace('/(auth)/login' as never);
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
          <AppHeader subtitle="Defina sua nova senha de acesso para continuar vendendo no posta.ai." />
        </View>

        {!hasValidRecoverySession ? (
          <Surface variant="peach" style={styles.card} padding={Spacing.four}>
            <View style={[styles.statusIcon, { backgroundColor: palette.surface }]}>
              <HugeiconsIcon
                icon={Alert02Icon}
                size={28}
                color={palette.warningText}
                strokeWidth={2.2}
              />
            </View>
            <Text style={[styles.cardTitleCenter, { color: palette.onPastelPeach }]}>
              Link inválido ou expirado
            </Text>
            <Text style={[styles.cardDescCenter, { color: palette.onPastelPeach }]}>
              Não encontramos uma sessão ativa de recuperação de senha. Solicite um novo link por
              e-mail para continuar.
            </Text>

            {errorMessage ? <ErrorBanner message={errorMessage} /> : null}

            <AppButton
              label="Solicitar novo link"
              variant="primary"
              icon={
                <HugeiconsIcon
                  icon={Mail01Icon}
                  size={18}
                  color={palette.onPrimary}
                  strokeWidth={2.2}
                />
              }
              onPress={() => {
                clearError();
                router.replace('/(auth)/recuperar-senha' as never);
              }}
            />

            <AppButton
              label="Voltar para o Login"
              variant="soft"
              icon={
                <HugeiconsIcon
                  icon={ArrowLeft01Icon}
                  size={18}
                  color={palette.text}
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
            <Text style={[styles.cardTitle, { color: palette.text }]}>Cadastrar Nova Senha</Text>

            {errorMessage ? <ErrorBanner message={errorMessage} /> : null}

            <AppInput
              label={`Nova senha (mínimo ${MIN_PASSWORD_LENGTH} caracteres)`}
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                if (localError || authError) {
                  setLocalError(null);
                  clearError();
                }
              }}
              placeholder="Digite sua nova senha"
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="next"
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
              label="Confirmar nova senha"
              value={confirmPassword}
              onChangeText={(text) => {
                setConfirmPassword(text);
                if (localError || authError) {
                  setLocalError(null);
                  clearError();
                }
              }}
              placeholder="Repita a nova senha"
              secureTextEntry={!showConfirmPassword}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              returnKeyType="done"
              onSubmitEditing={handleSavePassword}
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
              label="Salvar nova senha"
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
              onPress={handleSavePassword}
            />

            <AppButton
              label="Cancelar e voltar"
              variant="soft"
              disabled={isPasswordActionPending}
              onPress={() => {
                void handleCancel();
              }}
            />
          </Surface>
        )}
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
  statusIcon: {
    width: 56,
    height: 56,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    includeFontPadding: false,
  },
  cardTitleCenter: {
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
  },
  cardDescCenter: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    includeFontPadding: false,
  },
  eyeButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
