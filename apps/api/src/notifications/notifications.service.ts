import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type NotificationDetails = {
  actorId?: string;
  pushData?: Record<string, string>;
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      include: {
        actor: {
          select: {
            username: true,
            profile: { select: { firstName: true, lastName: true, avatarUrl: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  read(userId: string, id: string) {
    return this.prisma.notification.updateMany({
      where: { id, userId },
      data: { isRead: true },
    });
  }

  readAll(userId: string) {
    return this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
  }

  async registerPushToken(userId: string, sessionId: string | undefined, token: string, platform?: string) {
    if (!sessionId) throw new UnauthorizedException('Refresh your session to enable push notifications');
    const session = await this.prisma.refreshToken.findFirst({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!session) throw new UnauthorizedException('Refresh your session to enable push notifications');

    return this.prisma.pushDevice.upsert({
      where: { token },
      update: {
        userId,
        sessionId,
        platform,
        lastSeenAt: new Date(),
      },
      create: {
        userId,
        sessionId,
        token,
        platform,
      },
      select: { id: true },
    });
  }

  removePushToken(userId: string, token: string) {
    return this.prisma.pushDevice.deleteMany({
      where: { userId, token },
    });
  }

  async create(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    entityId?: string,
    details?: NotificationDetails,
  ) {
    const notification = await this.prisma.notification.create({
      data: {
        userId,
        type,
        title,
        body,
        entityId,
        actorId: details?.actorId,
      },
    });
    await this.sendPushToUsers([userId], title, body, details?.pushData);
    return notification;
  }

  async createMany(
    entries: Array<NotificationDetails & {
      userId: string;
      type: NotificationType;
      title: string;
      body: string;
      entityId?: string;
    }>,
  ) {
    if (entries.length === 0) return { count: 0 };
    const created = await Promise.all(
      entries.map((entry) =>
        this.prisma.notification.create({
          data: {
            userId: entry.userId,
            type: entry.type,
            title: entry.title,
            body: entry.body,
            entityId: entry.entityId,
            actorId: entry.actorId,
          },
        }),
      ),
    );

    for (const entry of entries) {
      await this.sendPushToUsers([entry.userId], entry.title, entry.body, entry.pushData);
    }
    return { count: created.length };
  }

  private async sendPushToUsers(
    userIds: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ) {
    if (userIds.length === 0) return;
    const provider = (process.env.PUSH_PROVIDER || 'mock').toLowerCase();
    const devices = await this.prisma.pushDevice.findMany({
      where: {
        userId: { in: userIds },
        session: { is: { revokedAt: null, expiresAt: { gt: new Date() } } },
      },
      select: { token: true, userId: true },
    });
    if (devices.length === 0) return;

    if (provider !== 'expo') {
      this.logger.debug(`Push delivery disabled for ${devices.length} device(s)`);
      return;
    }

    const privateMessage = data?.kind === 'message';
    const messages = devices.map(({ token, userId }) => ({
      to: token,
      sound: 'default',
      title: privateMessage ? 'Internably' : title,
      body: privateMessage ? 'You have a new message.' : body,
      data: { ...data, recipientId: userId },
    }));

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const accessToken = process.env.EXPO_PUSH_ACCESS_TOKEN;
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers,
        body: JSON.stringify(messages),
      });
      if (!response.ok) {
        this.logger.warn(`Expo push delivery returned HTTP ${response.status}`);
        return;
      }
      const { data: tickets } = await response.json() as { data?: Array<{ status: string }> };
      const rejected = Array.isArray(tickets) ? tickets.filter((ticket) => ticket.status === 'error').length : 0;
      if (rejected) this.logger.warn(`Expo rejected ${rejected} push notification(s)`);
    } catch {
      this.logger.warn('Could not reach the Expo push service');
    }
  }
}
