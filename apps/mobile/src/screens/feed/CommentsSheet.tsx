import { Feather } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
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
import { ReactionPeopleOverlay } from '../shared/ReactionPeople';
import {
  previewReaction, ReactionButton, ReactionOverlay, useSetReaction,
  type ReactionKind, type ReactionPickerAnchor, type ReactionSummary,
} from '../shared/Reactions';

export type CommentAuthor = {
  id?: string | null;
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

type SelectReaction = (kind: ReactionKind | null) => void;
type CommentReactionPicker = {
  commentId: string;
  anchor: ReactionPickerAnchor;
  viewport: { width: number; height: number };
  onSelect: SelectReaction;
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

function CommentReaction({
  postId, comment, expanded, onOpenPicker, onOpenReactions,
}: {
  postId: string;
  comment: PostComment;
  expanded: boolean;
  onOpenPicker: (trigger: View, onSelect: SelectReaction) => void;
  onOpenReactions: () => void;
}) {
  const client = useQueryClient();
  const mutation = useSetReaction(`/posts/${postId}/comments/${comment.id}/reaction`, (summary) => {
    client.setQueryData<PostComment[]>(['post-comments', postId], (comments) =>
      comments?.map((item) => item.id === comment.id ? { ...item, ...summary } : item));
    void client.invalidateQueries({ queryKey: ['comment-reactions', postId, comment.id] });
  });
  const summary = { myReaction: comment.myReaction ?? null, reactionCounts: comment.reactionCounts ?? {} };
  return (
    <ReactionButton
      summary={mutation.isPending ? previewReaction(summary, mutation.variables ?? null) : summary}
      busy={mutation.isPending}
      expanded={expanded}
      onSelect={mutation.mutate}
      onOpenPicker={(trigger) => onOpenPicker(trigger, mutation.mutate)}
      onOpenReactions={onOpenReactions}
    />
  );
}

export default function CommentsSheet({ postId, author, onClose }: Props) {
  const [draft, setDraft] = useState('');
  const [visible, setVisible] = useState(true);
  const pendingProfile = useRef<string | null>(null);
  const [reactionPicker, setReactionPicker] = useState<CommentReactionPicker>();
  const [reactionPeopleCommentId, setReactionPeopleCommentId] = useState<string>();
  const reactionRoot = useRef<View>(null);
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
  const reactionComment = reactionPicker && comments.data?.find((item) => item.id === reactionPicker.commentId);
  const reactionOverlayOpen = Boolean(reactionComment || reactionPeopleCommentId);

  function openReactionPicker(commentId: string, trigger: View, onSelect: SelectReaction) {
    const root = reactionRoot.current;
    if (!root) return;
    // Measure in window coordinates so a scrolled comment anchors at its visible position.
    root.measureInWindow((rootLeft, rootTop, rootWidth, rootHeight) => {
      if (rootWidth <= 0 || rootHeight <= 0) return;
      trigger.measureInWindow((x, y, width, height) => {
        if (width <= 0 || height <= 0) return;
        const top = y - rootTop;
        setReactionPicker({
          commentId,
          anchor: { left: x - rootLeft, top, bottom: top + height },
          viewport: { width: rootWidth, height: rootHeight },
          onSelect,
        });
      });
    });
  }

  function closeReactionPicker() {
    setReactionPicker(undefined);
  }

  function closeReactionPeople() {
    setReactionPeopleCommentId(undefined);
  }

  function openReactionPeople(commentId: string) {
    Keyboard.dismiss();
    closeReactionPicker();
    setReactionPeopleCommentId(commentId);
  }

  function closeSheet() {
    if (!pendingProfile.current) onClose();
  }

  function finishOpeningProfile() {
    const id = pendingProfile.current;
    if (!id) return;
    pendingProfile.current = null;
    onClose();
    if (id === author?.id) router.navigate('/(tabs)/profile');
    else router.push({ pathname: '/profile/[id]', params: { id } });
  }

  function openCommenterProfile(id: string) {
    if (pendingProfile.current) return;
    pendingProfile.current = id;
    Keyboard.dismiss();
    // Wait for the native iOS modal to dismiss before opening the profile.
    if (Platform.OS === 'ios') setVisible(false);
    else finishOpeningProfile();
  }

  return (
    <Modal
      animationType="slide"
      transparent
      visible={visible}
      onDismiss={finishOpeningProfile}
      onRequestClose={reactionPeopleCommentId ? closeReactionPeople : reactionComment ? closeReactionPicker : closeSheet}
    >
      <SafeAreaProvider>
        <View ref={reactionRoot} collapsable={false} style={styles.reactionRoot} onLayout={closeReactionPicker}>
          <KeyboardAvoidingView
            style={styles.overlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            accessibilityElementsHidden={reactionOverlayOpen}
            importantForAccessibility={reactionOverlayOpen ? 'no-hide-descendants' : 'auto'}
          >
            <SafeAreaView style={styles.frame} edges={['top', 'left', 'right']}>
              <Pressable style={StyleSheet.absoluteFill} onPress={closeSheet} accessible={false} />
              <SafeAreaView style={styles.sheet} edges={['bottom']} accessibilityViewIsModal onAccessibilityEscape={closeSheet}>
                <View style={styles.handle} />
                <View style={styles.header}>
                  <Text accessibilityRole="header" style={styles.title}>Comments</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Close comments" onPress={closeSheet} style={styles.close}>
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
                    const commenterId = item.author?.id;
                    const date = commentDate(item.createdAt);
                    const avatar = <Avatar name={name} uri={profile?.avatarUrl} size={36} />;
                    return (
                      <View style={styles.comment}>
                        {commenterId ? (
                          <Pressable
                            accessibilityRole="link"
                            accessibilityLabel={`Open ${name}’s profile`}
                            hitSlop={4}
                            style={styles.commentAvatar}
                            onPress={() => openCommenterProfile(commenterId)}
                          >
                            {avatar}
                          </Pressable>
                        ) : avatar}
                        <View style={styles.commentCopy}>
                          <View style={styles.commentMeta}>
                            <Text style={styles.author}>{name}</Text>
                            {!!date && <Text style={styles.date}>{date}</Text>}
                          </View>
                          {!!profile?.headline && <Text numberOfLines={1} style={styles.headline}>{profile.headline}</Text>}
                          <Text style={styles.commentText}>{item.content}</Text>
                          <CommentReaction
                            postId={postId}
                            comment={item}
                            expanded={reactionComment?.id === item.id}
                            onOpenPicker={(trigger, onSelect) => openReactionPicker(item.id, trigger, onSelect)}
                            onOpenReactions={() => openReactionPeople(item.id)}
                          />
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
          {reactionPicker && reactionComment && (
            <ReactionOverlay
              anchor={reactionPicker.anchor}
              viewport={reactionPicker.viewport}
              selected={reactionComment.myReaction}
              onClose={closeReactionPicker}
              onSelect={(kind) => {
                closeReactionPicker();
                reactionPicker.onSelect(kind);
              }}
            />
          )}
          {!!reactionPeopleCommentId && (
            <ReactionPeopleOverlay
              target={{ type: 'comment', postId, commentId: reactionPeopleCommentId }}
              viewerId={author?.id}
              onClose={closeReactionPeople}
              onOpenProfile={openCommenterProfile}
            />
          )}
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  reactionRoot: { flex: 1 },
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
  commentAvatar: { alignSelf: 'flex-start' },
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
