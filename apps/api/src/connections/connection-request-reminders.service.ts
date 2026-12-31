import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const CHECK_INTERVAL_MS = 60_000;
const BATCH_SIZE = 25;
const HOUR_MS = 60 * 60 * 1000;
const REMINDER_HOURS = [24, 72] as const;

export function requestReminderDates(sentAt: Date) {
  return REMINDER_HOURS.map((hours) => ({ hours, dueAt: new Date(sentAt.getTime() + hours * HOUR_MS) }));
}

type PendingRequest = { id: string; fromUserId: string; toUserId: string };

@Injectable()
export class ConnectionRequestRemindersService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ConnectionRequestRemindersService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => this.check(), CHECK_INTERVAL_MS);
    this.timer.unref();
    this.check();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  private check() {
    if (this.running) return;
    this.running = this.deliverDueReminders()
      .catch((error: unknown) => {
        this.logger.error('Could not process connection request reminders', error instanceof Error ? error.stack : undefined);
      })
      .finally(() => { this.running = undefined; });
  }

  async deliverDueReminders(now = new Date()) {
    const alerts = await this.prisma.$transaction(async (tx) => {
      // Lock requests before modifying their reminders, matching the order used when resolving them.
      const due = await tx.$queryRaw<PendingRequest[]>`
        SELECT request."id", request."fromUserId", request."toUserId"
        FROM "ConnectionRequestReminder" AS reminder
        JOIN "ConnectionRequest" AS request ON request."id" = reminder."requestId"
        WHERE request."status" = 'PENDING' AND reminder."dueAt" <= ${now}
        ORDER BY reminder."dueAt", request."id"
        LIMIT ${BATCH_SIZE}
        FOR NO KEY UPDATE OF request SKIP LOCKED
      `;
      const alerts: Array<{ requestId: string; notification: Awaited<ReturnType<NotificationsService['recordActivity']>> }> = [];
      for (const request of new Map(due.map((row) => [row.id, row])).values()) {
        // If both reminders came due during downtime, deliver one alert for that request.
        const { count } = await tx.connectionRequestReminder.deleteMany({
          where: { requestId: request.id, dueAt: { lte: now } },
        });
        if (!count) continue;
        const notification = await this.notifications.recordActivity(tx, {
          userId: request.toUserId,
          actorId: request.fromUserId,
          entityId: request.id,
          type: NotificationType.CONNECTION_REQUEST_REMINDER,
          title: 'Pending connection request',
          body: 'You still have a connection request waiting for a response.',
        });
        alerts.push({ requestId: request.id, notification });
      }
      return alerts;
    });

    await Promise.all(alerts.map(async ({ requestId, notification }) => {
      try {
        await this.notifications.sendActivityPush(notification, {
          pushAction: 'Their connection request is still pending.',
          pushData: { kind: 'connection_request', requestId, reminder: '1' },
        });
      } catch {
        this.logger.warn('Could not send a connection request reminder push');
      }
    }));
  }
}
