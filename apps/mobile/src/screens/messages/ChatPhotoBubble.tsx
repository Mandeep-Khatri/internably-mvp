import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, PostPhotoViewer, radius, spacing } from '@internably/ui/src';
import { getChatPhoto } from '@/api/chat-photos';

const PREVIEW_WIDTH = 208;

export default function ChatPhotoBubble({ viewerId, threadId, messageId, visible, onLongPress }: {
  viewerId: string; threadId: string; messageId: string; visible: boolean; onLongPress: () => void;
}) {
  const [open, setOpen] = useState(false);
  const photo = useQuery({
    queryKey: ['chat-photo', viewerId, threadId, messageId],
    queryFn: ({ signal }) => getChatPhoto(threadId, messageId, signal),
    enabled: visible || open,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const image = photo.data;
  if (!image) {
    return photo.isError ? (
      <Pressable
        accessibilityRole="button"
        accessibilityActions={[{ name: 'longpress', label: 'Choose a reaction' }]}
        onAccessibilityAction={onLongPress}
        onPress={() => { void photo.refetch(); }}
        onLongPress={onLongPress}
        style={styles.placeholder}
      >
        <Text style={styles.hint}>Couldn’t load photo. Tap to retry.</Text>
      </Pressable>
    ) : (
      <View style={styles.placeholder}>
        {photo.isFetching ? <ActivityIndicator color={colors.primary} /> : <Feather name="image" size={20} color={colors.muted} />}
      </View>
    );
  }
  const height = Math.max(64, Math.min(220, PREVIEW_WIDTH * image.height / image.width));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View chat photo full screen"
        accessibilityActions={[{ name: 'longpress', label: 'Choose a reaction' }]}
        onAccessibilityAction={onLongPress}
        onPress={() => setOpen(true)}
        onLongPress={onLongPress}
        style={styles.frame}
      >
        <Image source={{ uri: image.uri }} resizeMode="contain" style={[styles.image, { height }]} />
      </Pressable>
      {open && <PostPhotoViewer uri={image.uri} initialSize={image} onClose={() => setOpen(false)} />}
    </>
  );
}

const styles = StyleSheet.create({
  frame: { width: PREVIEW_WIDTH, maxWidth: '100%', alignSelf: 'flex-start' },
  image: { width: '100%', borderRadius: radius.sm, backgroundColor: colors.background },
  placeholder: { width: PREVIEW_WIDTH, maxWidth: '100%', minHeight: 112, borderRadius: radius.sm, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: spacing.sm },
  hint: { fontSize: 13, color: colors.muted, textAlign: 'center' },
});
