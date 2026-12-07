import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { queryClient } from '../lib/query-client';

type AuthState = {
  accessToken: string | null;
  refreshToken: string | null;
  setTokens: (accessToken: string, refreshToken: string) => Promise<void>;
  clear: () => Promise<void>;
  hydrate: () => Promise<void>;
};

const ACCESS = 'internably.access';
const REFRESH = 'internably.refresh';
const LEGACY_ONBOARDED = 'internably.onboarded';

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  refreshToken: null,
  setTokens: async (accessToken, refreshToken) => {
    await AsyncStorage.multiSet([
      [ACCESS, accessToken],
      [REFRESH, refreshToken],
    ]);
    set({ accessToken, refreshToken });
  },
  clear: async () => {
    await AsyncStorage.multiRemove([ACCESS, REFRESH, LEGACY_ONBOARDED]);
    set({ accessToken: null, refreshToken: null });
    queryClient.clear();
  },
  hydrate: async () => {
    const values = await AsyncStorage.multiGet([ACCESS, REFRESH]);
    const map = Object.fromEntries(values);
    set({
      accessToken: map[ACCESS] ?? null,
      refreshToken: map[REFRESH] ?? null,
    });
  },
}));
