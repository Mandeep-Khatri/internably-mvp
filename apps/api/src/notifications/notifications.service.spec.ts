import { UnauthorizedException } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('push notifications', () => {
  const deviceToken = 'ExpoPushToken[example-device]';
  const db = {
    refreshToken: { findFirst: jest.fn() },
    pushDevice: { upsert: jest.fn(), findMany: jest.fn() },
    notification: { create: jest.fn() },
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
      create: { userId: 'viewer', sessionId: 'session', token: deviceToken, platform: 'ios' },
      update: { userId: 'viewer', sessionId: 'session', lastSeenAt: expect.any(Date), platform: 'ios' },
    }));

    await expect(service.registerPushToken('viewer', undefined, deviceToken, 'ios')).rejects.toBeInstanceOf(UnauthorizedException);
    db.refreshToken.findFirst.mockResolvedValueOnce(null);
    await expect(service.registerPushToken('viewer', 'expired-session', deviceToken, 'ios')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.pushDevice.upsert).toHaveBeenCalledTimes(1);
  });

  it('sends a generic lock-screen alert scoped to the recipient and conversation', async () => {
    process.env.PUSH_PROVIDER = 'expo';
    db.notification.create.mockResolvedValue({ id: 'notice' });
    db.pushDevice.findMany.mockResolvedValue([{ token: deviceToken, userId: 'viewer' }]);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);

    await service.createMany([{
      userId: 'viewer', type: NotificationType.MESSAGE, title: 'New message', body: 'Private message preview',
      entityId: 'thread-1', pushData: { kind: 'message', conversationId: 'thread-1' },
    }]);

    expect(db.pushDevice.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['viewer'] }, session: { is: { revokedAt: null, expiresAt: { gt: expect.any(Date) } } } },
      select: { token: true, userId: true },
    });
    expect(db.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ body: 'Private message preview' }),
    }));
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options?.body as string)).toEqual([{
      to: deviceToken, sound: 'default', title: 'Internably', body: 'You have a new message.',
      data: { kind: 'message', conversationId: 'thread-1', recipientId: 'viewer' },
    }]);
  });
});
