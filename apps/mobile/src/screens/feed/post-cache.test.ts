import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import { syncPostViews } from './post-cache';

describe('syncPostViews', () => {
  const post = { id: 'post-1', content: 'Original', imageUrl: 'https://example.com/post.jpg', likedByMe: true };
  const other = { id: 'post-2', content: 'Unrelated' };
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient();
    client.setQueryData(['feed'], [post, other]);
    client.setQueryData(['group-posts', 'group-1'], [other, post]);
    client.setQueryData(['group-posts', 'group-2'], [other]);
    client.setQueryData(['post', post.id], post);
    client.setQueryData(['my-posts', 'viewer'], {
      pages: [{ items: [other], nextCursor: 'older' }, { items: [post], nextCursor: null }],
      pageParams: [undefined, 'older'],
    });
    client.setQueryData(['messages', 'thread-1'], []);
  });

  afterEach(() => client.clear());

  it('applies an edit across cached views without touching likes or other posts', async () => {
    const editedPost = { id: post.id, content: 'Updated', imageUrl: null };
    await syncPostViews(client, post.id, editedPost);

    expect(client.getQueryData(['feed'])).toEqual([{ ...post, ...editedPost }, other]);
    expect(client.getQueryData(['group-posts', 'group-1'])).toEqual([other, { ...post, ...editedPost }]);
    expect(client.getQueryData(['group-posts', 'group-2'])).toEqual([other]);
    expect(client.getQueryData(['post', post.id])).toEqual({ ...post, ...editedPost });
    expect(client.getQueryData(['my-posts', 'viewer'])).toMatchObject({
      pages: [{ items: [other], nextCursor: 'older' }, { items: [{ ...post, ...editedPost }], nextCursor: null }],
    });
    expect(client.getQueryState(['messages', 'thread-1'])?.isInvalidated).toBe(true);
  });

  it('removes a deleted post from the lists and detail', async () => {
    await syncPostViews(client, post.id, null);

    expect(client.getQueryData(['feed'])).toEqual([other]);
    expect(client.getQueryData(['group-posts', 'group-1'])).toEqual([other]);
    expect(client.getQueryData(['post', post.id])).toBeNull();
    expect(client.getQueryData(['my-posts', 'viewer'])).toMatchObject({
      pages: [{ items: [other] }, { items: [] }],
    });
  });
});
