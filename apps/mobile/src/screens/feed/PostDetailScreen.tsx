import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { PostCard, colors, spacing, typography } from '@internably/ui/src';
import { ResourcesApi } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import PostReactionControl from './PostReactionControl';
import type { ReactionSummary } from '../shared/Reactions';
import SharePostModal from '../shared/SharePostModal';
import ReportModal from '../shared/ReportModal';
import CommentsSheet, { type CommentAuthor } from './CommentsSheet';
import CreatePostModal from './CreatePostModal';
import { usePostActions } from './usePostActions';

type PostDetail = {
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
      avatarUrl?: string | null;
    };
  };
  _count?: { likes?: number; comments?: number };
};

function postAuthorName(post?: PostDetail | null) {
  const first = post?.author?.profile?.firstName?.trim() ?? '';
  const last = post?.author?.profile?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  return full || 'Internably Member';
}

export default function PostDetailScreen() {
  const { id, comments } = useLocalSearchParams<{ id: string; comments?: string }>();
  const postId = id ?? '';
  const [commentsVisible, setCommentsVisible] = useState(comments === '1');
  const [shareVisible, setShareVisible] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);

  const postQuery = useQuery<PostDetail | null>({
    queryKey: ['post', postId],
    queryFn: () => ResourcesApi.postById(postId),
    enabled: Boolean(postId),
  });

  const post = postQuery.data;
  const meQuery = useQuery<CommentAuthor & { id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const posts = usePostActions(meQuery.data?.id);
  const authorId = post?.author?.id;

  return (
    <ScreenContainer noPadding>
      <Text accessibilityRole="header" style={styles.title}>Post</Text>
      {!post ? (
        <Text style={styles.loading}>
          {postQuery.isLoading ? 'Loading post…' : postQuery.isError ? 'Unable to load post.' : 'This post is no longer available.'}
        </Text>
      ) : (
        <PostCard
          variant="feed"
          photoDisplay="full"
          authorName={postAuthorName(post)}
          subtitle={post.author?.profile?.headline ?? 'Internably member'}
          timestamp={post.createdAt ? new Date(post.createdAt).toLocaleDateString() : undefined}
          avatarUrl={post.author?.profile?.avatarUrl ?? null}
          content={post.content}
          imageUrl={post.imageUrl ?? null}
          reactionControl={<PostReactionControl post={post} />}
          comments={post._count?.comments ?? 0}
          onComment={() => setCommentsVisible(true)}
          onShare={() => setShareVisible(true)}
          onPressAuthor={authorId ? () => {
            if (authorId === meQuery.data?.id) router.navigate('/(tabs)/profile');
            else router.push({ pathname: '/profile/[id]', params: { id: authorId } });
          } : undefined}
          {...posts.actionsFor(post, () => setReportVisible(true))}
        />
      )}

      {posts.editingPost && (
        <CreatePostModal key={posts.editingPost.id} visible author={meQuery.data} editPost={posts.editingPost} onClose={posts.closeEditor} />
      )}
      {commentsVisible && post && (
        <CommentsSheet key={post.id} postId={post.id} author={meQuery.data} onClose={() => setCommentsVisible(false)} />
      )}

      <SharePostModal
        visible={shareVisible}
        post={post ?? null}
        onClose={() => setShareVisible(false)}
      />
      <ReportModal
        visible={reportVisible}
        target={
          post
            ? {
                type: 'post',
                id: post.id,
                label: `${postAuthorName(post)}'s post`,
              }
            : null
        }
        onClose={() => setReportVisible(false)}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    ...typography.sectionHeader,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  loading: {
    color: colors.muted,
    ...typography.secondary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
});
