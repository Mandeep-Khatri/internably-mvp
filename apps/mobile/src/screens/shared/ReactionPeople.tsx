import { Feather } from '@expo/vector-icons';
import { colors, radius, spacing } from '@internably/ui/src';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/api/client';
import type { ProfilePeer } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';
import ProfileAvatarLink from './ProfileAvatarLink';
import { REACTIONS, type ReactionKind } from './Reactions';

type PersonReaction = { kind: ReactionKind; user: ProfilePeer };
type ReactionPage = { items: PersonReaction[]; nextCursor: string | null };
type ReactionTarget =
  | { type: 'message'; conversationId: string; messageId: string }
  | { type: 'post'; postId: string }
  | { type: 'comment'; postId: string; commentId: string };

type Props = {
  target: ReactionTarget;
  viewerId?: string | null;
  onClose: () => void;
  onOpenProfile?: (id: string) => void;
};

function reactionResource(target: ReactionTarget) {
  if (target.type === 'message') {
    return {
      endpoint: `/conversations/${encodeURIComponent(target.conversationId)}/messages/${encodeURIComponent(target.messageId)}/reactions`,
      key: ['message-reactions', target.conversationId, target.messageId],
    };
  }
  const post = `/posts/${encodeURIComponent(target.postId)}`;
  if (target.type === 'comment') {
    return {
      endpoint: `${post}/comments/${encodeURIComponent(target.commentId)}/reactions`,
      key: ['comment-reactions', target.postId, target.commentId],
    };
  }
  return { endpoint: `${post}/reactions`, key: ['post-reactions', target.postId] };
}

function reactionName(person: ProfilePeer) {
  return profileDisplayName(person.profile, person.username) || 'Student';
}

export function ReactionPeopleOverlay({ target, viewerId, onClose, onOpenProfile }: Props) {
  const { endpoint, key } = reactionResource(target);
  const reactions = useInfiniteQuery({
    queryKey: [...key, viewerId],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): Promise<ReactionPage> => {
      if (target.type === 'message') {
        const { data } = await api.get<PersonReaction[]>(endpoint, { signal });
        return { items: [...data].sort((a, b) => reactionName(a.user).localeCompare(reactionName(b.user))), nextCursor: null };
      }
      return (await api.get<ReactionPage>(endpoint, { signal, params: { after: pageParam } })).data;
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    gcTime: 0,
    retry: false,
  });
  const items = reactions.isError && !reactions.isFetchNextPageError ? [] : reactions.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <View style={[StyleSheet.absoluteFill, styles.overlay]}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={styles.card} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>Reactions</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close reactions" onPress={onClose} style={styles.close}>
            <Feather name="x" color={colors.text} size={21} />
          </Pressable>
        </View>
        <FlatList
          data={items}
          keyExtractor={({ user }) => user.id}
          renderItem={({ item: { kind, user } }) => {
            const name = reactionName(user);
            return (
              <View style={styles.row}>
                <ProfileAvatarLink
                  userId={user.id}
                  name={name}
                  uri={user.profile?.avatarUrl}
                  size={36}
                  onOpenProfile={onOpenProfile}
                  onBeforeOpen={onOpenProfile ? undefined : onClose}
                />
                <Text style={styles.name} numberOfLines={1}>{user.id === viewerId ? 'You' : name}</Text>
                <Text style={styles.emoji} accessibilityLabel={REACTIONS[kind].label}>{REACTIONS[kind].emoji}</Text>
              </View>
            );
          }}
          ListEmptyComponent={reactions.isPending ? (
            <ActivityIndicator accessibilityLabel="Loading reactions" color={colors.primary} style={styles.empty} />
          ) : reactions.isError ? (
            <Pressable accessibilityRole="button" style={styles.empty} onPress={() => { void reactions.refetch(); }}>
              <Text style={styles.retry}>Couldn’t load reactions. Try again.</Text>
            </Pressable>
          ) : <Text style={[styles.empty, styles.muted]}>No reactions yet.</Text>}
          ListFooterComponent={items.length > 0 && reactions.hasNextPage ? (
            <Pressable accessibilityRole="button" disabled={reactions.isFetching} style={styles.empty}
              onPress={() => { void reactions.fetchNextPage(); }}>
              <Text style={styles.retry}>{reactions.isFetchingNextPage ? 'Loading…'
                : reactions.isFetchNextPageError ? 'Couldn’t load more. Try again.' : 'Show more'}</Text>
            </Pressable>
          ) : null}
        />
      </View>
    </View>
  );
}

export function ReactionPeopleModal(props: Props) {
  return (
    <Modal transparent animationType="fade" onRequestClose={props.onClose}>
      <View style={styles.modalRoot}>
        <ReactionPeopleOverlay {...props} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1 },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#00000055', padding: spacing.lg },
  card: { width: '100%', maxWidth: 420, maxHeight: '75%', padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.card },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  close: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { flex: 1, color: colors.text, fontSize: 15 },
  emoji: { fontSize: 20 },
  empty: { paddingVertical: spacing.md },
  muted: { color: colors.muted },
  retry: { color: colors.primary, fontWeight: '600' },
});
