import { Feather } from '@expo/vector-icons';
import { colors, spacing } from '@internably/ui/src';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export default function MessagingHeader({ title, onBack, avatar, action }: {
  title: string;
  onBack: () => void;
  avatar?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={onBack} style={styles.back}>
        <Feather name="arrow-left" size={22} color={colors.text} />
      </Pressable>
      {avatar}
      <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  back: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  title: { flex: 1, color: colors.text, fontSize: 20, fontWeight: '700' },
});
