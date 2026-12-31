import { describe, expect, it } from '@jest/globals';
import { notificationDestination } from './push-notification-route';

describe('notificationDestination', () => {
  it('opens the conversation named in a notification for the signed-in member', () => {
    expect(notificationDestination({ recipientId: 'viewer', kind: 'message', conversationId: 'thread-1' }, 'viewer'))
      .toEqual({ href: { pathname: '/messages/[id]', params: { id: 'thread-1' } }, path: '/messages/thread-1' });
  });

  it('ignores notifications for another account, missing data, and untrusted paths', () => {
    expect(notificationDestination({ recipientId: 'other', kind: 'message', conversationId: 'thread-1' }, 'viewer')).toBeUndefined();
    expect(notificationDestination(undefined, 'viewer')).toBeUndefined();
    expect(notificationDestination({ recipientId: 'viewer', kind: 'message', conversationId: '../profile/settings' }, 'viewer')).toBeUndefined();
    expect(notificationDestination({ recipientId: 'viewer', url: 'https://example.com' }, 'viewer')).toBeUndefined();
  });

  it('uses existing post and notification screens for connection and post alerts', () => {
    expect(notificationDestination({ recipientId: 'viewer', kind: 'post_comment', postId: 'post-1' }, 'viewer'))
      .toEqual({ href: { pathname: '/posts/[id]', params: { id: 'post-1' } }, path: '/posts/post-1' });
    expect(notificationDestination({ recipientId: 'viewer', kind: 'post_mention', postId: 'post-1' }, 'viewer'))
      .toEqual({ href: { pathname: '/posts/[id]', params: { id: 'post-1' } }, path: '/posts/post-1' });
    expect(notificationDestination({ recipientId: 'viewer', kind: 'connection_request' }, 'viewer'))
      .toEqual({ href: '/(tabs)/notifications', path: '/notifications' });
    expect(notificationDestination({ recipientId: 'viewer', kind: 'connection_request', requestId: 'request-1', reminder: '1' }, 'viewer'))
      .toEqual({ href: { pathname: '/(tabs)/grow', params: { section: 'requests' } }, path: '/grow' });
  });
});
