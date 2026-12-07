import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Platform } from 'react-native';
import { appleChallenge, appleStatus } from '@/api/apple-auth';

type AppleNativeModule = typeof import('expo-apple-authentication');
export const appleNative: AppleNativeModule | undefined = (() => {
  if (Platform.OS !== 'ios') return undefined;
  try {
    return require('expo-apple-authentication');
  } catch {
    return undefined;
  }
})();

export function useAppleAvailability() {
  const { data } = useQuery({
    queryKey: ['apple-sign-in-available'],
    queryFn: async () => Boolean(appleNative && await appleNative.isAvailableAsync() && (await appleStatus()).enabled),
    enabled: Boolean(appleNative),
    retry: false,
  });
  return data === true;
}

export async function getAppleCredential(link = false) {
  if (!appleNative) throw new Error('Apple sign-in is not available on this device.');
  const { nonce } = await appleChallenge(link);
  // School eligibility uses a separate inbox check; we don't need Apple's email or name.
  const { identityToken, authorizationCode } = await appleNative.signInAsync({ nonce });
  if (!identityToken || !authorizationCode) throw new Error('Apple sign-in was not completed. Please try again.');
  return { nonce, identityToken, authorizationCode };
}

export function appleCancelled(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ERR_REQUEST_CANCELED';
}

export function appleErrorMessage(error: unknown) {
  if (isAxiosError<{ message?: unknown }>(error)) {
    const message = error.response?.data?.message;
    if (typeof message === 'string') return message;
    if (!error.response) return 'Couldn’t reach Internably. Check your connection and try again.';
  } else if (error instanceof Error) {
    return error.message;
  }
  return 'Apple sign-in could not be completed. Please try again.';
}
