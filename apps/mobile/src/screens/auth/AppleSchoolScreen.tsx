import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { beginAppleSchoolVerification, verifyAppleSchoolEmail } from '@/api/apple-auth';
import { useAppleSignupStore } from '@/store/apple-signup-store';
import { useAuthStore } from '@/store/auth-store';
import ScreenContainer from '../shared/ScreenContainer';
import AdultEligibilityCheckbox from './AdultEligibilityCheckbox';
import { appleErrorMessage } from './apple-native';

const schoolEmailPattern = /^[^\s@]+@[^\s@]+\.edu$/i;

export default function AppleSchoolScreen() {
  const signupToken = useAppleSignupStore((state) => state.signupToken);
  const setSignupToken = useAppleSignupStore((state) => state.setSignupToken);
  const setTokens = useAuthStore((state) => state.setTokens);
  const [email, setEmail] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [code, setCode] = useState('');
  const [attempt, setAttempt] = useState<{ email: string; id: string }>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();

  function handleError(reason: unknown) {
    if (isAxiosError(reason) && reason.response?.status === 401) {
      setSignupToken(null);
      return;
    }
    setError(appleErrorMessage(reason));
  }

  const begin = useMutation({
    mutationFn: (schoolEmail: string) => beginAppleSchoolVerification(signupToken!, schoolEmail),
    onSuccess: (result, schoolEmail) => {
      setAttempt({ email: schoolEmail, id: result.signupAttempt });
      setCode('');
      setNote('Check your school inbox for a 6-digit code.');
    },
    onError: handleError,
  });
  const verify = useMutation({
    mutationFn: () => verifyAppleSchoolEmail(signupToken!, attempt!.email, attempt!.id, code),
    onSuccess: async ({ accessToken, refreshToken }) => {
      await setTokens(accessToken, refreshToken);
      setSignupToken(null);
      router.replace('/');
    },
    onError: handleError,
  });
  const busy = begin.isPending || verify.isPending;

  function exitSignup() {
    setSignupToken(null);
    router.dismissTo('/(auth)/sign-in');
  }

  function sendCode() {
    if (!signupToken || busy) return;
    const schoolEmail = attempt?.email ?? email.trim().toLowerCase();
    setNote(undefined);
    if (!schoolEmailPattern.test(schoolEmail)) return setError('Enter a valid .edu school email.');
    if (!ageConfirmed) return setError('Confirm that you are 18 or older to continue.');
    setError(undefined);
    begin.mutate(schoolEmail);
  }

  function verifyCode() {
    if (!signupToken || !attempt || busy) return;
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from your school email.');
    setError(undefined);
    setNote(undefined);
    verify.mutate();
  }

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Verify your school email</Text>
        <Text style={styles.copy}>
          {!signupToken ? 'Your Apple signup session ended. Go back and choose Continue with Apple again.'
            : attempt ? `Enter the code we sent to ${attempt.email}.`
            : 'You can use any Apple Account. We only use your separate .edu email to verify that you can join.'}
        </Text>
      </View>
      {signupToken && (attempt ? (
        <>
          <Input label="Verification code" placeholder="6-digit code" keyboardType="number-pad" textContentType="oneTimeCode"
            maxLength={6} editable={!busy} value={code} onChangeText={(value) => { setCode(value.replace(/\D/g, '')); setError(undefined); }} />
          <Button title={verify.isPending ? 'Verifying…' : 'Verify & Join'} onPress={verifyCode} disabled={busy} />
          <Pressable accessibilityRole="button" style={styles.action} onPress={sendCode} disabled={busy}>
            <Text style={styles.link}>{begin.isPending ? 'Sending…' : 'Send a new code'}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Input label="School email" placeholder="you@school.edu" autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
            editable={!busy} value={email} onChangeText={(value) => { setEmail(value); setError(undefined); }} />
          <AdultEligibilityCheckbox checked={ageConfirmed} disabled={busy} onChange={setAgeConfirmed} />
          <Button style={styles.action} title={begin.isPending ? 'Sending…' : 'Send verification code'} onPress={sendCode} disabled={busy} />
        </>
      ))}
      {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      {!!note && <Text style={styles.copy}>{note}</Text>}
      <Pressable accessibilityRole="button" style={styles.action} onPress={exitSignup} disabled={busy}>
        <Text style={styles.link}>Back to sign-in</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: { marginBottom: spacing.lg },
  title: { fontSize: 28, fontWeight: '800', color: colors.text },
  copy: { fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: spacing.sm },
  action: { marginTop: spacing.md },
  link: { color: colors.primary, fontWeight: '700', paddingVertical: spacing.sm },
  error: { color: '#B42318', marginTop: spacing.sm },
});
