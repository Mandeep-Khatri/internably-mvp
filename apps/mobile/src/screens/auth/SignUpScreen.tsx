import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { register } from '@/api/auth';
import AppleAccessButton from './AppleAccessButton';
import { useSignupVerificationStore } from '@/store/signup-verification-store';
import ScreenContainer from '../shared/ScreenContainer';
import InternablyLogo from '../shared/InternablyLogo';
import AdultEligibilityCheckbox from './AdultEligibilityCheckbox';

const STUDENT_ONLY_MESSAGE = 'Internably is currently available only for students with a valid .edu email address.';

function isEduEmail(value: string) {
  const domain = value.trim().toLowerCase().split('@')[1] ?? '';
  return domain.endsWith('.edu');
}

function getErrorMessage(error: unknown, fallback: string) {
  if (isAxiosError<{ message?: string | string[] }>(error)) {
    if (error.message === 'Network Error') return 'Can’t reach Internably. Check your connection and try again.';
    const message = error.response?.data?.message ?? error.message;
    return Array.isArray(message) ? message.join(', ') : message;
  }
  return fallback;
}

export default function SignUpScreen() {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const setAttempt = useSignupVerificationStore((state) => state.setAttempt);

  const mutation = useMutation({
    mutationFn: (payload: { email: string; username: string; password: string; ageConfirmed: true }) =>
      register(payload.email, payload.username, payload.password, payload.ageConfirmed),
    onSuccess: (data, payload) => {
      setPassword('');
      setConfirmPassword('');
      if (data.signupAttempt) {
        setAttempt({ email: payload.email, id: data.signupAttempt, ageConfirmed: payload.ageConfirmed });
        router.push({ pathname: '/(auth)/verify-email', params: { email: payload.email, signup: '1' } });
      }
    },
  });

  const normalizedEmail = email.trim().toLowerCase();
  const registrationMatchesEmail = mutation.variables?.email === normalizedEmail;
  const registrationError = registrationMatchesEmail ? mutation.error : null;
  const emailAlreadyExists =
    isAxiosError<{ message?: unknown }>(registrationError) &&
    registrationError.response?.status === 400 &&
    registrationError.response.data?.message === 'Email already exists';
  const signupError = formError ?? (registrationError
    ? emailAlreadyExists
      ? 'An account already exists for this email. Log in, or verify your email if you haven’t yet.'
      : getErrorMessage(registrationError, 'Sign up failed.')
    : null);
  const signupAttempt = registrationMatchesEmail && mutation.isSuccess ? mutation.data.signupAttempt : undefined;
  const successMessage = registrationMatchesEmail && mutation.isSuccess && !signupAttempt
    ? mutation.data.message ?? 'Check your .edu inbox to verify your email.'
    : null;

  function openVerification() {
    router.push({
      pathname: '/(auth)/verify-email',
      params: signupAttempt ? { email: normalizedEmail, signup: '1' } : { email: normalizedEmail },
    });
  }

  function onCreateAccount() {
    setFormError(null);

    if (!ageConfirmed) {
      setFormError('Confirm that you are 18 years old or older to create an account.');
      return;
    }

    if (!isEduEmail(normalizedEmail)) {
      setFormError(STUDENT_ONLY_MESSAGE);
      return;
    }

    if (!username.trim()) {
      setFormError('Username is required.');
      return;
    }

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    mutation.mutate({ email: normalizedEmail, username: username.trim(), password, ageConfirmed });
  }

  return (
    <ScreenContainer>
      <View style={styles.topRow}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={12}
        >
          <Text style={styles.back}>Back</Text>
        </Pressable>
      </View>

      <View style={styles.topHeader}>
        <InternablyLogo compact />
        <Text style={styles.sub}>Where Interns Connect & Grow</Text>
      </View>

      <Input
        placeholder="Email Address (.edu)"
        autoCapitalize="none"
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          setFormError(null);
        }}
      />
      <Input placeholder="Username" autoCapitalize="none" value={username} onChangeText={setUsername} />
      <Input placeholder="Password" secureTextEntry value={password} onChangeText={setPassword} />
      <Input placeholder="Confirm Password" secureTextEntry value={confirmPassword} onChangeText={setConfirmPassword} />
      <AdultEligibilityCheckbox
        checked={ageConfirmed}
        onChange={(value) => { setAgeConfirmed(value); setFormError(null); }}
        disabled={mutation.isPending || !!signupAttempt}
      />

      {!!signupError && <Text style={styles.error}>{signupError}</Text>}
      {!!successMessage && <Text style={styles.success}>{successMessage}</Text>}
      {(emailAlreadyExists || !!signupAttempt) && (
        <Pressable onPress={openVerification} accessibilityRole="link" style={styles.verificationWrap}>
          <Text style={styles.verificationLink}>{signupAttempt ? 'Enter verification code' : 'Verify your email'}</Text>
        </Pressable>
      )}

      <Button
        title={mutation.isPending ? 'Sending code…' : 'Continue'}
        onPress={onCreateAccount}
        disabled={mutation.isPending || !!signupAttempt}
        style={styles.mainButton}
      />
      <AppleAccessButton disabled={mutation.isPending || !!signupAttempt} />

      <Pressable onPress={() => router.dismissTo('/(auth)/sign-in')} accessibilityRole="link" hitSlop={8}>
        <Text style={styles.loginPrompt}>
          Already created account? <Text style={styles.loginLink}>Login</Text>
        </Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: {
    minHeight: 42,
    justifyContent: 'center',
  },
  back: {
    color: colors.primary,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  topHeader: {
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
    alignItems: 'center',
  },
  sub: {
    marginTop: 2,
    color: '#67635D',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  mainButton: {
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  loginPrompt: {
    textAlign: 'center',
    color: '#2E2A36',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    marginTop: 4,
  },
  loginLink: {
    color: colors.primary,
    fontWeight: '800',
  },
  verificationWrap: {
    alignSelf: 'flex-start',
    marginTop: 8,
  },
  verificationLink: {
    color: colors.primary,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
  },
  error: {
    color: '#B42318',
    marginTop: 6,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  success: {
    color: '#067647',
    marginTop: 6,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
});
