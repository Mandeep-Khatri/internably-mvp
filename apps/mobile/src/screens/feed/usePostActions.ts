import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useState } from 'react';
import { Alert } from 'react-native';
import { ResourcesApi } from '@/api/resources';
import { type EditablePost, syncPostViews } from './post-cache';

type ManagedPost = EditablePost & { authorId?: string; author?: { id?: string } };

export function usePostActions(viewerId?: string) {
  const [editingPost, setEditingPost] = useState<EditablePost | null>(null);
  const queryClient = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: async (postId: string) => {
      try {
        await ResourcesApi.deletePost(postId);
      } catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 404) throw error;
      }
    },
    onSuccess: (_data, postId) => syncPostViews(queryClient, postId, null),
    onError: (error) => {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      Alert.alert('Couldn’t delete post', status === 403 ? 'You can only delete your own posts.' : 'Please try again.');
    },
  });

  function actionsFor(post: ManagedPost, onReport?: () => void) {
    const authorId = post.authorId ?? post.author?.id;
    if (!viewerId || !authorId) return {};
    if (authorId !== viewerId) return { onReport };
    if (deleteMutation.isPending && deleteMutation.variables === post.id) return {};

    return {
      onEdit: () => setEditingPost(post),
      onDelete: () => {
        Alert.alert('Delete this post?', 'This removes the post and its comments and cannot be undone.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => deleteMutation.mutate(post.id) },
        ]);
      },
    };
  }

  return { actionsFor, editingPost, closeEditor: () => setEditingPost(null) };
}
