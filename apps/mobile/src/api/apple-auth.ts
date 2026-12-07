import { api } from './client';

export type AppleCredential = { nonce: string; identityToken: string; authorizationCode: string };
export type AppleSession = { status: 'signedIn'; accessToken: string; refreshToken: string };
export type AppleLoginResponse = AppleSession | { status: 'verifySchoolEmail'; signupToken: string };

export async function appleStatus() {
  return (await api.get<{ enabled: boolean }>('/auth/apple/status')).data;
}

export async function appleChallenge(link = false) {
  return (await api.post<{ nonce: string }>(link ? '/auth/apple/link/challenge' : '/auth/apple/challenge')).data;
}

export async function appleLogin(credential: AppleCredential) {
  return (await api.post<AppleLoginResponse>('/auth/apple', credential)).data;
}

export async function beginAppleSchoolVerification(signupToken: string, email: string) {
  return (await api.post<{ signupAttempt: string }>('/auth/apple/signup', { signupToken, email, ageConfirmed: true })).data;
}

export async function verifyAppleSchoolEmail(signupToken: string, email: string, signupAttempt: string, code: string) {
  return (await api.post<AppleSession>('/auth/apple/signup/verify', { signupToken, email, signupAttempt, code, ageConfirmed: true })).data;
}

export async function appleLinkStatus() {
  return (await api.get<{ linked: boolean }>('/auth/apple/link')).data;
}

export async function linkAppleAccount(credential: AppleCredential) {
  return (await api.post<{ linked: boolean }>('/auth/apple/link', credential)).data;
}
