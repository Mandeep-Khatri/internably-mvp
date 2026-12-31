import { NotificationType } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { requestReminderDates } from './connection-request-reminders.service';
import { ConnectionsService } from './connections.service';

describe('Connection request lifecycle', () => {
  const pending = { id: 'request', fromUserId: 'sender', toUserId: 'recipient', status: 'PENDING' };
  const tx = {
    $queryRaw: jest.fn(),
    block: { findFirst: jest.fn() },
    connection: { upsert: jest.fn() },
    connectionRequest: { findUnique: jest.fn(), upsert: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn(), deleteMany: jest.fn() },
    connectionRequestReminder: { deleteMany: jest.fn() },
    notification: { deleteMany: jest.fn() },
  };
  const prisma = { $transaction: (fn: (transaction: typeof tx) => unknown) => fn(tx) };
  const notifications = { recordActivity: jest.fn(), sendActivityPush: jest.fn(), create: jest.fn() };
  const service = new ConnectionsService(prisma as unknown as PrismaService, notifications as unknown as NotificationsService);

  beforeEach(() => {
    jest.resetAllMocks();
    tx.$queryRaw.mockResolvedValue([{ id: 'sender' }, { id: 'recipient' }]);
    tx.connectionRequest.updateMany.mockResolvedValue({ count: 1 });
    tx.connectionRequest.deleteMany.mockResolvedValue({ count: 1 });
    tx.connectionRequest.findUniqueOrThrow.mockResolvedValue(pending);
  });

  it('creates the two reminder jobs alongside the initial connection request and alert', async () => {
    tx.connectionRequest.findUnique.mockResolvedValueOnce(null);
    tx.connectionRequest.upsert.mockResolvedValueOnce(pending);
    notifications.recordActivity.mockResolvedValueOnce({ userId: 'recipient' });
    await expect(service.request('sender', 'recipient')).resolves.toEqual(pending);
    const [{ create }] = tx.connectionRequest.upsert.mock.calls[0];
    expect(create.reminders.create).toEqual(requestReminderDates(create.createdAt));
    expect(notifications.recordActivity).toHaveBeenCalledWith(tx, expect.objectContaining({ type: NotificationType.CONNECTION_REQUEST }));
    expect(notifications.sendActivityPush).toHaveBeenCalledTimes(1);
  });

  it('leaves the reminder timing and initial alert alone on duplicate sends', async () => {
    tx.connectionRequest.findUnique.mockResolvedValueOnce(pending);
    await expect(service.request('sender', 'recipient')).resolves.toEqual(pending);
    expect(tx.connectionRequest.upsert).not.toHaveBeenCalled();
    expect(notifications.recordActivity).not.toHaveBeenCalled();
    expect(notifications.sendActivityPush).not.toHaveBeenCalled();
  });

  it.each(['accept', 'decline'] as const)('removes scheduled and in-app reminders when the recipient chooses %s', async (action) => {
    await service[action]('recipient', 'request');
    expect(tx.connectionRequestReminder.deleteMany).toHaveBeenCalledWith({ where: { requestId: 'request' } });
    expect(tx.notification.deleteMany).toHaveBeenCalledWith({
      where: { entityId: 'request', userId: 'recipient', type: NotificationType.CONNECTION_REQUEST_REMINDER },
    });
  });

  it('removes the pending request, cascading to scheduled reminders, and clears its in-app alerts on withdrawal', async () => {
    await service.withdraw('sender', 'request');
    expect(tx.connectionRequest.deleteMany).toHaveBeenCalledWith({ where: { id: 'request', fromUserId: 'sender', status: 'PENDING' } });
    expect(tx.notification.deleteMany).toHaveBeenCalledWith({
      where: {
        entityId: 'request', actorId: 'sender',
        type: { in: [NotificationType.CONNECTION_REQUEST, NotificationType.CONNECTION_REQUEST_REMINDER] },
      },
    });
  });
});
