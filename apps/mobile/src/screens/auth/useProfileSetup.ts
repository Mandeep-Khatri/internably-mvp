import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { ProfileSetupAccount } from './profile-setup';

// The auth store clears the query cache at sign-out. This request is also cancellable,
// so an in-flight result can't route the next account after sign-out.
export const PROFILE_SETUP_QUERY_KEY = ['profile-setup'] as const;

export function useProfileSetup(enabled: boolean) {
  return useQuery({
    queryKey: PROFILE_SETUP_QUERY_KEY,
    enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<ProfileSetupAccount | null>('/users/me', { signal });
      if (!data?.id || !data.profile) throw new Error('Profile setup status was not available.');
      return data;
    },
  });
}
