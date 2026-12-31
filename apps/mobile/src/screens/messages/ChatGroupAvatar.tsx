import { Feather } from '@expo/vector-icons';
import { colors, PostPhotoViewer } from '@internably/ui/src';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Image, Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { ResourcesApi } from '@/api/resources';

export default function ChatGroupAvatar({ id, viewerId, photoId, previewUri, size, viewable = false, fallbackAction, onViewingChange }: {
  id: string;
  viewerId?: string;
  photoId?: string | null;
  previewUri?: string;
  size: number;
  viewable?: boolean;
  fallbackAction?: { label: string; onPress: () => void };
  onViewingChange?: (open: boolean) => void;
}) {
  const [openPhotoId, setOpenPhotoId] = useState<string>();
  const photo = useQuery({
    queryKey: ['chat-group-photo', id, viewerId, photoId],
    queryFn: ({ signal }) => ResourcesApi.chatGroupPhoto(id, photoId!, signal),
    enabled: !!viewerId && !!photoId && !previewUri,
    staleTime: Infinity,
    gcTime: 30_000,
    retry: false,
  });
  const uri = previewUri ?? (photo.isError ? undefined : photo.data);
  const viewing = Boolean(viewable && viewerId && uri && photoId && openPhotoId === photoId);
  useEffect(() => {
    if (!viewing || !onViewingChange) return;
    onViewingChange(true);
    return () => onViewingChange(false);
  }, [viewing, onViewingChange]);

  const shape = { width: size, height: size, borderRadius: size / 2 };
  const avatar = uri ? (
    <Image accessible={false} source={{ uri }} style={shape} />
  ) : (
    <View style={[styles.placeholder, shape]}>
      <Feather name="users" size={Math.round(size * 0.48)} color={colors.primary} />
    </View>
  );
  const hitSlop = Math.max(0, (44 - size) / 2);
  if (viewable && photoId && viewerId && uri) {
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="View group photo full screen" hitSlop={hitSlop}
          onPress={() => { Keyboard.dismiss(); setOpenPhotoId(photoId); }}>
          {avatar}
        </Pressable>
        {viewing && <PostPhotoViewer uri={uri} label="Group photo" onClose={() => setOpenPhotoId(undefined)} />}
      </>
    );
  }

  const action = viewable && photoId && viewerId && photo.isError
    ? { label: 'Retry loading group photo', onPress: () => { void photo.refetch(); } }
    : fallbackAction;
  return action ? (
    <Pressable accessibilityRole="button" accessibilityLabel={action.label} hitSlop={hitSlop} onPress={action.onPress}>
      {avatar}
    </Pressable>
  ) : avatar;
}

const styles = StyleSheet.create({
  placeholder: { backgroundColor: '#E5EFDE', alignItems: 'center', justifyContent: 'center' },
});
