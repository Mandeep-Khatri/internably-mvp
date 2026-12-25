import { Feather } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, colors, radius, spacing, typography } from '@internably/ui/src';
import { api } from '@/api/client';
import { previewReaction, ReactionButton, useSetReaction, type ReactionSummary } from '../shared/Reactions';

export type CommentAuthor = {
  username?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    headline?: string | null;
    avatarUrl?: string | null;
  } | null;
};

type PostComment = Partial<ReactionSummary> & {
  id: string;
  content: string;
  createdAt?: string;
  author?: CommentAuthor | null;
};

type Props = {
  postId: string;
  author?: CommentAuthor;
  onClose: () => void;
};

function authorName(author?: CommentAuthor | null) {
  const profile = author?.profile;
  return [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(' ')
    || author?.username || 'Internably Member';
}

function commentDate(timestamp?: string) {
  if (!timestamp) return undefined;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return undefined;
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() !== today.getFullYear() && { year: 'numeric' }),
      });
}

function CommentReaction({ postId, comment }: { postId: string; comment: PostComment }) {
  const client = useQueryClient();
  const mutation = useSetReaction(`/posts/${postId}/comments/${comment.id}/reaction`, (summary) => {
    client.setQueryData<PostComment[]>(['post-comments', postId], (comments) =>
      comments?.map((item) => item.id === comment.id ? { ...item, ...summary } : item));
  });
  const summary = { myReaction: comment.myReaction ?? null, reactionCounts: comment.reactionCounts ?? {} };
  return (
    <ReactionButton
      summary={mutation.isPending ? previewReaction(summary, mutation.variables ?? null) : summary}
      busy={mutation.isPending}
      onSelect={mutation.mutate}
    />
  );
}

