import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { ResourcesApi, type ConversationSummary as Conversation } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';

function formatMessageTimestamp(timestamp?: string) {
  if (!timestamp) return undefined;
  const messageDate = new Date(timestamp);
  if (!Number.isFinite(messageDate.getTime())) return undefined;
  const today = new Date();
  return {
    date: messageDate.toDateString() === today.toDateString()
      ? undefined
      : messageDate.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          ...(messageDate.getFullYear() !== today.getFullYear() && { year: 'numeric' }),
        }),
    time: messageDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  };
}

function latestActivity(conversation: Conversation) {
  const date = conversation.messages?.[0]?.createdAt ?? conversation.updatedAt;
  return (date && Date.parse(date)) || 0;
}

function conversationPeer(c: Conversation, meId?: string) {
  return c.members?.find((member) => member.user?.id !== meId)?.user ?? c.members?.[0]?.user;
}

function conversationName(c: Conversation, meId?: string) {
  const member = conversationPeer(c, meId)?.profile;
  const first = member?.firstName?.trim() ?? '';
  const last = member?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  return full || `Conversation ${c.id.slice(0, 6)}`;
}

function conversationAvatar(c: Conversation, meId?: string) {
  return conversationPeer(c, meId)?.profile?.avatarUrl ?? null;
}

export default function MessagesScreen() {
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const listQuery = useQuery<Conversation[]>({
    queryKey: ['conversations'],
    queryFn: ResourcesApi.conversations,
  });
  const meQuery = useQuery<{ id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const meId = meQuery.data?.id;
  const searching = query.trim().length > 0;

  const conversations = listQuery.data ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => latestActivity(b) - latestActivity(a));
    if (!q) return sorted;
    return sorted.filter((item) => {
      const target = `${conversationName(item, meId)} ${item.messages?.[0]?.content ?? ''}`.toLowerCase();
      return target.includes(q);
    });
  }, [conversations, meId, query]);

  async function refreshInbox() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        listQuery.refetch({ cancelRefetch: false }),
        meQuery.refetch({ cancelRefetch: false }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.title}>Messages</Text>
          <Text style={styles.brandText} numberOfLines={1}>
            <Text style={styles.brandIntern}>Intern</Text>ably
          </Text>
        </View>
        <View style={styles.searchWrap}>
          <Feather name="search" size={18} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            accessibilityLabel="Search messages"
            placeholder="Search messages"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} hitSlop={8}>
              <Feather name="x" size={18} color={colors.muted} />
            </Pressable>
          )}
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refreshInbox} tintColor={colors.primary} colors={[colors.primary]} />
        }
        renderItem={({ item }) => {
          const name = conversationName(item, meId);
          const latest = item.messages?.[0];
          const lastMessage = latest?.type === 'PHOTO'
            ? (latest.content ? `Photo · ${latest.content}` : 'Photo')
            : latest?.content ?? 'Start a conversation';
          const timestamp = formatMessageTimestamp(latest?.createdAt);
          const label = [name, item.hasUnread && 'Unread conversation', lastMessage, timestamp?.date, timestamp?.time]
            .filter(Boolean)
            .join(', ');
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => router.push(`/messages/${item.id}`)}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <Avatar name={name} uri={conversationAvatar(item, meId)} size={AVATAR_SIZE} />
              <View style={styles.mainCol}>
                <View style={styles.rowTop}>
                  <Text numberOfLines={1} style={[styles.name, item.hasUnread && styles.unreadText]}>{name}</Text>
                  {timestamp && <Text numberOfLines={1} style={styles.timestamp}>{timestamp.date ?? timestamp.time}</Text>}
                </View>
                <View style={styles.previewRow}>
                  <Text numberOfLines={1} style={[styles.message, item.hasUnread && styles.unreadPreview]}>{lastMessage}</Text>
                  {timestamp?.date && <Text numberOfLines={1} style={styles.timestamp}>{timestamp.time}</Text>}
                </View>
              </View>
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          listQuery.isPending ? (
            <ActivityIndicator color={colors.primary} style={styles.emptyWrap} />
          ) : (
            <View style={styles.emptyWrap}>
              <View style={styles.emptyIcon}>
                <Feather name={searching ? 'search' : 'message-circle'} size={22} color={colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>{listQuery.isError ? 'Couldn’t load messages' : searching ? 'No matches' : 'No conversations yet'}</Text>
              {listQuery.isError ? (
                <Pressable accessibilityRole="button" onPress={() => { void listQuery.refetch(); }} hitSlop={8}>
                  <Text style={styles.retry}>Try again</Text>
                </Pressable>
              ) : (
                <Text style={styles.emptyBody}>{searching ? 'Try another name or keyword.' : 'Your messages will show up here.'}</Text>
              )}
            </View>
          )
        }
      />
    </ScreenContainer>
  );
}

const AVATAR_SIZE = 46;
const styles = StyleSheet.create({
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  title: {
    flexShrink: 1,
    color: colors.text,
    fontSize: 25,
    fontWeight: '700',
  },
  searchWrap: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    paddingVertical: spacing.sm,
  },
  brandText: {
    flexShrink: 1,
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  brandIntern: {
    color: colors.primary,
  },
  listContent: {
    paddingBottom: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 70,
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  rowPressed: {
    backgroundColor: colors.card,
  },
  mainCol: {
    flex: 1,
    minWidth: 0,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  name: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  previewRow: {
    marginTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  message: {
    flex: 1,
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  unreadText: { fontWeight: '700' },
  unreadPreview: { color: colors.text, fontWeight: '600' },
  timestamp: {
    maxWidth: '40%',
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'right',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg + AVATAR_SIZE + spacing.md,
    marginRight: spacing.lg,
    backgroundColor: colors.border,
  },
  emptyWrap: {
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    gap: spacing.xs,
    alignItems: 'center',
  },
  emptyIcon: {
    backgroundColor: '#E5EFDE',
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyBody: {
    color: colors.muted,
    fontSize: 14,
    textAlign: 'center',
  },
  retry: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '600',
  },
});
