import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { z } from 'zod';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { googleLogin, login, resendVerification } from '@/api/auth';
import { useAuthStore } from '@/store/auth-store';
import ScreenContainer from '../shared/ScreenContainer';
import InternablyLogo from '../shared/InternablyLogo';

type GoogleSignInModule = typeof import('react-native-nitro-google-signin');
let GoogleNative: GoogleSignInModule | null = null;

try {
  // Keep Expo Go usable for email login even though it cannot load native Google Sign-In.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  GoogleNative = require('react-native-nitro-google-signin');
} catch {
  // The native module is present in Internably development and production builds only.
}

const schema = z.object({
  email: z.string().min(1, 'Email or username is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type LoginForm = z.infer<typeof schema>;

function resolveErrorMessage(error: unknown) {
  const maybeAxiosError = error as {
    response?: { data?: { message?: string | string[] } };
    message?: string;
  };
  if (maybeAxiosError.message === 'Network Error') {
    return 'Network error: cannot reach the Internably API. Check your internet connection and API configuration.';
  }
  const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
  if (Array.isArray(message)) return message.join(', ');
  return message ?? 'Unable to sign in. Please try again.';
}

function getLoginRejectionMessage(error: unknown) {
  if (!isAxiosError<{ message?: unknown }>(error) || error.response?.status !== 401) return;
  const message = error.response.data?.message;
  if (typeof message === 'string') return message;
}

export default function LoginScreen() {
  const setTokens = useAuthStore((s) => s.setTokens);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  const googleConfig = Constants.expoConfig?.extra as
    | { googleWebClientId?: string; googleIosClientId?: string }
    | undefined;
  const googleWebClientId =
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || googleConfig?.googleWebClientId;
  const googleIosClientId =
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || googleConfig?.googleIosClientId;
  const googleConfigured = Boolean(googleWebClientId && googleIosClientId);

  const {
    control,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: (payload: LoginForm) => login(payload.email.trim(), payload.password),
    onSuccess: async (data) => {
      await setTokens(data.accessToken, data.refreshToken);
      router.replace('/');
    },
  });

  const googleMutation = useMutation({
    mutationFn: (idToken: string) => googleLogin(idToken),
    onSuccess: async (data) => {
      setGoogleError(null);
      await setTokens(data.accessToken, data.refreshToken);
      router.replace('/');
    },
    onError: (error: unknown) => {
      setGoogleError(resolveErrorMessage(error));
    },
  });

  const resendMutation = useMutation({ mutationFn: resendVerification });
  const email = useWatch({ control, name: 'email' }).trim();
  const rejection = email === mutation.variables?.email.trim()
    ? getLoginRejectionMessage(mutation.error)
    : undefined;
  const needsVerification = rejection?.startsWith('Email not verified.');
  const needsApproval = rejection === 'Application not approved yet';
  const resendAppliesToEmail = resendMutation.variables === email;
  const resendLink = resendAppliesToEmail ? resendMutation.data?.verificationLink : undefined;

  useEffect(() => {
    if (!isExpoGo && GoogleNative && googleWebClientId && googleIosClientId) {
      GoogleNative.GoogleOneTapSignIn.configure({
        webClientId: googleWebClientId,
        iosClientId: googleIosClientId,
        offlineAccess: false,
        autoSelectOnSignIn: false,
      });
    }
  }, [googleIosClientId, googleWebClientId, isExpoGo]);

  async function handleGoogleLogin() {
    setGoogleError(null);
    if (isExpoGo) {
      setGoogleError(
        'Google login requires the Internably development build. It cannot run inside Expo Go.',
      );
      return;
    }
    if (!GoogleNative) {
      setGoogleError(
        'This build does not include native Google login. Install the newest Internably development build.',
      );
      return;
    }
    if (!googleConfigured) {
      setGoogleError('Google login is missing its Web or iOS OAuth client ID.');
      return;
    }

    try {
      await GoogleNative.GoogleOneTapSignIn.checkPlayServices();
      if (Platform.OS === 'ios') {
        // Internably logout does not clear the Google SDK's previous user.
        await GoogleNative.GoogleOneTapSignIn.signOut();
      }
      const response = await GoogleNative.GoogleOneTapSignIn.presentExplicitSignIn();
      if (GoogleNative.isCancelledResponse(response)) return;
      if (GoogleNative.isNoSavedCredentialFoundResponse(response)) {
        setGoogleError('No Google account was selected. Try again or log in with your .edu email.');
        return;
      }

      if (!GoogleNative.isSuccessResponse(response) || !response.data.idToken) {
        setGoogleError('Google sign-in did not return an ID token.');
        return;
      }

      googleMutation.mutate(response.data.idToken);
    } catch (error) {
      if (GoogleNative.isErrorWithCode(error)) {
        if (error.code === GoogleNative.statusCodes.SIGN_IN_CANCELLED) return;
        if (error.code === GoogleNative.statusCodes.DEVELOPER_ERROR) {
          setGoogleError(
            'Google rejected this app configuration. Check the OAuth client IDs and signing certificate.',
          );
          return;
        }
        setGoogleError(error.message || 'Google sign-in failed. Please try again.');
        return;
      }
      setGoogleError(resolveErrorMessage(error));
    }
  }

  function handleForgotPassword() {
    const email = getValues('email')?.trim();
    router.push({
      pathname: '/(auth)/forgot-password',
      params: email ? { email } : undefined,
    });
  }

  return (
    <ScreenContainer>
      <View style={styles.brandWrap}>
        <InternablyLogo compact />
      </View>

      <Controller
        control={control}
        name="email"
        render={({ field: { onChange, value } }) => (
          <Input
            placeholder="Username or .edu email"
            autoCapitalize="none"
            autoCorrect={false}
            value={value}
            onChangeText={onChange}
            error={errors.email?.message}
          />
        )}
      />

      <Controller
        control={control}
        name="password"
        render={({ field: { onChange, value } }) => (
          <Input
            placeholder="Password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            value={value}
            onChangeText={onChange}
            error={errors.password?.message}
          />
        )}
      />

      <Pressable onPress={handleForgotPassword} style={styles.forgotWrap} accessibilityRole="link">
        <Text style={styles.forgot}>Forgot password?</Text>
      </Pressable>

      <Button
        title={mutation.isPending ? 'Logging In...' : 'Log In'}
        onPress={handleSubmit((values) => {
          resendMutation.reset();
          mutation.mutate(values);
        })}
        disabled={mutation.isPending}
      />

      {!!mutation.error && <Text style={styles.error}>{resolveErrorMessage(mutation.error)}</Text>}
      {needsApproval && (
        <Pressable
          onPress={() => router.push('/(auth)/apply')}
          style={styles.recoveryWrap}
          accessibilityRole="link"
        >
          <Text style={styles.recoveryAction}>Haven’t applied yet? Apply to join</Text>
        </Pressable>
      )}
      {needsVerification && (
        <>
          <Pressable
            onPress={() => resendMutation.mutate(email)}
            style={styles.recoveryWrap}
            accessibilityRole="button"
            disabled={resendMutation.isPending}
          >
            <Text style={styles.recoveryAction}>
              {resendMutation.isPending ? 'Sending...' : 'Resend verification email'}
            </Text>
          </Pressable>
          {resendAppliesToEmail && resendMutation.isSuccess && (
            <Text style={styles.info}>{resendMutation.data.message ?? 'Verification email sent.'}</Text>
          )}
          {resendAppliesToEmail && resendMutation.isError && (
            <Text style={styles.error}>{resolveErrorMessage(resendMutation.error)}</Text>
          )}
          {resendLink && (
            <Pressable onPress={() => Linking.openURL(resendLink)}>
              <Text style={styles.devLink}>Open verification link (dev)</Text>
            </Pressable>
          )}
        </>
      )}

      <Pressable
        style={[styles.social, googleMutation.isPending && styles.socialDisabled]}
        onPress={handleGoogleLogin}
        disabled={googleMutation.isPending}
      >
        <Text style={styles.socialIcon}>G</Text>
        <Text style={styles.socialText}>
          {googleMutation.isPending ? 'Signing in with Google...' : 'Log In with Google'}
        </Text>
      </Pressable>
      {!!googleError && <Text style={styles.error}>{googleError}</Text>}
      {!!googleMutation.error && !googleError && (
        <Text style={styles.error}>{resolveErrorMessage(googleMutation.error)}</Text>
      )}

      <View style={styles.orRow}>
        <View style={styles.orLine} />
        <Text style={styles.orText}>OR</Text>
        <View style={styles.orLine} />
      </View>

      <Pressable onPress={() => router.push('/(auth)/sign-up')}>
        <Text style={styles.joinText}>
          Don't have an account? <Text style={styles.joinAccent}>Join The Network</Text>
        </Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  brandWrap: {
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  forgotWrap: {
    alignSelf: 'flex-start',
    marginTop: 2,
    marginBottom: spacing.md,
  },
  recoveryWrap: {
    alignSelf: 'flex-start',
    marginTop: 8,
  },
  forgot: {
    color: colors.primary,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  recoveryAction: {
    color: '#0C8A46',
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
  },
  error: {
    color: '#B42318',
    marginTop: 8,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  info: {
    color: '#186A3B',
    marginTop: 8,
    marginBottom: 4,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  devLink: {
    color: '#0B61A4',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    textDecorationLine: 'underline',
    marginBottom: spacing.sm,
  },
  social: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: '#BFDFA9',
    borderRadius: 16,
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  socialDisabled: {
    opacity: 0.6,
  },
  socialIcon: {
    color: colors.primary,
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '800',
  },
  socialText: {
    color: '#5A5764',
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '700',
  },
  orRow: {
    marginTop: spacing.lg,
    marginBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  orLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#C9C2B6',
  },
  orText: {
    color: '#2E2A36',
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '700',
  },
  joinText: {
    textAlign: 'center',
    color: '#2E2A36',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  joinAccent: {
    color: colors.primary,
    fontWeight: '800',
  },
});
