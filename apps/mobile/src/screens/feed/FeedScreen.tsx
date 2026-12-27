import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useScrollToTop } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { PostCard, colors, spacing } from '@internably/ui/src';
import { ResourcesApi, type ProfilePeer } from '@/api/resources';
import { type ProfileSetupAccount } from '../auth/profile-setup';
import { PROFILE_SETUP_QUERY_KEY } from '../auth/useProfileSetup';
import ScreenContainer from '../shared/ScreenContainer';
import PostReactionControl from './PostReactionControl';
import type { ReactionSummary } from '../shared/Reactions';
import FeedTopBar from '../shared/FeedTopBar';
import PeerSearchResults from '../shared/PeerSearchResults';
import SharePostModal from '../shared/SharePostModal';
import ReportModal, { ReportTarget } from '../shared/ReportModal';
import CommentsSheet from './CommentsSheet';
import CreatePostModal from './CreatePostModal';
import { usePostActions } from './usePostActions';

type FeedPost = {
  id: string;
  content: string;
  createdAt?: string;
  imageUrl?: string | null;
  likedByMe?: boolean;
  myReaction?: ReactionSummary['myReaction'];
  reactionCounts?: ReactionSummary['reactionCounts'];
  author?: {
    id?: string;
    profile?: {
      firstName?: string | null;
      lastName?: string | null;
      headline?: string | null;
      school?: { name?: string | null } | null;
      avatarUrl?: string | null;
    };
  };
  _count?: { likes?: number; comments?: number };
};

type NotificationItem = {
  isRead?: boolean;
};

function formatTime(ts?: string) {
  if (!ts) return 'now';
  const date = new Date(ts);
  const diff = Math.max(0, Date.now() - date.getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function postAuthorName(post: FeedPost) {
  const first = post.author?.profile?.firstName?.trim() ?? '';
  const last = post.author?.profile?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  return full || 'Internably Member';
}

function postSubtitle(post: FeedPost) {
  return post.author?.profile?.headline ?? `${post.author?.profile?.school?.name ?? 'Student'} Network`;
}

export default function FeedScreen() {
  const [composerVisible, setComposerVisible] = useState(false);
  const [commentsPostId, setCommentsPostId] = useState<string | null>(null);
  const [postToShare, setPostToShare] = useState<FeedPost | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const refreshInProgress = useRef(false);
  const feedList = useRef<FlatList<FeedPost>>(null);
  const queryClient = useQueryClient();
  const topBarHeight = 76;
  const trimmedSearch = search.trim();
  const searching = trimmedSearch.length > 0;

  const { data: feed, refetch: refetchFeed } = useQuery<FeedPost[]>({
    queryKey: ['feed'],
    queryFn: ResourcesApi.feed,
  });
  const refreshFeed = useCallback(async () => {
    if (refreshInProgress.current) return;
    refreshInProgress.current = true;
    setRefreshing(true);
    try {
      await refetchFeed({ cancelRefetch: false });
    } finally {
      refreshInProgress.current = false;
      setRefreshing(false);
    }
  }, [refetchFeed]);
  const homeTabAction = useMemo(() => ({
    current: {
      scrollToTop() {
        Keyboard.dismiss();
        setSearch('');
        feedList.current?.scrollToOffset({ offset: 0, animated: false });
        void refreshFeed();
      },
    },
  }), [refreshFeed]);
  useScrollToTop(homeTabAction);

  const notificationsQuery = useQuery<NotificationItem[]>({
    queryKey: ['notifications'],
    queryFn: ResourcesApi.notifications,
  });
  const meQuery = useQuery<ProfilePeer>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const viewerId = meQuery.data?.id ??
    queryClient.getQueryData<ProfileSetupAccount>(PROFILE_SETUP_QUERY_KEY)?.id;
  const posts = usePostActions(meQuery.data?.id);
  const unreadCount = useMemo(
    () => (notificationsQuery.data ?? []).filter((item) => !item.isRead).length,
    [notificationsQuery.data],
  );

  return (
    <ScreenContainer noPadding scroll={false}>
      <FeedTopBar
        searchValue={search}
        onSearchChange={setSearch}
        onPressCreate={() => setComposerVisible(true)}
        onPressNotifications={() => router.push('/(tabs)/notifications')}
        notificationCount={unreadCount}
      />

      {searching ? (
        <PeerSearchResults term={trimmedSearch} topPadding={topBarHeight + spacing.md} />
      ) : (
        <FlatList
          ref={feedList}
          data={feed ?? []}
          key="feed"
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingTop: topBarHeight + spacing.md }]}
          ItemSeparatorComponent={() => <View style={styles.postSeparator} />}
          alwaysBounceVertical
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refreshFeed}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressViewOffset={topBarHeight}
            />
          }
          renderItem={({ item }) => {
            const authorId = item.author?.id;

            function openAuthor() {
              if (authorId === viewerId) {
                router.navigate('/(tabs)/profile');
              } else {
                router.push(`/profile/${authorId}`);
              }
            }

            return (
              <PostCard
                variant="feed"
                authorName={postAuthorName(item)}
                subtitle={postSubtitle(item)}
                timestamp={formatTime(item.createdAt)}
                avatarUrl={item.author?.profile?.avatarUrl ?? null}
                content={item.content}
                imageUrl={item.imageUrl ?? null}
                reactionControl={<PostReactionControl post={item} />}
                comments={item._count?.comments ?? 0}
                onComment={() => setCommentsPostId(item.id)}
                onShare={() => setPostToShare(item)}
                {...posts.actionsFor(item, () => setReportTarget({
                  type: 'post',
                  id: item.id,
                  label: `${postAuthorName(item)}'s post`,
                }))}
                onPressAuthor={authorId ? openAuthor : undefined}
                onPressPost={() => router.push(`/posts/${item.id}`)}
              />
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>No posts yet</Text>
              <Text style={styles.emptyBody}>Create the first thought in your network.</Text>
            </View>
          }
        />
      )}

      {!searching && (
        <Pressable accessibilityRole="button" accessibilityLabel="Create post" onPress={() => setComposerVisible(true)} style={styles.fab}>
          <Text style={styles.fabText}>+</Text>
        </Pressable>
      )}

      <CreatePostModal visible={composerVisible} author={meQuery.data} onClose={() => setComposerVisible(false)} />
      {posts.editingPost && (
        <CreatePostModal key={posts.editingPost.id} visible author={meQuery.data} editPost={posts.editingPost} onClose={posts.closeEditor} />
      )}

      {commentsPostId && (
        <CommentsSheet key={commentsPostId} postId={commentsPostId} author={meQuery.data} onClose={() => setCommentsPostId(null)} />
      )}

      <SharePostModal
        visible={Boolean(postToShare)}
        post={postToShare}
        onClose={() => setPostToShare(null)}
      />
      <ReportModal
        visible={Boolean(reportTarget)}
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 120,
  },
  postSeparator: {
    height: 4,
    backgroundColor: '#EBE8DF',
  },
  emptyWrap: {
    paddingTop: 60,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
  },
  emptyBody: {
    color: colors.muted,
    marginTop: 6,
    fontSize: 15,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 90,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabText: {
    color: '#FFFFFF',
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '500',
  },
});
