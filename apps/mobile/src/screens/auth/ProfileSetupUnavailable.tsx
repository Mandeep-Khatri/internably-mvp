import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, colors, spacing } from '@internably/ui/src';
import ScreenContainer from '../shared/ScreenContainer';

export default function ProfileSetupUnavailable({ retry, checking }: { retry: () => void; checking: boolean }) {
  return (
    <ScreenContainer scroll={false}>
      <View style={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>Couldn’t load your profile</Text>
        <Text style={styles.body}>Check your connection and try again.</Text>
        <Button title={checking ? 'Checking…' : 'Try again'} onPress={retry} disabled={checking} />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, justifyContent: 'center', gap: spacing.md },
  title: { fontSize: 24, fontWeight: '700', color: colors.text },
  body: { color: colors.muted },
});
