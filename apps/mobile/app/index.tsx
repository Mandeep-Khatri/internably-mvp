import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import ProfileSetupUnavailable from '@/screens/auth/ProfileSetupUnavailable';
import { profileSetupRoute } from '@/screens/auth/profile-setup';
import { useProfileSetup } from '@/screens/auth/useProfileSetup';
import SplashScreen from '@/screens/splash/SplashScreen';
import { useAuthStore } from '@/store/auth-store';

export default function Index() {
  const token = useAuthStore((s) => s.accessToken);
  const [splashDone, setSplashDone] = useState(false);
  const profile = useProfileSetup(splashDone && Boolean(token));

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 2000);
    return () => clearTimeout(t);
  }, []);

  if (!splashDone) return <SplashScreen />;

  const route = profileSetupRoute(Boolean(token), profile);
  if (route === 'checking') return <SplashScreen />;
  if (route === 'retry') return <ProfileSetupUnavailable retry={() => { void profile.refetch(); }} checking={profile.isFetching} />;
  if (route === 'sign-in') return <Redirect href="/(auth)/sign-in" />;
  if (route === 'onboarding') return <Redirect href="/(auth)/onboarding" />;
  return <Redirect href="/(tabs)/home" />;
}
