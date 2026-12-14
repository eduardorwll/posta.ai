import { Redirect } from 'expo-router';
import { useAuthStore } from '@/store/useAuthStore';

export default function Index() {
  const isInitialized = useAuthStore((state) => state.isInitialized);
  const authPhase = useAuthStore((state) => state.authPhase);
  const session = useAuthStore((state) => state.session);

  if (!isInitialized) {
    return null;
  }

  if (authPhase === 'password_recovery') {
    return <Redirect href="/(auth)/redefinir-senha" />;
  }

  if (authPhase === 'authenticated' && session) {
    return <Redirect href="/(tabs)/captura" />;
  }

  return <Redirect href="/(auth)/login" />;
}
