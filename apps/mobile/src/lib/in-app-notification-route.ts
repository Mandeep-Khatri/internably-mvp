import type { Href } from 'expo-router';

type NotificationTarget = {
  type?: string;
  entityId?: string | null;
  actorId?: string | null;
};

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function notificationActorProfile(actorId: NotificationTarget['actorId']): Href | undefined {
  if (isId(actorId)) return { pathname: '/profile/[id]', params: { id: actorId } };
}

export function inAppNotificationDestination({ type, entityId, actorId }: NotificationTarget): {
  href: Href;
  postId?: string;
} | undefined {
  switch (type) {
    case 'MESSAGE':
      if (isId(entityId)) return { href: { pathname: '/messages/[id]', params: { id: entityId } } };
      return;
    case 'POST_LIKE':
    case 'POST_COMMENT':
    case 'POST_MENTION':
      if (!isId(entityId)) return;
      return {
        href: {
          pathname: '/posts/[id]',
          params: type === 'POST_COMMENT' ? { id: entityId, comments: '1' } : { id: entityId },
        },
        postId: entityId,
      };
    case 'CONNECTION_REQUEST':
    case 'CONNECTION_REQUEST_REMINDER':
      return { href: { pathname: '/(tabs)/grow', params: { section: 'requests' } } };
    case 'CONNECTION_ACCEPTED':
      return { href: notificationActorProfile(actorId) ?? '/(tabs)/grow' };
    case 'GROUP_UPDATE':
      if (isId(entityId)) return { href: { pathname: '/groups/[id]', params: { id: entityId } } };
  }
}
