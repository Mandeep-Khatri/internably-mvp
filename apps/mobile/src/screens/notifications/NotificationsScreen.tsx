import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { isAxiosError } from 'axios';
import { router, useNavigation } from 'expo-router';
import React, { useRef } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { ResourcesApi } from '@/api/resources';
import { inAppNotificationDestination, notificationActorProfile } from '@/lib/in-app-notification-route';
import ScreenContainer from '../shared/ScreenContainer';

type NotificationItem = {
  id: string;
  type?: string;
  entityId?: string | null;
  actorId?: string | null;
  title?: string;
  body?: string;
  isRead?: boolean;
  createdAt?: string;
  actor?: {
    username?: string | null;
    profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null;
  } | null;
};

function timestamp(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const activities: Partial<Record<string, { action: string; icon: React.ComponentProps<typeof Feather>['name'] }>> = {
  MESSAGE: { action: 'sent you a message.', icon: 'message-circle' },
  CONNECTION_REQUEST: { action: 'sent you a connection request.', icon: 'user-plus' },
  CONNECTION_REQUEST_REMINDER: { action: 'has a pending connection request for you.', icon: 'clock' },
  CONNECTION_ACCEPTED: { action: 'accepted your connection request.', icon: 'user-check' },
  POST_LIKE: { action: 'liked your post.', icon: 'heart' },
  POST_COMMENT: { action: 'commented on your post.', icon: 'message-square' },
  POST_MENTION: { action: 'mentioned you in a post.', icon: 'at-sign' },
  GROUP_UPDATE: { action: 'posted a group update.', icon: 'users' },
};

function describeNotification(item: NotificationItem) {
  const profile = item.actor?.profile;
  const name = [profile?.firstName, profile?.lastName].map((part) => part?.trim()).filter(Boolean).join(' ')
    || item.actor?.username?.trim();
  const activity = activities[item.type ?? ''];
  const sharedPost = item.type === 'MESSAGE' && item.title === 'New shared post';
  const action = sharedPost ? 'shared a post with you.' : activity?.action;
  return {
    name,
    avatarUrl: profile?.avatarUrl,
    icon: activity?.icon ?? 'bell',
    title: name && action ? name + ' ' + action : item.title || 'Update',
    action: name ? action : undefined,
    preview: name && action && (item.type !== 'MESSAGE' || sharedPost) ? undefined : item.body,
  };
}

export default function NotificationsScreen() {
  const navigation = useNavigation();
  const latestTap = useRef(0);
  const queryClient = useQueryClient();
  const query = useQuery<NotificationItem[]>({ queryKey: ['notifications'], queryFn: ResourcesApi.notifications });

  const markRead = useMutation({
    mutationFn: async (id: string) => api.patch('/notifications/' + id + '/read'),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  async function openNotification(item: NotificationItem, destination: ReturnType<typeof inAppNotificationDestination>) {
    const tap = ++latestTap.current;
    const opensChat = item.type === 'MESSAGE' && destination;
    if (!item.isRead && !opensChat) markRead.mutate(item.id);
    if (!destination) return;

    const isCurrentTap = () => tap === latestTap.current && navigation.isFocused();
    if (destination.postId) {
      const postId = destination.postId;
      try {
        const post = await queryClient.fetchQuery({
          queryKey: ['post', postId],
          queryFn: () => ResourcesApi.postById(postId),
          staleTime: 0,
          retry: false,
        });
        if (!post) {
          if (isCurrentTap()) Alert.alert('This post is no longer available.');
          return;
        }
      } catch (error) {
        if (isCurrentTap()) {
          const status = isAxiosError(error) ? error.response?.status : undefined;
          Alert.alert(status === 403 || status === 404 ? 'This post is no longer available.' : 'Unable to load post. Try again.');
        }
        return;
      }
    }

    if (isCurrentTap()) router.push(destination.href);
  }

  return (
    <ScreenContainer scroll={false}>
      <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
      <FlatList
        data={query.data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const { name, avatarUrl, icon, title, action, preview } = describeNotification(item);
          const date = timestamp(item.createdAt);
          const destination = inAppNotificationDestination(item);
          const profile = notificationActorProfile(item.actorId);
          const avatar = name ? <Avatar name={name} uri={avatarUrl} size={42} /> : (
            <View style={styles.iconWrap}>
              <Feather name={icon} color={colors.primary} size={19} />
            </View>
          );
          const rowContent = (
            <>
              {!profile && avatar}
              <View style={styles.copy}>
                <Text style={styles.activity} numberOfLines={2}>
                  {action
                    ? <><Text style={styles.actorName}>{name}</Text>{' ' + action}</>
                    : <Text style={styles.actorName}>{title}</Text>}
                </Text>
                {!!preview && <Text style={styles.preview} numberOfLines={2}>{preview}</Text>}
              </View>
              {(date || !item.isRead) ? (
                <View style={styles.meta}>
                  {!!date && <Text style={styles.date} numberOfLines={1}>{date}</Text>}
                  {!item.isRead && <View style={styles.dot} />}
                </View>
              ) : null}
            </>
          );

          const activityStyle = [styles.activityArea, !profile && styles.activityWithAvatar];
          return (
            <View style={[styles.row, !item.isRead && styles.unreadRow]}>
              {profile && (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={name ? `Open ${name}’s profile` : 'Open profile'}
                  onPress={() => {
                    latestTap.current += 1;
                    router.push(profile);
                  }}
                  style={({ pressed }) => [styles.avatarArea, pressed && styles.pressedRow]}
                >
                  {avatar}
                </Pressable>
              )}
              {item.isRead && !destination ? <View style={activityStyle}>{rowContent}</View> : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[!item.isRead && 'Unread', title, preview, date].filter(Boolean).join(', ')}
                  accessibilityHint={destination ? 'Opens the related activity' : 'Marks this notification as read'}
                  onPress={() => void openNotification(item, destination)}
                  style={({ pressed }) => [...activityStyle, pressed && styles.pressedRow]}
                >
                  {rowContent}
                </Pressable>
              )}
            </View>
          );
        }}
        ListEmptyComponent={
          query.isPending ? <ActivityIndicator color={colors.primary} style={styles.emptyWrap} /> : (
            <View style={styles.emptyWrap}>
              <Text style={styles.preview}>{query.isError ? 'Couldn’t load notifications.' : 'You’re all caught up.'}</Text>
              {query.isError && (
                <Pressable accessibilityRole="button" onPress={() => { void query.refetch(); }} hitSlop={8}>
                  <Text style={styles.retry}>Try again</Text>
                </Pressable>
              )}
            </View>
          )
        }
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  list: { paddingBottom: spacing.lg },
  row: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
  },
  unreadRow: { backgroundColor: '#ECF3E7', borderColor: '#DAE5D4' },
  pressedRow: { opacity: 0.75 },
  avatarArea: { paddingHorizontal: spacing.sm, paddingVertical: 12 },
  activityArea: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingRight: spacing.sm,
    paddingVertical: 12,
  },
  activityWithAvatar: { paddingLeft: spacing.sm },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#E4EDDE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, minWidth: 0 },
  activity: { color: colors.text, fontSize: 15, lineHeight: 21 },
  actorName: { fontWeight: '700' },
  preview: { color: colors.muted, fontSize: 14, lineHeight: 19, marginTop: 2 },
  meta: { alignItems: 'flex-end', maxWidth: '25%', paddingTop: 2, gap: spacing.xs },
  date: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  dot: { backgroundColor: colors.primary, width: 7, height: 7, borderRadius: 4 },
  emptyWrap: { paddingVertical: 40, alignItems: 'center' },
  retry: { color: colors.primary, fontSize: 14, fontWeight: '600', marginTop: spacing.sm },
});
