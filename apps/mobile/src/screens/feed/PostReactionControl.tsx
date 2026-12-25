import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ReactionButton, previewReaction, useSetReaction, type ReactionSummary } from '../shared/Reactions';

type PostWithReactions = Partial<ReactionSummary> & {
  id: string;
  likedByMe?: boolean;
  _count?: { likes?: number; comments?: number };
};

export default function PostReactionControl({ post }: { post: PostWithReactions }) {
  const client = useQueryClient();
  const mutation = useSetReaction(`/posts/${post.id}/reaction`, (summary) => {
    const update = (current: PostWithReactions) => ({
      ...current,
      ...summary,
      likedByMe: summary.myReaction !== null,
      _count: {
        ...current._count,
        likes: Object.values(summary.reactionCounts).reduce((total, count) => total + count, 0),
      },
    });
    for (const queryKey of [['feed'], ['group-posts']]) {
      client.setQueriesData<PostWithReactions[]>({ queryKey }, (posts) =>
        posts?.map((item) => item.id === post.id ? update(item) : item));
    }
    client.setQueryData<PostWithReactions | null>(['post', post.id], (current) => current ? update(current) : current);
  });
  const summary: ReactionSummary = {
    myReaction: post.myReaction === undefined ? (post.likedByMe ? 'LOVE' : null) : post.myReaction,
    reactionCounts: post.reactionCounts ?? { LOVE: post._count?.likes ?? 0 },
  };
  return (
    <ReactionButton
      defaultReaction="LOVE"
      tapOpensPicker
      summary={mutation.isPending ? previewReaction(summary, mutation.variables ?? null) : summary}
      busy={mutation.isPending}
      onSelect={mutation.mutate}
    />
  );
}
