import type { Href } from 'expo-router';

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function notificationDestination(data: Record<string, unknown> | undefined, viewerId: string): { href: Href; path: string } | undefined {
  if (data?.recipientId !== viewerId) return;

  if (data.kind === 'message' && isId(data.conversationId)) {
    const id = data.conversationId;
    return { href: { pathname: '/messages/[id]', params: { id } }, path: `/messages/${id}` };
  }
  if ((data.kind === 'post_like' || data.kind === 'post_comment' || data.kind === 'post_mention') && isId(data.postId)) {
    const id = data.postId;
    return { href: { pathname: '/posts/[id]', params: { id } }, path: `/posts/${id}` };
  }
  if (data.kind === 'connection_request' && data.reminder === '1' && isId(data.requestId)) {
    return { href: { pathname: '/(tabs)/grow', params: { section: 'requests' } }, path: '/grow' };
  }
  if (data.kind === 'connection_request' || data.kind === 'connection_accepted') {
    return { href: '/(tabs)/notifications', path: '/notifications' };
  }
}
