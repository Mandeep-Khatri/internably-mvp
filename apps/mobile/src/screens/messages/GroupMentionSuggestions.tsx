import { Avatar, colors, spacing } from '@internably/ui/src';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { searchGroupMentionMembers, type GroupMentionMember } from './group-mention-members';

export default function GroupMentionSuggestions({ members, query, onSelect }: {
  members: GroupMentionMember[];
  query: string;
  onSelect: (username: string) => void;
}) {
  const matches = searchGroupMentionMembers(members, query);

  return (
    <View style={styles.panel} accessibilityLabel="Group member suggestions">
      {matches.length ? (
        <ScrollView keyboardShouldPersistTaps="always" keyboardDismissMode="none" style={styles.list}>
          {matches.map(({ id, name, username, avatarUrl }) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={`Mention ${name}, @${username}`}
              onPress={() => onSelect(username)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <Avatar name={name} uri={avatarUrl} size={34} />
              <View style={styles.details}>
                <Text style={styles.name} numberOfLines={1}>{name}</Text>
                <Text style={styles.username} numberOfLines={1}>@{username}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <Text style={styles.empty}>No matching group members.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  list: { maxHeight: 176 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  details: { flex: 1 },
  pressed: { backgroundColor: colors.background },
  name: { color: colors.text, fontSize: 15, fontWeight: '600' },
  username: { color: colors.muted, fontSize: 13 },
  empty: { color: colors.muted, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
});
