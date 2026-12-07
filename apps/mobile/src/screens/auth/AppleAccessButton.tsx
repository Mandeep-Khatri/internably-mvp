import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@internably/ui/src';
import { appleLogin } from '@/api/apple-auth';
import { useAppleSignupStore } from '@/store/apple-signup-store';
import { useAuthStore } from '@/store/auth-store';
import { appleCancelled, appleErrorMessage, appleNative, getAppleCredential, useAppleAvailability } from './apple-native';
import { socialButtonFrame, socialButtonHeight } from './social-button-style';

export default function AppleAccessButton({ disabled = false }: { disabled?: boolean }) {
  const available = useAppleAvailability();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const setTokens = useAuthStore((state) => state.setTokens);
  const setSignupToken = useAppleSignupStore((state) => state.setSignupToken);
  const router = useRouter();

  if (!available || !appleNative) return null;
  const { AppleAuthenticationButton, AppleAuthenticationButtonStyle, AppleAuthenticationButtonType } = appleNative;

  async function signIn() {
    if (running.current || disabled) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await appleLogin(await getAppleCredential());
      if (result.status === 'verifySchoolEmail') {
        setSignupToken(result.signupToken);
        router.push('/(auth)/apple-school');
      } else {
        setSignupToken(null);
        await setTokens(result.accessToken, result.refreshToken);
        router.replace('/');
      }
    } catch (reason) {
      if (!appleCancelled(reason)) setError(appleErrorMessage(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <View
        pointerEvents={disabled || busy ? 'none' : 'auto'}
        style={[styles.buttonFrame, (disabled || busy) && styles.disabled]}
      >
        <AppleAuthenticationButton
          buttonType={AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={socialButtonFrame.borderRadius - socialButtonFrame.borderWidth}
          style={styles.button}
          onPress={() => void signIn()}
        />
      </View>
      {busy && <Text style={styles.note}>Connecting to Apple…</Text>}
      {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.sm },
  buttonFrame: socialButtonFrame,
  button: { width: '100%', height: socialButtonHeight - 2 * socialButtonFrame.borderWidth },
  disabled: { opacity: 0.5 },
  note: { color: colors.muted, marginTop: spacing.xs },
  error: { color: '#B42318', marginTop: spacing.xs },
});
