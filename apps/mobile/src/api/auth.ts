import { api } from './client';

export async function login(email: string, password: string) {
  const { data } = await api.post('/auth/login', { email, password });
  return data;
}

export async function register(email: string, username: string, password: string) {
  const { data } = await api.post('/auth/register', { email, username, password, verificationMethod: 'code' });
  return data as { message?: string; signupAttempt?: string };
}

export async function googleLogin(idToken: string) {
  const { data } = await api.post('/auth/google', { idToken });
  return data;
}

export async function resendVerificationCode(email: string, signupAttempt?: string) {
  const { data } = await api.post('/auth/resend-verification-code', { email, signupAttempt });
  return data as { message?: string };
}

export async function verifyEmailCode(email: string, code: string, signupAttempt?: string) {
  const { data } = await api.post('/auth/verify-email-code', { email, code, signupAttempt });
  return data as { message?: string };
}

export async function forgotPassword(email: string) {
  const { data } = await api.post('/auth/forgot-password', { email });
  return data as { message?: string };
}

export async function resetPassword(email: string, code: string, newPassword: string) {
  const { data } = await api.post('/auth/reset-password', { email, code, newPassword });
  return data as { message?: string };
}

export async function me() {
  const { data } = await api.get('/auth/me');
  return data;
}
