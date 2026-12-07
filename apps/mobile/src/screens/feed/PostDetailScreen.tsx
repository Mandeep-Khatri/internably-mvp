import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { PostCard, colors, spacing, typography } from '@internably/ui/src';
import { api } from '@/api/client';
import { ResourcesApi } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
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
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = id ?? '';
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  const queryClient = useQueryClient();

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

  const likeMutation = useMutation({
    mutationFn: async () => {
      if (post?.likedByMe) await api.delete(`/posts/${postId}/like`);
      else await api.post(`/posts/${postId}/like`);
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['post', postId] });
      const previous = queryClient.getQueryData<PostDetail | null>(['post', postId]);
      queryClient.setQueryData<PostDetail | null>(['post', postId], (current) => current ? {
        ...current,
        likedByMe: !current.likedByMe,
        _count: {
          ...current._count,
          likes: Math.max(0, (current._count?.likes ?? 0) + (current.likedByMe ? -1 : 1)),
        },
      } : current);
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(['post', postId], context.previous);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['post', postId] }),
        queryClient.invalidateQueries({ queryKey: ['feed'] }),
      ]);
    },
  });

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
          likes={post._count?.likes ?? 0}
          comments={post._count?.comments ?? 0}
          liked={Boolean(post.likedByMe)}
          likeDisabled={likeMutation.isPending}
          onLike={() => likeMutation.mutate()}
          onComment={() => setCommentsVisible(true)}
          onShare={() => setShareVisible(true)}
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
