import { NotificationType } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ConnectionRequestRemindersService, requestReminderDates } from './connection-request-reminders.service';

describe('Connection request reminders', () => {
  const sentAt = new Date('2026-12-28T21:00:00.000Z');

  it('schedules both reminders relative to the request, including across a date boundary', () => {
    expect(requestReminderDates(sentAt)).toEqual([
      { hours: 24, dueAt: new Date('2026-12-29T21:00:00.000Z') },
      { hours: 72, dueAt: new Date('2026-12-31T21:00:00.000Z') },
    ]);
  });

  it('records an alert once for a pending request, even when both reminders are overdue', async () => {
    const now = new Date('2027-01-01T21:00:00.000Z');
    const request = { id: 'request', fromUserId: 'sender', toUserId: 'recipient' };
    const alert = { userId: 'recipient', title: 'Pending connection request', body: 'You still have a connection request waiting for a response.' };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValueOnce([request, request]).mockResolvedValueOnce([]),
      connectionRequestReminder: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const recordActivity = jest.fn().mockResolvedValue(alert);
    const sendActivityPush = jest.fn();
    const db = { $transaction: async (run: (transaction: typeof tx) => Promise<unknown>) => {
      const result = await run(tx);
      expect(sendActivityPush).toHaveBeenCalledTimes(tx.$queryRaw.mock.calls.length - 1);
      return result;
    } };
    const service = new ConnectionRequestRemindersService(
      db as unknown as PrismaService,
      { recordActivity, sendActivityPush } as unknown as NotificationsService,
    );
    await service.deliverDueReminders(now);
    await service.deliverDueReminders(now);

    const [query, cutoff] = tx.$queryRaw.mock.calls[0];
    expect((query as TemplateStringsArray).join('?')).toContain(`"status" = 'PENDING' AND reminder."dueAt" <=`);
    expect((query as TemplateStringsArray).join('?')).toContain('SKIP LOCKED');
    expect(cutoff).toBe(now);
    expect(tx.connectionRequestReminder.deleteMany).toHaveBeenCalledWith({ where: { requestId: 'request', dueAt: { lte: now } } });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(tx, expect.objectContaining({
      userId: 'recipient', actorId: 'sender', entityId: 'request', type: NotificationType.CONNECTION_REQUEST_REMINDER,
    }));
    expect(sendActivityPush).toHaveBeenCalledTimes(1);
    expect(sendActivityPush).toHaveBeenCalledWith(alert, expect.objectContaining({
      pushData: { kind: 'connection_request', requestId: 'request', reminder: '1' },
    }));
  });
});
