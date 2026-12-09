import { useAuthStore } from '@/store/auth-store';
import { ResourcesApi } from './resources';

export async function signOut() {
  const { clear, refreshToken } = useAuthStore.getState();
  try {
    if (refreshToken) await ResourcesApi.logout(refreshToken);
  } catch {
    // Local sign-out should still work if the service is unreachable.
  } finally {
    await clear();
  }
}
