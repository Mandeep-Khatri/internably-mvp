import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { EditablePost, MyPostsPage, PostSummary } from '@/api/resources';

export type { EditablePost } from '@/api/resources';
export const myPostsKey = ['my-posts'] as const;

export function updateMyPostPages(
  client: QueryClient,
  postId: string,
  update: (post: PostSummary) => PostSummary | null,
) {
  client.setQueriesData<InfiniteData<MyPostsPage>>({ queryKey: myPostsKey }, (data) => data && {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.flatMap((post) => {
        if (post.id !== postId) return [post];
        const updated = update(post);
        return updated ? [updated] : [];
      }),
    })),
  });
}

export async function syncPostViews(
  client: QueryClient,
  postId: string,
  updatedPost: EditablePost | null,
) {
  const lists = [['feed'], ['group-posts']];
  const detail = ['post', postId];
  await Promise.all([...lists, detail, myPostsKey].map((queryKey) => client.cancelQueries({ queryKey })));

  for (const queryKey of lists) {
    client.setQueriesData<EditablePost[]>({ queryKey }, (posts) => posts?.flatMap((post) => {
      if (post.id !== postId) return [post];
      return updatedPost ? [{ ...post, ...updatedPost }] : [];
    }));
  }
  updateMyPostPages(client, postId, (post) => updatedPost && { ...post, ...updatedPost });
  client.setQueryData<EditablePost | null>(detail, (post) =>
    updatedPost ? (post ? { ...post, ...updatedPost } : undefined) : null,
  );

  // Refresh shared previews as well as any post lists that weren't on screen.
  void Promise.all([...lists, detail, myPostsKey, ['messages']].map((queryKey) => client.invalidateQueries({ queryKey })));
}
