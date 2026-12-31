import { Feather } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { PhotoUploadError, uploadPhoto } from '@/api/photo-upload';
import { ResourcesApi, type EditablePost } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';
import { myPostsKey, syncPostViews } from './post-cache';
import { useMentionInput } from '../shared/useMentionInput';

export type PostComposerAuthor = { username?: string | null; profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null };

type Props = {
  visible: boolean;
  onClose: () => void;
  author?: PostComposerAuthor;
  editPost?: EditablePost;
};

export default function CreatePostModal({ visible, onClose, author, editPost }: Props) {
  const [draft, setDraft] = useState(editPost?.content ?? '');
  const mention = useMentionInput(draft, setDraft, visible);
  const [mentionSearch, setMentionSearch] = useState<string>();
  const [existingImageUrl, setExistingImageUrl] = useState(editPost?.imageUrl ?? null);
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string>();
  const queryClient = useQueryClient();
  const profile = author?.profile;
  const authorName = [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(' ')
    || author?.username || 'Your profile';
  const previewUri = photo?.uri ?? existingImageUrl;
  const content = draft.trim();
  const hasChanges = !editPost || content !== editPost.content || Boolean(photo) || existingImageUrl !== (editPost.imageUrl ?? null);
  const term = mention.active?.query.toLowerCase();
  useEffect(() => {
    if (term === undefined) return;
    const timer = setTimeout(() => setMentionSearch(term), 180);
    return () => clearTimeout(timer);
  }, [term]);
  const students = useQuery({
    queryKey: ['post-mention-students', editPost?.groupId ?? null, mentionSearch],
    queryFn: ({ signal }) => ResourcesApi.postMentionStudents(mentionSearch ?? '', editPost?.groupId, signal),
    enabled: term !== undefined && term === mentionSearch,
    staleTime: 30_000,
    retry: false,
  });

  const publish = useMutation({
    mutationFn: async () => {
      let imageUrl = uploadedUrl;
      if (photo && !imageUrl) {
        setUploading(true);
        try {
          imageUrl = await uploadPhoto(photo, 'post');
          setUploadedUrl(imageUrl);
        } catch (error) {
          setMessage(error instanceof PhotoUploadError ? error.message : 'Couldn’t upload the photo. Try again or choose a different photo.');
          throw error;
        } finally {
          setUploading(false);
        }
      }
      try {
        if (editPost) {
          return await ResourcesApi.updatePost(editPost.id, {
            ...(content !== editPost.content && { content }),
            ...(imageUrl ? { imageUrl } : existingImageUrl !== (editPost.imageUrl ?? null) ? { imageUrl: existingImageUrl } : {}),
          });
        }
        await ResourcesApi.createPost({ content, ...(imageUrl ? { imageUrl } : {}) });
      } catch (error) {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status === 401) setMessage('Your session expired. Sign back in and try again.');
        else if (editPost && status === 404) setMessage('This post is no longer available.');
        else if (editPost && status === 403) setMessage('You can only edit your own posts.');
        else setMessage(`Couldn’t ${editPost ? 'save your changes' : 'publish your post'}. Your draft is still here.`);
        throw error;
      }
    },
    onSuccess: async (updatedPost) => {
      if (updatedPost) {
        await syncPostViews(queryClient, updatedPost.id, updatedPost);
        onClose();
        return;
      }
      setDraft('');
      setPhoto(null);
      setUploadedUrl(undefined);
      setMessage(undefined);
      onClose();
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: myPostsKey });
    },
  });
  const busy = picking || publish.isPending;
  const canPost = !busy && hasChanges && Boolean(content || previewUri);

  function close() {
    if (busy) return;
    Keyboard.dismiss();
    onClose();
  }

  async function choosePhoto() {
    if (busy) return;
    Keyboard.dismiss();
    setPicking(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (!result.canceled && result.assets[0]) {
        setPhoto(result.assets[0]);
        setUploadedUrl(undefined);
        setMessage(undefined);
      }
    } catch {
      setMessage('Couldn’t open your photo library. Try again or check your photo permissions.');
    } finally {
      setPicking(false);
    }
  }

  return (
    <Modal visible={visible} presentationStyle="fullScreen" animationType="slide" onRequestClose={close}>
      <SafeAreaProvider style={styles.flex}>
        <SafeAreaView style={styles.safe}>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={styles.header}>
              <Pressable style={styles.close} accessibilityLabel="Close post composer" accessibilityRole="button" onPress={close} disabled={busy}>
                <Feather name="x" size={22} color={colors.text} />
              </Pressable>
              <Text accessibilityRole="header" style={styles.title}>{editPost ? 'Edit post' : 'New post'}</Text>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
              <View style={styles.author}>
                <Avatar name={authorName} uri={profile?.avatarUrl} size={40} />
                <View style={styles.authorCopy}>
                  <Text style={styles.authorName} numberOfLines={1}>{authorName}</Text>
                  {!editPost && <Text style={styles.hint}>Posting to your feed</Text>}
                </View>
              </View>
              <TextInput
                value={draft}
                {...mention.inputProps}
                multiline
                editable={!publish.isPending}
                accessibilityLabel="Post text"
                placeholder="Share an update, a question, or a win…"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
              {mention.active && !publish.isPending && (
                <View style={styles.suggestions}>
                  {term !== mentionSearch || students.isPending ? (
                    <ActivityIndicator accessibilityLabel="Finding students" color={colors.primary} style={styles.suggestionStatus} />
                  ) : students.isError ? (
                    <Pressable accessibilityRole="button" onPress={() => void students.refetch()} style={styles.suggestionStatus}>
                      <Text style={styles.hint}>Couldn’t find students. Tap to retry.</Text>
                    </Pressable>
                  ) : students.data?.length ? students.data.map((student) => {
                    const name = profileDisplayName(student.profile, student.username);
                    return (
                      <Pressable
                        key={student.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Mention ${name}, @${student.username}`}
                        onPress={() => mention.choose(student.username)}
                        style={styles.suggestionRow}
                      >
                        <Avatar name={name} uri={student.profile?.avatarUrl} size={34} />
                        <View style={styles.authorCopy}>
                          <Text style={styles.authorName} numberOfLines={1}>{name}</Text>
                          <Text style={styles.hint} numberOfLines={1}>@{student.username}</Text>
                        </View>
                      </Pressable>
                    );
                  }) : (
                    <Text style={[styles.hint, styles.suggestionStatus]}>No students found.</Text>
                  )}
                </View>
              )}
              {!!previewUri && (
                <View style={styles.preview}>
                  <Image accessibilityLabel="Post photo preview" accessible source={{ uri: previewUri }} style={styles.photo} resizeMode="contain" />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove photo"
                    disabled={busy}
                    style={styles.remove}
                    hitSlop={6}
                    onPress={() => { setPhoto(null); setExistingImageUrl(null); setUploadedUrl(undefined); setMessage(undefined); }}
                  >
                    <Feather name="x" size={18} color={colors.surface} />
                  </Pressable>
                </View>
              )}
            </ScrollView>

            <View style={styles.footer}>
              {!!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>}
              <View style={styles.toolbar}>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void choosePhoto(); }} style={[styles.addPhoto, busy && styles.busyPhoto]}>
                  <Feather name="image" size={19} color={colors.primary} />
                  <Text style={styles.addPhotoLabel}>{previewUri ? 'Change photo' : 'Add photo'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canPost, busy: publish.isPending }}
                  disabled={!canPost}
                  onPress={() => {
                    if (!canPost) return;
                    Keyboard.dismiss();
                    setMessage(undefined);
                    publish.mutate();
                  }}
                  style={[styles.postButton, !canPost && styles.disabledButton]}
                >
                  <Text style={[styles.postButtonText, !canPost && styles.disabledButtonText]}>
                    {uploading ? 'Uploading…' : editPost ? (publish.isPending ? 'Saving…' : 'Save') : (publish.isPending ? 'Posting…' : 'Post')}
                  </Text>
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { flexDirection: 'row', minHeight: 60, gap: spacing.sm, alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.card },
  title: { flex: 1, fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.text },
  postButton: { backgroundColor: colors.primary, borderRadius: radius.pill, minWidth: 90, minHeight: 44, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  postButtonText: { fontSize: 15, fontWeight: '700', color: colors.surface },
  disabledButton: { backgroundColor: '#E8E5DC' },
  disabledButtonText: { color: colors.muted },
  body: { padding: spacing.lg, gap: spacing.md },
  author: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  authorCopy: { flex: 1 },
  authorName: { fontSize: 16, fontWeight: '700', color: colors.text },
  hint: { fontSize: 13, color: colors.muted, flexShrink: 1 },
  input: { minHeight: 136, padding: spacing.md, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.md, textAlignVertical: 'top', fontSize: 16, lineHeight: 23, color: colors.text },
  suggestions: { backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.md },
  suggestionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  suggestionStatus: { padding: spacing.md },
  preview: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#EAE6DC' },
  photo: { width: '100%', height: 220 },
  remove: { position: 'absolute', right: spacing.sm, top: spacing.sm, width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2E332F' },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  addPhoto: { minHeight: 44, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, backgroundColor: '#E7F1E3', borderRadius: radius.pill },
  addPhotoLabel: { color: '#16652B', fontSize: 14, fontWeight: '700' },
  busyPhoto: { opacity: 0.6 },
  error: { color: '#9A302F', fontSize: 14, lineHeight: 20, marginHorizontal: spacing.lg, marginTop: spacing.sm },
});
