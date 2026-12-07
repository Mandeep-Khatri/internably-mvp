import type { QueryClient } from '@tanstack/react-query';

export type EditablePost = { id: string; content: string; imageUrl?: string | null };

export async function syncPostViews(
  client: QueryClient,
  postId: string,
  updatedPost: EditablePost | null,
) {
  const lists = [['feed'], ['group-posts']];
  const detail = ['post', postId];
  await Promise.all([...lists, detail].map((queryKey) => client.cancelQueries({ queryKey })));

  for (const queryKey of lists) {
    client.setQueriesData<EditablePost[]>({ queryKey }, (posts) => posts?.flatMap((post) => {
      if (post.id !== postId) return [post];
      return updatedPost ? [{ ...post, ...updatedPost }] : [];
    }));
  }
  client.setQueryData<EditablePost | null>(detail, (post) =>
    updatedPost ? (post ? { ...post, ...updatedPost } : undefined) : null,
  );

  // Refresh shared previews as well as any post lists that weren't on screen.
  void Promise.all([...lists, detail, ['messages']].map((queryKey) => client.invalidateQueries({ queryKey })));
}
