import { UnauthorizedException } from '@nestjs/common';
import { MessageType, NotificationType, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('push notifications', () => {
  const deviceToken = 'ExpoPushToken[example-device]';
  const db = {
    $queryRaw: jest.fn(),
    refreshToken: { findFirst: jest.fn() },
    pushDevice: { upsert: jest.fn(), findMany: jest.fn() },
    notification: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  };
  const service = new NotificationsService(db as unknown as PrismaService);
  const provider = process.env.PUSH_PROVIDER;

  beforeEach(() => jest.resetAllMocks());
  afterEach(() => {
    if (provider === undefined) delete process.env.PUSH_PROVIDER;
    else process.env.PUSH_PROVIDER = provider;
    jest.restoreAllMocks();
  });

  it('registers a device only to a valid session owned by the signed-in account', async () => {
    db.refreshToken.findFirst.mockResolvedValueOnce({ id: 'session' });
    await service.registerPushToken('viewer', 'session', deviceToken, 'ios');
    expect(db.refreshToken.findFirst).toHaveBeenCalledWith({
      where: { id: 'session', userId: 'viewer', revokedAt: null, expiresAt: { gt: expect.any(Date) } },
      select: { id: true },
    });
    expect(db.pushDevice.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { token: deviceToken },
      create: { userId: 'viewer', sessionId: 'session', token: deviceToken, platform: 'ios', supportsChatGroups: false },
      update: { userId: 'viewer', sessionId: 'session', lastSeenAt: expect.any(Date), platform: 'ios', supportsChatGroups: false },
    }));

    await expect(service.registerPushToken('viewer', undefined, deviceToken, 'ios')).rejects.toBeInstanceOf(UnauthorizedException);
    db.refreshToken.findFirst.mockResolvedValueOnce(null);
    await expect(service.registerPushToken('viewer', 'expired-session', deviceToken, 'ios')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.pushDevice.upsert).toHaveBeenCalledTimes(1);
  });

  it.each<[MessageType, string]>([
    [MessageType.TEXT, 'Sent you a message.'],
    [MessageType.PHOTO, 'Sent you a photo.'],
    [MessageType.GIF, 'Sent you a GIF.'],
    [MessageType.POST_SHARE, 'Shared a post with you.'],
  ])('names the sender in a %s alert and sends only routing data', async (type, body) => {
    process.env.PUSH_PROVIDER = 'expo';
    db.pushDevice.findMany.mockResolvedValue([{ token: deviceToken, userId: 'viewer' }]);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);

    await service.sendMessagePush(['viewer'], { conversationId: 'thread-1', type, senderName: 'Bryson Hannah' });

    expect(db.pushDevice.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['viewer'] }, session: { is: { revokedAt: null, expiresAt: { gt: expect.any(Date) } } } },
      select: { token: true, userId: true },
    });
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options?.body as string)).toEqual([{
      to: deviceToken, sound: 'default', title: 'Bryson Hannah', body,
      data: { kind: 'message', conversationId: 'thread-1', recipientId: 'viewer' },
    }]);
  });

  it('sends group pushes only to devices that support group chats', async () => {
    process.env.PUSH_PROVIDER = 'expo';
    db.pushDevice.findMany.mockResolvedValue([{ token: deviceToken, userId: 'viewer' }]);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);
    await service.sendMessagePush(['viewer'], { conversationId: 'group-1', type: MessageType.PHOTO, senderName: 'Bryson Hannah' }, true);
    expect(db.pushDevice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ supportsChatGroups: true }),
    }));
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual([{
      to: deviceToken, sound: 'default', title: 'Bryson Hannah', body: 'Sent a photo in your group chat.',
      data: { kind: 'message', conversationId: 'group-1', recipientId: 'viewer' },
    }]);
  });

  it.each<[NotificationType, string, Record<string, string>]>([
    [NotificationType.CONNECTION_REQUEST, 'Sent you a connection request.', { kind: 'connection_request', requestId: 'request' }],
    [NotificationType.CONNECTION_ACCEPTED, 'Accepted your connection request.', { kind: 'connection_accepted', requestId: 'request' }],
    [NotificationType.POST_LIKE, 'Liked your post.', { kind: 'post_like', postId: 'post' }],
    [NotificationType.POST_LIKE, 'Reacted to your post.', { kind: 'post_like', postId: 'post' }],
    [NotificationType.POST_COMMENT, 'Commented on your post.', { kind: 'post_comment', postId: 'post' }],
  ])('names the actor in a %s push without changing the stored notification', async (type, action, pushData) => {
    process.env.PUSH_PROVIDER = 'expo';
    db.pushDevice.findMany.mockResolvedValue([{ token: deviceToken, userId: 'viewer' }]);
    db.notification.create.mockResolvedValue({
      id: 'notice', actor: { username: 'bryson', profile: { firstName: ' Bryson ', lastName: 'Hannah' } },
    });
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);

    await expect(service.create('viewer', type, 'Existing title', 'Existing body', 'entity', {
      actorId: 'peer', pushAction: action, pushData,
    })).resolves.toEqual({ id: 'notice' });
    expect(db.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { userId: 'viewer', type, title: 'Existing title', body: 'Existing body', entityId: 'entity', actorId: 'peer' },
    }));
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual([{
      to: deviceToken, sound: 'default', title: 'Bryson Hannah', body: action,
      data: { ...pushData, recipientId: 'viewer' },
    }]);
  });

  it('uses a username for a profile without a name and falls back to the original copy if the actor is unavailable', async () => {
    process.env.PUSH_PROVIDER = 'expo';
    db.pushDevice.findMany.mockResolvedValue([{ token: deviceToken, userId: 'viewer' }]);
    db.notification.create.mockResolvedValueOnce({ actor: { username: ' bryson ', profile: null } }).mockResolvedValueOnce({ actor: null });
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);
    const details = { actorId: 'peer', pushAction: 'Liked your post.' };
    await service.create('viewer', NotificationType.POST_LIKE, 'New like', 'Someone liked your post.', 'post', details);
    await service.create('viewer', NotificationType.POST_LIKE, 'New like', 'Someone liked your post.', 'post', details);
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options?.body as string)[0])).toEqual([
      expect.objectContaining({ title: 'bryson', body: 'Liked your post.' }),
      expect.objectContaining({ title: 'New like', body: 'Someone liked your post.' }),
    ]);
  });

  it('reuses the conversation alert for the first message of the next unread batch', async () => {
    const tx = db as unknown as Prisma.TransactionClient;
    const createdAt = new Date('2026-12-26T18:00:00Z');
    const message = { conversationId: 'thread', senderId: 'peer', content: 'First', createdAt };
    const key = { userId: 'viewer', type: NotificationType.MESSAGE, entityId: 'thread' };
    db.notification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'notice' });
    await service.recordMessage(tx, ['viewer'], { ...message, type: MessageType.TEXT });
    expect(db.notification.create).toHaveBeenCalledWith({
      data: { ...key, actorId: 'peer', createdAt, isRead: false, title: 'New message', body: 'First' },
    });
    const later = new Date('2026-12-26T18:01:00Z');
    await service.recordMessage(tx, ['viewer'], { ...message, type: MessageType.PHOTO, createdAt: later });
    expect(db.notification.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: key }));
    expect(db.notification.update).toHaveBeenCalledWith({
      where: { id: 'notice' },
      data: {
        title: 'New photo message', body: 'A connection sent you a photo.', actorId: 'peer', createdAt: later, isRead: false,
      },
    });
    expect(db.notification.create).toHaveBeenCalledTimes(1);
    expect(db.pushDevice.findMany).not.toHaveBeenCalled();
  });
});
