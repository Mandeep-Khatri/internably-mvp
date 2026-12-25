import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PostLikeButton } from '@internably/ui/src';
import { previewReaction, useSetReaction, type ReactionSummary } from '../shared/Reactions';

type PostWithReactions = Partial<ReactionSummary> & {
  id: string;
  likedByMe?: boolean;
  _count?: { likes?: number; comments?: number };
};

function totalReactions({ reactionCounts }: ReactionSummary) {
  return Object.values(reactionCounts).reduce((total, count) => total + count, 0);
}

export default function PostReactionControl({ post }: { post: PostWithReactions }) {
  const client = useQueryClient();
  const mutation = useSetReaction(`/posts/${post.id}/reaction`, (summary) => {
    const update = (current: PostWithReactions) => ({
      ...current,
      ...summary,
      likedByMe: summary.myReaction !== null,
      _count: {
        ...current._count,
        likes: totalReactions(summary),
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
  const visibleSummary = mutation.isPending ? previewReaction(summary, mutation.variables ?? null) : summary;
  return (
    <PostLikeButton
      likes={totalReactions(visibleSummary)}
      liked={visibleSummary.myReaction !== null}
      likeDisabled={mutation.isPending}
      onLike={() => mutation.mutate(summary.myReaction ? null : 'LOVE')}
    />
  );
}
