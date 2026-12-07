import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React from 'react';
import { FlatList, Share, StyleSheet, Text, View } from 'react-native';
import { colors, PostCard, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { ResourcesApi } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import ReportModal, { ReportTarget } from '../shared/ReportModal';
import CreatePostModal, { type PostComposerAuthor } from '../feed/CreatePostModal';
import { usePostActions } from '../feed/usePostActions';

type Group = {
  name?: string;
  description?: string;
  type?: string;
};

type GroupPost = {
  id: string;
  content: string;
  imageUrl?: string | null;
  createdAt?: string;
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

function postName(post: GroupPost) {
  const first = post.author?.profile?.firstName ?? '';
  const last = post.author?.profile?.lastName ?? '';
  return `${first} ${last}`.trim() || 'Internably Member';
}

export default function GroupDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const groupId = String(id);
  const [reportTarget, setReportTarget] = React.useState<ReportTarget | null>(null);
  const queryClient = useQueryClient();

  const meQuery = useQuery<PostComposerAuthor & { id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const posts = usePostActions(meQuery.data?.id);

  const detailQuery = useQuery<Group>({
    queryKey: ['group', groupId],
    queryFn: async () => (await api.get(`/groups/${groupId}`)).data,
  });

  const postsQuery = useQuery<GroupPost[]>({
    queryKey: ['group-posts', groupId],
    queryFn: async () => (await api.get(`/groups/${groupId}/posts`)).data,
  });

  const likeMutation = useMutation({
    mutationFn: async (post: GroupPost) => {
      if (post.likedByMe) await api.delete(`/posts/${post.id}/like`);
      else await api.post(`/posts/${post.id}/like`);
    },
    onMutate: async (post) => {
      await queryClient.cancelQueries({ queryKey: ['group-posts', groupId] });
      const previous = queryClient.getQueryData<GroupPost[]>(['group-posts', groupId]);
      queryClient.setQueryData<GroupPost[]>(['group-posts', groupId], (current = []) =>
        current.map((item) => item.id === post.id ? {
          ...item,
          likedByMe: !item.likedByMe,
          _count: {
            ...item._count,
            likes: Math.max(0, (item._count?.likes ?? 0) + (item.likedByMe ? -1 : 1)),
          },
        } : item),
      );
      return { previous };
    },
    onError: (_error, _post, context) => {
      if (context?.previous) queryClient.setQueryData(['group-posts', groupId], context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['group-posts', groupId] }),
  });

  return (
    <ScreenContainer>
      <View style={styles.headCard}>
        <Text style={styles.name}>{detailQuery.data?.name ?? 'Community'}</Text>
        <Text style={styles.meta}>{detailQuery.data?.type ?? 'Group'}</Text>
        {!!detailQuery.data?.description && <Text style={styles.desc}>{detailQuery.data.description}</Text>}
      </View>

      <FlatList
        data={postsQuery.data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <PostCard
            authorName={postName(item)}
            subtitle={item.author?.profile?.headline ?? 'Group member'}
            timestamp={item.createdAt ? new Date(item.createdAt).toLocaleDateString() : undefined}
            avatarUrl={item.author?.profile?.avatarUrl ?? null}
            content={item.content}
            imageUrl={item.imageUrl}
            likes={item._count?.likes ?? 0}
            comments={item._count?.comments ?? 0}
            liked={Boolean(item.likedByMe)}
            likeDisabled={likeMutation.isPending && likeMutation.variables?.id === item.id}
            onLike={() => likeMutation.mutate(item)}
            onComment={() => router.push(`/posts/${item.id}`)}
            onShare={() => Share.share({ message: `${postName(item)} on Internably:\n\n${item.content}` })}
            {...posts.actionsFor(item, () => setReportTarget({
              type: 'post',
              id: item.id,
              label: `${postName(item)}'s post`,
            }))}
            onPressAuthor={item.author?.id ? () => router.push(`/profile/${item.author?.id}`) : undefined}
            onPressPost={() => router.push(`/posts/${item.id}`)}
          />
        )}
      />
      {posts.editingPost && (
        <CreatePostModal key={posts.editingPost.id} visible author={meQuery.data} editPost={posts.editingPost} onClose={posts.closeEditor} />
      )}
      <ReportModal
        visible={Boolean(reportTarget)}
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E0D6',
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  name: {
    color: colors.text,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '900',
  },
  meta: {
    marginTop: 2,
    color: '#615B55',
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
  },
  desc: {
    marginTop: 8,
    color: '#47433F',
    fontSize: 15,
    lineHeight: 21,
  },
  list: {
    paddingBottom: 110,
  },
});
