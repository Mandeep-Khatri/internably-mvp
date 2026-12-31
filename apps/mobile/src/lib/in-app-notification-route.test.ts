import { describe, expect, it } from '@jest/globals';
import { inAppNotificationDestination, notificationActorProfile } from './in-app-notification-route';

describe('in-app notification destinations', () => {
  it('opens the post and displays comments for comment notifications', () => {
    expect(inAppNotificationDestination({ type: 'POST_COMMENT', entityId: 'post-1' }))
      .toEqual({ href: { pathname: '/posts/[id]', params: { id: 'post-1', comments: '1' } }, postId: 'post-1' });
    expect(inAppNotificationDestination({ type: 'POST_LIKE', entityId: 'post-1' }))
      .toEqual({ href: { pathname: '/posts/[id]', params: { id: 'post-1' } }, postId: 'post-1' });
    expect(inAppNotificationDestination({ type: 'POST_MENTION', entityId: 'post-1' }))
      .toEqual({ href: { pathname: '/posts/[id]', params: { id: 'post-1' } }, postId: 'post-1' });
  });

  it('opens a message thread and rejects missing or malformed IDs', () => {
    expect(inAppNotificationDestination({ type: 'MESSAGE', entityId: 'thread-1' }))
      .toEqual({ href: { pathname: '/messages/[id]', params: { id: 'thread-1' } } });
    expect(inAppNotificationDestination({ type: 'MESSAGE', entityId: '../profile/settings' })).toBeUndefined();
    expect(inAppNotificationDestination({ type: 'POST_COMMENT', entityId: null })).toBeUndefined();
    expect(inAppNotificationDestination({ type: 'UNKNOWN', entityId: 'post-1' })).toBeUndefined();
  });

  it('opens incoming requests or the accepting member’s profile', () => {
    expect(inAppNotificationDestination({ type: 'CONNECTION_REQUEST', entityId: 'request-1' }))
      .toEqual({ href: { pathname: '/(tabs)/grow', params: { section: 'requests' } } });
    expect(inAppNotificationDestination({ type: 'CONNECTION_REQUEST_REMINDER', entityId: 'request-1' }))
      .toEqual({ href: { pathname: '/(tabs)/grow', params: { section: 'requests' } } });
    expect(inAppNotificationDestination({ type: 'CONNECTION_ACCEPTED', entityId: 'request-1', actorId: 'peer-1' }))
      .toEqual({ href: { pathname: '/profile/[id]', params: { id: 'peer-1' } } });
    expect(inAppNotificationDestination({ type: 'CONNECTION_ACCEPTED', entityId: 'legacy-request' }))
      .toEqual({ href: '/(tabs)/grow' });
  });

  it('opens the actor’s profile from the avatar independently of the activity destination', () => {
    const message = { type: 'MESSAGE', entityId: 'thread-1', actorId: 'peer-1' };
    expect(notificationActorProfile(message.actorId)).toEqual({ pathname: '/profile/[id]', params: { id: 'peer-1' } });
    expect(inAppNotificationDestination(message)).toEqual({ href: { pathname: '/messages/[id]', params: { id: 'thread-1' } } });
    expect(notificationActorProfile(null)).toBeUndefined();
    expect(notificationActorProfile('../profile/settings')).toBeUndefined();
  });
});
