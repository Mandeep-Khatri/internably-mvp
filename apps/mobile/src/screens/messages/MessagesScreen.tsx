import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, FlatList, Keyboard, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { ResourcesApi, type ConversationSummary as Conversation } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import ProfileAvatarLink from '../shared/ProfileAvatarLink';
import ChatGroupAvatar from './ChatGroupAvatar';
import { groupChatName, messageRequestsKey, studentName } from './messaging-display';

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
  const date = conversation.messages?.[0]?.createdAt ?? conversation.updatedAt ?? conversation.createdAt;
  return (date && Date.parse(date)) || 0;
}

function conversationPeer(c: Conversation, meId?: string) {
  return c.members?.find((member) => member.user?.id !== meId)?.user ?? c.members?.[0]?.user;
}

function conversationName(c: Conversation, meId?: string) {
  if (c.kind === 'GROUP') return groupChatName(c, meId);
  const peer = conversationPeer(c, meId);
  return peer ? studentName(peer) : `Conversation ${c.id.slice(0, 6)}`;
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
  const requests = useQuery({ queryKey: messageRequestsKey, queryFn: ResourcesApi.messageRequests });
  const requestCount = requests.data?.length ?? 0;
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
        requests.refetch({ cancelRefetch: false }),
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
          <Pressable accessibilityRole="button" accessibilityLabel="New message" style={styles.compose}
            onPress={() => { Keyboard.dismiss(); router.push('/messages/new'); }}>
            <Feather name="edit" size={22} color={colors.primary} />
          </Pressable>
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
        keyboardDismissMode="on-drag"
        alwaysBounceVertical
        ListHeaderComponent={(
          <Pressable accessibilityRole="button" accessibilityLabel={requestCount ? `Requests, ${requestCount} pending` : 'Requests'}
            onPress={() => { Keyboard.dismiss(); router.push('/messages/requests'); }} style={styles.requestsRow}>
            <Text style={styles.requestsTitle}>Requests</Text>
            {requestCount > 0 && <Text style={styles.requestCount}>{requestCount}</Text>}
            <Feather name="chevron-right" size={18} color={colors.primary} />
          </Pressable>
        )}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refreshInbox} tintColor={colors.primary} colors={[colors.primary]} />
        }
        renderItem={({ item }) => {
          const isGroup = item.kind === 'GROUP';
          const name = conversationName(item, meId);
          const peer = isGroup ? undefined : conversationPeer(item, meId);
          const profileId = meId && peer?.id !== meId ? peer?.id : undefined;
          const avatarUrl = peer?.profile?.avatarUrl;
          const openChat = () => {
            Keyboard.dismiss();
            router.push({ pathname: '/messages/[id]', params: { id: item.id } });
          };
          const latest = item.messages?.[0];
          const preview = latest?.type === 'PHOTO'
            ? (latest.content ? `Photo · ${latest.content}` : 'Photo')
            : latest?.content ?? (item.kind === 'GROUP' && (item.members?.length ?? 0) < 2 ? 'Waiting for members to join' : 'Start a conversation');
          const lastMessage = item.kind === 'GROUP' && latest?.sender
            ? `${latest.sender.id === meId ? 'You' : studentName(latest.sender)}: ${preview}` : preview;
          const timestamp = formatMessageTimestamp(latest?.createdAt);
          const label = [name, item.muted && 'Notifications muted', item.hasUnread && 'Unread conversation', lastMessage, timestamp?.date, timestamp?.time]
            .filter(Boolean)
            .join(', ');
          return (
            <View style={styles.row}>
              {profileId ? (
                <ProfileAvatarLink userId={profileId} name={name} uri={avatarUrl} size={AVATAR_SIZE} />
              ) : (
                <Pressable accessibilityRole="link" accessibilityLabel={isGroup ? `Open group info for ${name}` : label}
                  onPress={isGroup ? () => {
                    Keyboard.dismiss();
                    router.push({ pathname: '/messages/group-info/[id]', params: { id: item.id } });
                  } : openChat}>
                  {isGroup ? <ChatGroupAvatar id={item.id} viewerId={meId} photoId={item.photoId} size={AVATAR_SIZE} /> : (
                    <Avatar name={name} uri={avatarUrl} size={AVATAR_SIZE} />
                  )}
                </Pressable>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={openChat}
                style={({ pressed }) => [styles.mainCol, pressed && styles.rowPressed]}>
                <View style={styles.rowTop}>
                  <View style={styles.nameRow}>
                    <Text numberOfLines={1} style={[styles.name, item.hasUnread && styles.unreadText]}>{name}</Text>
                    {!!item.muted && <Feather name="bell-off" size={13} color={colors.muted} />}
                  </View>
                  {timestamp && <Text numberOfLines={1} style={styles.timestamp}>{timestamp.date ?? timestamp.time}</Text>}
                </View>
                <View style={styles.previewRow}>
                  <Text numberOfLines={1} style={[styles.message, item.hasUnread && styles.unreadPreview]}>{lastMessage}</Text>
                  {timestamp?.date && <Text numberOfLines={1} style={styles.timestamp}>{timestamp.time}</Text>}
                </View>
              </Pressable>
            </View>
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
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    flexGrow: 1,
    flexShrink: 1,
    color: colors.text,
    fontSize: 25,
    fontWeight: '700',
  },
  compose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  requestsRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  requestsTitle: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '700' },
  requestCount: { color: colors.primary, fontWeight: '700' },
  nameRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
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
    flexGrow: 1,
    paddingBottom: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 70,
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  rowPressed: {
    backgroundColor: colors.card,
  },
  mainCol: {
    flex: 1,
    minWidth: 0,
    minHeight: 70,
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  name: {
    flexShrink: 1,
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
