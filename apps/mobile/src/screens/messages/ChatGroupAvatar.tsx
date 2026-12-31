import { Feather } from '@expo/vector-icons';
import { colors } from '@internably/ui/src';
import { useQuery } from '@tanstack/react-query';
import { Image, StyleSheet, View } from 'react-native';
import { ResourcesApi } from '@/api/resources';

export default function ChatGroupAvatar({ id, viewerId, photoId, previewUri, size }: {
  id: string;
  viewerId?: string;
  photoId?: string | null;
  previewUri?: string;
  size: number;
}) {
  const photo = useQuery({
    queryKey: ['chat-group-photo', id, viewerId, photoId],
    queryFn: ({ signal }) => ResourcesApi.chatGroupPhoto(id, photoId!, signal),
    enabled: !!viewerId && !!photoId && !previewUri,
    staleTime: Infinity,
    gcTime: 30_000,
    retry: false,
  });
  const uri = previewUri ?? photo.data;
  const shape = { width: size, height: size, borderRadius: size / 2 };
  return uri ? (
    <Image accessible={false} source={{ uri }} style={shape} />
  ) : (
    <View style={[styles.placeholder, shape]}>
      <Feather name="users" size={Math.round(size * 0.48)} color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: { backgroundColor: '#E5EFDE', alignItems: 'center', justifyContent: 'center' },
});
