import {
  Login03Icon,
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
import { isValidAuthEmail } from '@/domain/product';
import { haptic } from '@/lib/haptics';
import { useAuthStore } from '@/store/useAuthStore';

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useAppTheme();

  const signInWithEmail = useAuthStore((state) => state.signInWithEmail);
  const isLoading = useAuthStore((state) => state.isLoading);
  const authError = useAuthStore((state) => state.error);
  const sessionExpiredLocked = useAuthStore((state) => state.sessionExpiredLocked);
  const clearError = useAuthStore((state) => state.clearError);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleLogin = async () => {
    setLocalError(null);
    clearError();

    const trimmedEmail = email.trim();
    if (!isValidAuthEmail(trimmedEmail)) {
      haptic.warning();
      setLocalError('Informe um e-mail válido para continuar.');
      return;
    }
    if (!password) {
      haptic.warning();
      setLocalError('Informe sua senha.');
      return;
    }

    const result = await signInWithEmail(trimmedEmail, password);
    if (result.success) {
      haptic.success();
    } else {
      haptic.error();
      setLocalError(result.error || 'Falha ao autenticar.');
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
          <AppHeader subtitle="Acesse sua conta para catalogar, precificar e anunciar seus produtos." />
        </View>

        {sessionExpiredLocked ? (
          <Surface variant="peach" style={styles.noticeBox} padding={14}>
            <Text style={[styles.noticeText, { color: palette.onPastelPeach }]}>
              Sua sessão expirou, mas seus produtos e fotos salvos offline continuam protegidos no aparelho. Entre novamente para retomar a sincronização.
            </Text>
          </Surface>
        ) : null}

        <Surface variant="card" style={styles.card} padding={Spacing.four}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Entrar como Vendedor</Text>

          {errorMessage ? <ErrorBanner message={errorMessage} /> : null}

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
            returnKeyType="next"
          />

          <AppInput
            label="Senha"
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              if (localError || authError) {
                setLocalError(null);
                clearError();
              }
            }}
            placeholder="Sua senha"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="password"
            textContentType="password"
            returnKeyType="done"
            onSubmitEditing={handleLogin}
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

          <View style={styles.forgotRow}>
            <Pressable
              onPress={() => {
                haptic.selection();
                clearError();
                const trimmedEmail = email.trim();
                router.push({
                  pathname: '/(auth)/recuperar-senha',
                  params: trimmedEmail ? { email: trimmedEmail } : undefined,
                } as never);
              }}
              accessibilityRole="button"
              accessibilityLabel="Esqueci minha senha"
              style={styles.forgotBtn}>
              <Text style={[styles.forgotText, { color: palette.primary }]}>
                Esqueci minha senha
              </Text>
            </Pressable>
          </View>

          <AppButton
            label="Entrar"
            variant="primary"
            loading={isLoading}
            icon={
              <HugeiconsIcon
                icon={Login03Icon}
                size={20}
                color={palette.onPrimary}
                strokeWidth={2.2}
              />
            }
            onPress={handleLogin}
          />
        </Surface>

        <View style={styles.footerRow}>
          <Text style={[styles.footerText, { color: palette.textMuted }]}>Ainda não tem conta?</Text>
          <Pressable
            onPress={() => {
              haptic.selection();
              clearError();
              router.push('/(auth)/cadastro' as never);
            }}
            accessibilityRole="button"
            style={styles.footerLinkBtn}>
            <Text style={[styles.footerLink, { color: palette.primary }]}>Criar conta grátis</Text>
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
  noticeBox: {
    borderRadius: Radii.lg,
  },
  noticeText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
    includeFontPadding: false,
  },
  card: {
    gap: Spacing.three,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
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
  forgotRow: {
    alignItems: 'flex-end',
    marginTop: -4,
  },
  forgotBtn: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  forgotText: {
    fontSize: 13,
    fontWeight: '700',
    textDecorationLine: 'underline',
    includeFontPadding: false,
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
