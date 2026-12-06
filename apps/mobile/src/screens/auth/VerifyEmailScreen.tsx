import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { resendVerificationCode, verifyEmailCode } from '@/api/auth';
import { useSignupVerificationStore } from '@/store/signup-verification-store';
import InternablyLogo from '../shared/InternablyLogo';
import ScreenContainer from '../shared/ScreenContainer';

function errorMessage(error: unknown) {
  if (isAxiosError<{ message?: string | string[] }>(error)) {
    if (error.message === 'Network Error') return 'Unable to reach Internably. Check your internet connection.';
    const message = error.response?.data?.message;
    if (Array.isArray(message)) return message.join(', ');
    if (message) return message;
  }
  return 'Something went wrong. Please try again.';
}

export default function VerifyEmailScreen() {
  const params = useLocalSearchParams<{ email?: string; signup?: string }>();
  const email = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';
  const isSignup = params.signup === '1';
  const attempt = useSignupVerificationStore((state) => state.attempt);
  const clearAttempt = useSignupVerificationStore((state) => state.clearAttempt);
  const matchingAttempt = isSignup && attempt?.email === email ? attempt : undefined;
  const signupAttempt = matchingAttempt?.id;
  const [code, setCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const verifyMutation = useMutation({
    mutationFn: () => verifyEmailCode(email, code, signupAttempt, matchingAttempt?.ageConfirmed),
    onSuccess: () => {
      setCode('');
      if (isSignup) clearAttempt();
    },
  });
  const resendMutation = useMutation({ mutationFn: () => resendVerificationCode(email, signupAttempt) });
  const busy = verifyMutation.isPending || resendMutation.isPending;
  const complete = verifyMutation.isSuccess;
  const canVerify = /^[^\s@]+@[^\s@]+\.edu$/.test(email) && (!isSignup || !!signupAttempt);
  const error = formError ?? (verifyMutation.isError ? errorMessage(verifyMutation.error)
    : resendMutation.isError ? errorMessage(resendMutation.error) : null);

  function submitCode() {
    if (!canVerify || busy) return;
    if (!/^\d{6}$/.test(code)) {
      setFormError('Enter the 6-digit code from your email.');
      return;
    }
    setFormError(null);
    resendMutation.reset();
    verifyMutation.mutate();
  }

  function resendCode() {
    if (!canVerify || busy) return;
    setFormError(null);
    setCode('');
    verifyMutation.reset();
    resendMutation.mutate();
  }

  return (
    <ScreenContainer>
      <View style={styles.topRow}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={12}>
          <Text style={styles.link}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.header}>
        <InternablyLogo compact />
        <Text style={styles.title}>{complete ? 'Email verified' : 'Verify your email'}</Text>
        <Text style={styles.subtitle}>
          {complete
            ? verifyMutation.data?.message ?? 'You can now log in.'
            : canVerify
              ? `Enter the 6-digit code from your .edu inbox (${email}).` +
                (isSignup ? ' Your account is created after you verify the code.' : '')
              : 'Go back and enter your .edu email to continue.'}
        </Text>
      </View>

      {complete ? (
        <Button title="Log In" onPress={() => router.dismissTo('/(auth)/sign-in')} style={styles.button} />
      ) : canVerify ? (
        <>
          <Input
            label="Verification code"
            placeholder="6-digit code"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            editable={!busy}
            onChangeText={(value) => {
              setCode(value.replace(/\D/g, '').slice(0, 6));
              setFormError(null);
            }}
          />
          <Button
            title={verifyMutation.isPending ? 'Verifying…' : isSignup ? 'Verify & Create Account' : 'Verify Email'}
            onPress={submitCode}
            disabled={busy}
            style={styles.button}
          />
          <Pressable onPress={resendCode} disabled={busy} accessibilityRole="button" style={styles.resend}>
            <Text style={styles.link}>{resendMutation.isPending ? 'Sending…' : 'Send a new code'}</Text>
          </Pressable>
          {!!error && <Text style={styles.error}>{error}</Text>}
          {resendMutation.isSuccess && (
            <Text style={styles.note}>{resendMutation.data.message ?? 'Check your .edu inbox for a code.'}</Text>
          )}
        </>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: { minHeight: 42, justifyContent: 'center' },
  header: { alignItems: 'center', marginBottom: spacing.lg },
  title: { color: colors.text, fontSize: 25, fontWeight: '800', marginTop: spacing.md },
  subtitle: { color: colors.muted, textAlign: 'center', fontSize: 15, lineHeight: 22, marginTop: spacing.sm },
  button: { marginTop: spacing.md },
  link: { color: colors.primary, fontSize: 16, fontWeight: '700' },
  resend: { alignSelf: 'center', paddingVertical: spacing.sm, marginTop: spacing.sm },
  error: { color: '#B42318', fontSize: 14, marginTop: spacing.sm },
  note: { color: '#067647', fontSize: 14, marginTop: spacing.sm },
});