export default function CommentsSheet({ postId, author, onClose }: Props) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<FlatList<PostComment>>(null);
  const shouldScrollToComment = useRef(false);
  const queryClient = useQueryClient();
  const commentsKey = ['post-comments', postId];
  const endpoint = `/posts/${postId}/comments`;
  const comments = useQuery<PostComment[]>({
    queryKey: commentsKey,
    queryFn: async () => (await api.get(endpoint)).data,
  });

  const publish = useMutation({
    mutationFn: async (content: string) => (await api.post(endpoint, { content })).data as PostComment,
    onSuccess: async (createdComment) => {
      setDraft('');
      shouldScrollToComment.current = true;
      queryClient.setQueryData<PostComment[]>(commentsKey, (current = []) => (
        current.some((comment) => comment.id === createdComment.id) ? current : [...current, createdComment]
      ));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: commentsKey }),
        queryClient.invalidateQueries({ queryKey: ['post', postId] }),
        queryClient.invalidateQueries({ queryKey: ['feed'] }),
      ]);
    },
  });

  const content = draft.trim();
  const canPost = Boolean(content) && !publish.isPending;

  return (
    <Modal animationType="slide" transparent visible onRequestClose={onClose}>
      <SafeAreaProvider>
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <SafeAreaView style={styles.frame} edges={['top', 'left', 'right']}>
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
            <SafeAreaView style={styles.sheet} edges={['bottom']} accessibilityViewIsModal onAccessibilityEscape={onClose}>
              <View style={styles.handle} />
              <View style={styles.header}>
                <Text accessibilityRole="header" style={styles.title}>Comments</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close comments" onPress={onClose} style={styles.close}>
                  <Feather name="x" size={22} color={colors.text} />
                </Pressable>
              </View>

              <FlatList
                ref={listRef}
                data={comments.data ?? []}
                keyExtractor={(item) => item.id}
                style={styles.list}
                contentContainerStyle={styles.listContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                onContentSizeChange={() => {
                  if (!shouldScrollToComment.current) return;
                  shouldScrollToComment.current = false;
                  listRef.current?.scrollToEnd({ animated: true });
                }}
                ItemSeparatorComponent={() => <View style={styles.separator} />}
                renderItem={({ item }) => {
                  const name = authorName(item.author);
                  const profile = item.author?.profile;
                  const date = commentDate(item.createdAt);
                  return (
                    <View style={styles.comment}>
                      <Avatar name={name} uri={profile?.avatarUrl} size={36} />
                      <View style={styles.commentCopy}>
                        <View style={styles.commentMeta}>
                          <Text style={styles.author}>{name}</Text>
                          {!!date && <Text style={styles.date}>{date}</Text>}
                        </View>
                        {!!profile?.headline && <Text numberOfLines={1} style={styles.headline}>{profile.headline}</Text>}
                        <Text style={styles.commentText}>{item.content}</Text>
                        <CommentReaction postId={postId} comment={item} />
                      </View>
                    </View>
                  );
                }}
                ListEmptyComponent={
                  <View style={styles.empty}>
                    {comments.isLoading ? (
                      <ActivityIndicator accessibilityLabel="Loading comments" color={colors.primary} />
                    ) : comments.isError ? (
                      <>
                        <Text style={styles.emptyTitle}>Couldn’t load comments</Text>
                        <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void comments.refetch()}>
                          <Text style={styles.retryText}>Try again</Text>
                        </Pressable>
                      </>
                    ) : (
                      <>
                        <Text style={styles.emptyTitle}>No comments yet</Text>
                        <Text style={styles.emptyText}>Start the conversation below.</Text>
                      </>
                    )}
                  </View>
                }
              />

              <View style={styles.composer}>
                {publish.isError && (
                  <Text accessibilityRole="alert" style={styles.error}>Couldn’t post your comment. Please try again.</Text>
                )}
                <View style={styles.composerRow}>
                  <Avatar name={author ? authorName(author) : 'Your profile'} uri={author?.profile?.avatarUrl} size={34} />
                  <TextInput
                    accessibilityLabel="Add a comment"
                    placeholder="Add a comment…"
                    placeholderTextColor={colors.muted}
                    style={styles.input}
                    value={draft}
                    onChangeText={setDraft}
                    editable={!publish.isPending}
                    multiline
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Post comment"
                    accessibilityState={{ disabled: !canPost, busy: publish.isPending }}
                    disabled={!canPost}
                    onPress={() => { if (canPost) publish.mutate(content); }}
                    style={({ pressed }) => [styles.submit, !canPost && styles.submitDisabled, pressed && styles.submitPressed]}
                  >
                    {publish.isPending ? (
                      <ActivityIndicator size="small" color={colors.muted} />
                    ) : (
                      <Text style={[styles.submitText, !canPost && styles.submitTextDisabled]}>Post</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            </SafeAreaView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(22, 24, 19, 0.32)' },
  frame: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    height: '92%',
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    overflow: 'hidden',
  },
  handle: { width: 36, height: 4, borderRadius: radius.pill, backgroundColor: '#C5BDB0', alignSelf: 'center', marginTop: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  title: { ...typography.sectionHeader, color: colors.text },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1 },
  listContent: { flexGrow: 1, paddingVertical: spacing.xs },
  comment: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  commentCopy: { flex: 1, minWidth: 0 },
  commentMeta: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  author: { ...typography.secondary, color: colors.text, fontWeight: '700', flexShrink: 1 },
  date: { ...typography.caption, color: colors.muted },
  headline: { ...typography.caption, color: colors.muted },
  commentText: { ...typography.body, color: colors.text, marginTop: spacing.xs },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: spacing.lg, backgroundColor: colors.border },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xs, padding: spacing.lg },
  emptyTitle: { ...typography.body, fontWeight: '600', color: colors.text, textAlign: 'center' },
  emptyText: { ...typography.secondary, color: colors.muted, textAlign: 'center' },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md },
  retryText: { ...typography.secondary, color: colors.primary, fontWeight: '700' },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, padding: spacing.sm },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  input: {
    ...typography.secondary,
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    color: colors.text,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#C5BDB0',
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  submit: {
    minHeight: 44,
    minWidth: 58,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DDF0DF',
    paddingHorizontal: spacing.sm,
  },
  submitPressed: { opacity: 0.8 },
  submitDisabled: { backgroundColor: '#EBE8DF' },
  submitText: { ...typography.secondary, fontWeight: '700', color: '#116526' },
  submitTextDisabled: { color: colors.muted },
  error: { ...typography.caption, color: '#B42318', marginBottom: spacing.xs },
});
