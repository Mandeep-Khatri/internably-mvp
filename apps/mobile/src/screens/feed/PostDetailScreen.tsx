import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import React, { useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, Button, Input, PostCard, colors, radius, spacing, typography } from '@internably/ui/src';
import { api } from '@/api/client';
import { ResourcesApi } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import SharePostModal from '../shared/SharePostModal';
import ReportModal from '../shared/ReportModal';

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

type Comment = {
  id: string;
  content: string;
  author?: {
    username?: string | null;
    profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null;
  };
};

function postAuthorName(post?: PostDetail | null) {
  const first = post?.author?.profile?.firstName?.trim() ?? '';
  const last = post?.author?.profile?.lastName?.trim() ?? '';
  const full = `${first} ${last}`.trim();
  return full || 'Internably Member';
}

export default function PostDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = String(id);
  const [comment, setComment] = useState('');
  const [shareVisible, setShareVisible] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  const commentInputRef = useRef<TextInput>(null);
  const queryClient = useQueryClient();

  const postQuery = useQuery<PostDetail>({
    queryKey: ['post', postId],
    queryFn: () => ResourcesApi.postById(postId),
    enabled: Boolean(postId),
  });

  const post = postQuery.data;
  const meQuery = useQuery<{ id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });

  const commentsQuery = useQuery<Comment[]>({
    queryKey: ['post-comments', postId],
    queryFn: async () => (await api.get(`/posts/${postId}/comments`)).data,
    enabled: Boolean(postId),
  });

  const commentMutation = useMutation({
    mutationFn: async () => (await api.post(`/posts/${postId}/comments`, { content: comment.trim() })).data as Comment,
    onSuccess: async (createdComment) => {
      setComment('');
      queryClient.setQueryData<Comment[]>(['post-comments', postId], (current = []) => [
        ...current,
        createdComment,
      ]);
      queryClient.setQueryData<PostDetail>(['post', postId], (current) => current ? {
        ...current,
        _count: {
          ...current._count,
          comments: (current._count?.comments ?? 0) + 1,
        },
      } : current);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['post-comments', postId] }),
        queryClient.invalidateQueries({ queryKey: ['post', postId] }),
        queryClient.invalidateQueries({ queryKey: ['feed'] }),
      ]);
    },
    onError: () => Alert.alert('Unable to comment', 'Please try again.'),
  });

  const likeMutation = useMutation({
    mutationFn: async () => {
      if (post?.likedByMe) await api.delete(`/posts/${postId}/like`);
      else await api.post(`/posts/${postId}/like`);
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['post', postId] });
      const previous = queryClient.getQueryData<PostDetail>(['post', postId]);
      queryClient.setQueryData<PostDetail>(['post', postId], (current) => current ? {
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
    <ScreenContainer noPadding scroll={false}>
      <FlatList
        data={commentsQuery.data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ItemSeparatorComponent={() => <View style={styles.commentSeparator} />}
        ListHeaderComponent={
          <View>
            <Text style={styles.title}>Post</Text>
            {!post ? (
              <Text style={styles.loading}>{postQuery.isError ? 'Unable to load post.' : 'Loading post…'}</Text>
            ) : (
              <PostCard
                variant="feed"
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
                onComment={() => commentInputRef.current?.focus()}
                onShare={() => setShareVisible(true)}
                onReport={
                  meQuery.data?.id && post.author?.id && post.author.id !== meQuery.data.id
                    ? () => setReportVisible(true)
                    : undefined
                }
              />
            )}
            <View style={styles.composer}>
              <Text accessibilityRole="header" style={styles.commentsTitle}>Comments</Text>
              <Input
                ref={commentInputRef}
                accessibilityLabel="Write a comment"
                placeholder="Write a comment"
                placeholderTextColor={colors.muted}
                value={comment}
                onChangeText={setComment}
                style={styles.commentInput}
                multiline
              />
              <Button
                title={commentMutation.isPending ? 'Posting…' : 'Comment'}
                onPress={() => commentMutation.mutate()}
                disabled={!comment.trim() || commentMutation.isPending}
                style={styles.commentButton}
              />
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const profile = item.author?.profile;
          const name = [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(' ')
            || item.author?.username || 'Internably Member';
          return (
            <View style={styles.commentRow}>
              <Avatar name={name} uri={profile?.avatarUrl} size={34} />
              <View style={styles.commentCopy}>
                <Text style={styles.commentAuthor}>{name}</Text>
                <Text style={styles.commentText}>{item.content}</Text>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          commentsQuery.isLoading ? <Text style={styles.loading}>Loading comments…</Text> : <Text style={styles.loading}>No comments yet.</Text>
        }
      />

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
  content: {
    paddingBottom: spacing.xl,
  },
  commentsTitle: {
    color: colors.text,
    ...typography.sectionHeader,
    marginBottom: spacing.sm,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  commentInput: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    minHeight: 46,
    paddingVertical: spacing.sm,
    textAlignVertical: 'top',
  },
  commentButton: { alignSelf: 'flex-end', minHeight: 44, borderRadius: radius.pill },
  commentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  commentCopy: { flex: 1, minWidth: 0 },
  commentSeparator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginHorizontal: spacing.lg },
  commentAuthor: {
    color: colors.text,
    ...typography.secondary,
    fontWeight: '600',
    marginBottom: 2,
  },
  commentText: {
    color: colors.text,
    ...typography.secondary,
  },
});
