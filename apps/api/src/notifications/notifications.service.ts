import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { MessageType, NotificationType, type Message, type Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type NotificationDetails = {
  actorId?: string;
  pushData?: Record<string, string>;
  pushAction?: string;
};

type ActivityNotificationInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityId?: string;
  actorId?: string;
};

const actorNameSelect = {
  username: true,
  profile: { select: { firstName: true, lastName: true } },
} as const;

export function notificationActorName(actor?: {
  username?: string | null;
  profile?: { firstName?: string | null; lastName?: string | null } | null;
} | null) {
  const profileName = [actor?.profile?.firstName, actor?.profile?.lastName]
    .map((name) => name?.trim()).filter(Boolean).join(' ');
  const name = profileName || actor?.username?.trim();
  return name && [...name.replace(/\s+/g, ' ')].slice(0, 80).join('');
}

const messagePushActions: Record<MessageType, { direct: string; group: string }> = {
  TEXT: { direct: 'Sent you a message.', group: 'Sent a message in your group chat.' },
  PHOTO: { direct: 'Sent you a photo.', group: 'Sent a photo in your group chat.' },
  GIF: { direct: 'Sent you a GIF.', group: 'Sent a GIF in your group chat.' },
  POST_SHARE: { direct: 'Shared a post with you.', group: 'Shared a post in your group chat.' },
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, includeGroups = true) {
    // Group historical message alerts before applying the list limit.
    const recent = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH latest_message_alerts AS (
        SELECT DISTINCT ON ("entityId") "id", "createdAt"
        FROM "Notification"
        WHERE "userId" = ${userId} AND "type" = 'MESSAGE' AND "entityId" IS NOT NULL
          AND (${includeGroups} OR NOT EXISTS (
            SELECT 1 FROM "Conversation" c WHERE c.id = "Notification"."entityId" AND c."groupKey" IS NOT NULL
          ))
        ORDER BY "entityId", "createdAt" DESC, "id" DESC
      )
      SELECT "id" FROM (
        SELECT "id", "createdAt" FROM latest_message_alerts
        UNION ALL
        SELECT "id", "createdAt" FROM "Notification"
        WHERE "userId" = ${userId} AND ("type" <> 'MESSAGE' OR "entityId" IS NULL)
      ) AS alerts
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT 100
    `;
    if (!recent.length) return [];
    return this.prisma.notification.findMany({
      where: { userId, id: { in: recent.map(({ id }) => id) } },
      include: {
        actor: {
          select: {
            username: true,
            profile: { select: { firstName: true, lastName: true, avatarUrl: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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

  async registerPushToken(userId: string, sessionId: string | undefined, token: string, platform?: string, supportsChatGroups = false) {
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
        supportsChatGroups,
        lastSeenAt: new Date(),
      },
      create: {
        userId,
        sessionId,
        token,
        platform,
        supportsChatGroups,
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
    const { actor, ...notification } = await this.recordActivity(this.prisma, {
      userId, type, title, body, entityId, actorId: details?.actorId,
    });
    await this.sendActivityPush({ userId, title, body, actor }, details);
    return notification;
  }

  recordActivity(db: Pick<Prisma.TransactionClient, 'notification'>, data: ActivityNotificationInput) {
    return db.notification.create({ data, include: { actor: { select: actorNameSelect } } });
  }

  async sendActivityPush(
    { userId, title, body, actor }: {
      userId: string;
      title: string;
      body: string;
      actor: Parameters<typeof notificationActorName>[0];
    },
    details?: Pick<NotificationDetails, 'pushAction' | 'pushData'>,
  ) {
    const action = details?.pushAction;
    const name = action ? notificationActorName(actor) : undefined;
    const push = name && action ? { title: name, body: action } : { title, body };
    await this.sendPushToUsers([userId], push.title, push.body, details?.pushData);
  }

  async recordMessage(
    tx: Prisma.TransactionClient,
    recipients: string[],
    message: Pick<Message, 'conversationId' | 'senderId' | 'type' | 'content' | 'createdAt'>,
  ) {
    let title = 'New message';
    let body = message.content.length > 80 ? message.content.slice(0, 80) + '...' : message.content;
    if (message.type === MessageType.POST_SHARE) {
      title = 'New shared post';
      body = 'A connection shared a post with you.';
    } else if (message.type === MessageType.PHOTO) {
      title = 'New photo message';
      body = 'A connection sent you a photo.';
    } else if (message.type === MessageType.GIF) {
      title = 'New GIF message';
      body = 'A connection sent you a GIF.';
    }

    for (const userId of recipients) {
      const key = { userId, type: NotificationType.MESSAGE, entityId: message.conversationId };
      const latest = await tx.notification.findFirst({
        where: key,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      const data = { title, body, actorId: message.senderId, createdAt: message.createdAt, isRead: false };
      if (latest) {
        await tx.notification.update({ where: { id: latest.id }, data });
      } else {
        await tx.notification.create({ data: { ...key, ...data } });
      }
    }
  }

  sendMessagePush(
    recipients: string[],
    message: { conversationId: string; type: MessageType; senderName?: string },
    group = false,
  ) {
    const { conversationId, type, senderName } = message;
    const action = messagePushActions[type][group ? 'group' : 'direct'];
    return this.sendPushToUsers(
      recipients, senderName || 'Internably', senderName ? action : 'You have a new message.',
      { kind: 'message', conversationId }, group,
    );
  }

  private async sendPushToUsers(
    userIds: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
    group = false,
  ) {
    if (userIds.length === 0) return;
    const provider = (process.env.PUSH_PROVIDER || 'mock').toLowerCase();
    const devices = await this.prisma.pushDevice.findMany({
      where: {
        userId: { in: userIds },
        session: { is: { revokedAt: null, expiresAt: { gt: new Date() } } },
        ...(group && { supportsChatGroups: true }),
      },
      select: { token: true, userId: true },
    });
    if (devices.length === 0) return;

    if (provider !== 'expo') {
      this.logger.debug(`Push delivery disabled for ${devices.length} device(s)`);
      return;
    }

    const messages = devices.map(({ token, userId }) => ({
      to: token,
      sound: 'default',
      title,
      body,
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
