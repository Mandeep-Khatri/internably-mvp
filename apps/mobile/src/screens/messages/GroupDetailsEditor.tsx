import { Feather } from '@expo/vector-icons';
import { colors, radius, spacing } from '@internably/ui/src';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { chooseGroupPhoto, type ChatPhotoDraft } from '@/api/chat-photos';
import { ResourcesApi, type ChatGroupInfo } from '@/api/resources';
import ChatGroupAvatar from './ChatGroupAvatar';
import MessagingHeader from './MessagingHeader';
import { groupInfoKey } from './messaging-display';

export default function GroupDetailsEditor({ group, fallbackName, viewerId, onClose }: {
  group: ChatGroupInfo;
  fallbackName: string;
  viewerId?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [originalTitle] = useState(group.title ?? '');
  const [title, setTitle] = useState(originalTitle);
  const [photo, setPhoto] = useState<ChatPhotoDraft | null>();
  const [picking, setPicking] = useState(false);
  const [photoError, setPhotoError] = useState<string>();
  const save = useMutation({
    mutationFn: () => ResourcesApi.updateChatGroup(group.id, {
      ...(title.trim() !== originalTitle && { title: title.trim() }),
      ...(photo !== undefined && { imageBase64: photo?.base64 ?? null }),
    }),
    onSuccess: (details) => {
      qc.setQueryData<ChatGroupInfo>(groupInfoKey(group.id), (current) => current && { ...current, ...details });
      void qc.invalidateQueries({ queryKey: groupInfoKey(group.id) });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      void qc.invalidateQueries({ queryKey: ['conversation', group.id] });
      onClose();
    },
  });
  const busy = picking || save.isPending;
  const dirty = title.trim() !== originalTitle || photo !== undefined;
  const hasPhoto = photo === undefined ? !!group.photoId : !!photo;

  async function pickPhoto() {
    setPhotoError(undefined);
    setPicking(true);
    Keyboard.dismiss();
    try {
      const selected = await chooseGroupPhoto();
      if (selected) setPhoto(selected);
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Couldn’t choose that photo. Try again.');
    } finally {
      setPicking(false);
    }
  }

  return (
    <>
      <MessagingHeader title="Edit group" onBack={() => {
        if (!busy) {
          Keyboard.dismiss();
          onClose();
        }
      }} action={(
        <Pressable accessibilityRole="button" style={styles.button} disabled={busy || !dirty}
          onPress={() => { Keyboard.dismiss(); save.mutate(); }}>
          {save.isPending ? <ActivityIndicator color={colors.primary} /> : (
            <Text style={[styles.link, (busy || !dirty) && styles.disabled]}>Save</Text>
          )}
        </Pressable>
      )} />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.content}>
        <View style={styles.photo}>
          <ChatGroupAvatar id={group.id} viewerId={viewerId} photoId={photo === undefined ? group.photoId : null}
            previewUri={photo?.uri} size={86} />
          <Pressable accessibilityRole="button" style={styles.button} disabled={busy} onPress={() => { void pickPhoto(); }}>
            {picking ? <ActivityIndicator color={colors.primary} /> : (
              <Text style={styles.link}>{hasPhoto ? 'Change photo' : 'Add photo'}</Text>
            )}
          </Pressable>
          {hasPhoto && (
            <Pressable accessibilityRole="button" style={styles.button} disabled={busy}
              onPress={() => { setPhoto(group.photoId ? null : undefined); setPhotoError(undefined); }}>
              <Text style={styles.remove}>Remove photo</Text>
            </Pressable>
          )}
        </View>
        {!!photoError && <Text accessibilityLiveRegion="polite" style={styles.remove}>{photoError}</Text>}
        <Text style={styles.label}>Group name</Text>
        <TextInput accessibilityLabel="Group name" value={title} onChangeText={setTitle} editable={!busy} maxLength={80}
          placeholder={fallbackName} placeholderTextColor={colors.muted} returnKeyType="done"
          style={styles.input} />
        {save.isError && (
          <View style={styles.error}>
            <Feather name="alert-circle" size={17} color="#B42318" />
            <Text accessibilityLiveRegion="polite" style={[styles.remove, styles.errorText]}>Couldn’t save your changes. Try again.</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.sm },
  photo: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md },
  button: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.sm },
  label: { color: colors.text, fontWeight: '600', fontSize: 15 },
  link: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  disabled: { color: colors.muted },
  remove: { color: '#B42318', fontWeight: '600', fontSize: 14 },
  input: { minHeight: 48, color: colors.text, fontSize: 16, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: spacing.md, backgroundColor: colors.card },
  error: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  errorText: { flex: 1 },
});
