import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { MessagesGateway } from './messages.gateway';
import { MessagesService } from './messages.service';
import { MessageAccessService } from './message-access.service';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkxoAAAAASUVORK5CYII=';

describe('MessagesService', () => {
  const transaction = { $queryRaw: jest.fn(), notification: { deleteMany: jest.fn() } };
  const prisma = {
    $transaction: jest.fn(),
    block: { findFirst: jest.fn() },
    connection: { findUnique: jest.fn() },
    conversation: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    conversationMember: { findUnique: jest.fn(), updateMany: jest.fn() },
    message: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      groupBy: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    messagePhoto: { findFirst: jest.fn() },
    messageReaction: { upsert: jest.fn(), findMany: jest.fn() },
    post: { findUnique: jest.fn() },
  };
  const notifications = { createMany: jest.fn() };
  const gateway = { emitMessage: jest.fn(), emitRead: jest.fn(), emitHistoryCleared: jest.fn(), emitMessageChanged: jest.fn() };

  let service: MessagesService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((run) => run(transaction));
    prisma.conversationMember.findUnique.mockResolvedValue({ historyClearedAt: null });
    service = new MessagesService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
      gateway as unknown as MessagesGateway,
      new MessageAccessService(prisma as unknown as PrismaService),
    );
  });

  it('edits the sender’s own visible text, preserves its send timestamp, and updates both clients', async () => {
    const cutoff = new Date('2026-12-07T12:00:00Z');
    const members = [{ userId: 'viewer' }, { userId: 'peer' }];
    const edited = { id: 'message', content: 'New text', editedAt: new Date() };
    prisma.conversationMember.findUnique.mockResolvedValueOnce({ historyClearedAt: cutoff });
    prisma.conversation.findUnique.mockResolvedValueOnce({ members });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    prisma.block.findFirst.mockResolvedValueOnce(null);
    prisma.message.update.mockResolvedValueOnce(edited);

    await expect(service.editMessage('viewer', 'thread', 'message', { content: ' New text ' })).resolves.toEqual(edited);
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'message', conversationId: 'thread', senderId: 'viewer', type: 'TEXT', createdAt: { gt: cutoff } },
      data: { content: 'New text', editedAt: expect.any(Date) },
      select: { id: true, content: true, editedAt: true },
    });
    expect(gateway.emitMessageChanged).toHaveBeenCalledWith(['viewer', 'peer'], 'thread');
    expect(notifications.createMany).not.toHaveBeenCalled();
  });

  it('updates both chat participants after reacting to a visible message', async () => {
    const cutoff = new Date('2026-12-07T12:00:00Z');
    prisma.conversationMember.findUnique.mockResolvedValueOnce({ historyClearedAt: cutoff });
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    prisma.block.findFirst.mockResolvedValueOnce(null);
    prisma.message.findFirst.mockResolvedValueOnce({ id: 'message' });
    prisma.messageReaction.findMany.mockResolvedValueOnce([{ userId: 'viewer', kind: 'LAUGH' }]);

    await expect(service.react('viewer', 'thread', 'message', 'LAUGH')).resolves.toEqual({
      myReaction: 'LAUGH',
      reactionCounts: { LAUGH: 1 },
    });
    expect(prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'message', conversationId: 'thread', createdAt: { gt: cutoff } },
    }));
    expect(gateway.emitMessageChanged).toHaveBeenCalledWith(['viewer', 'peer'], 'thread');
  });

  it('rejects a message reaction from a nonmember before writing it', async () => {
    prisma.conversationMember.findUnique.mockResolvedValueOnce(null);

    await expect(service.react('outsider', 'thread', 'message', 'LOVE')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.messageReaction.upsert).not.toHaveBeenCalled();
    expect(gateway.emitMessageChanged).not.toHaveBeenCalled();
  });

  it('stores a GIF ID in the private conversation and notifies its recipient', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    prisma.block.findFirst.mockResolvedValueOnce(null);
    const message = { id: 'message', type: 'GIF', content: 'Sent a GIF', gifId: 'gif123' };
    prisma.message.create.mockResolvedValueOnce(message);
    notifications.createMany.mockResolvedValueOnce(undefined);

    await expect(service.sendGif('viewer', 'thread', 'gif123')).resolves.toEqual(message);
    expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { conversationId: 'thread', senderId: 'viewer', type: 'GIF', content: 'Sent a GIF', gifId: 'gif123' },
    }));
    expect(gateway.emitMessage).toHaveBeenCalledWith(['peer'], expect.objectContaining({
      conversationId: 'thread', messageId: 'message', type: 'GIF',
    }));
    expect(notifications.createMany).toHaveBeenCalledWith([expect.objectContaining({ userId: 'peer', entityId: 'thread' })]);
  });

  it('rejects a GIF send when the sender is outside the conversation', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });

    await expect(service.sendGif('outsider', 'thread', 'gif123')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('rejects a blank edit or an edit after a participant blocks the sender', async () => {
    await expect(service.editMessage('viewer', 'thread', 'message', { content: '  ' })).rejects.toBeInstanceOf(BadRequestException);

    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    prisma.block.findFirst.mockResolvedValueOnce({ id: 'block' });
    await expect(service.editMessage('viewer', 'thread', 'message', { content: 'Edited' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(gateway.emitMessageChanged).not.toHaveBeenCalled();
  });

  it('deletes an owned message from the thread for both participants, even if they disconnected', async () => {
    const members = [{ userId: 'viewer' }, { userId: 'peer' }];
    prisma.message.delete.mockResolvedValueOnce({ conversation: { members } });

    await expect(service.deleteMessage('viewer', 'thread', 'message')).resolves.toEqual({ ok: true });
    expect(prisma.message.delete).toHaveBeenCalledWith({
      where: { id: 'message', conversationId: 'thread', senderId: 'viewer' },
      select: { conversation: { select: { members: { select: { userId: true } } } } },
    });
    expect(prisma.connection.findUnique).not.toHaveBeenCalled();
    expect(gateway.emitMessageChanged).toHaveBeenCalledWith(['viewer', 'peer'], 'thread');
  });

  it('rejects deletion for nonmembers and for a message outside the sender’s scope', async () => {
    prisma.conversationMember.findUnique.mockResolvedValueOnce(null);
    await expect(service.deleteMessage('outsider', 'thread', 'message')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.message.delete).not.toHaveBeenCalled();

    prisma.message.delete.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025', clientVersion: '5.22.0',
    }));
    await expect(service.deleteMessage('viewer', 'thread', 'other-message')).rejects.toBeInstanceOf(NotFoundException);
    expect(gateway.emitMessageChanged).not.toHaveBeenCalled();
  });

  it('removes a cleared conversation from the inbox until a newer message arrives, without reviving old unread state', async () => {
    const cutoff = new Date('2026-12-07T12:00:00Z');
    const newer = new Date('2026-12-07T12:01:00Z');
    const members = [{ userId: 'viewer', historyClearedAt: cutoff }, { userId: 'peer', historyClearedAt: null }];
    prisma.conversation.findMany.mockResolvedValueOnce([
      { id: 'closed', members, messages: [{ senderId: 'peer', createdAt: cutoff }] },
      { id: 'reopened', members, messages: [{ senderId: 'viewer', createdAt: newer }] },
      { id: 'new-incoming', members, messages: [{ senderId: 'peer', createdAt: newer }] },
    ]);
    prisma.message.groupBy.mockResolvedValueOnce([
      { conversationId: 'reopened', _max: { createdAt: cutoff } },
      { conversationId: 'new-incoming', _max: { createdAt: newer } },
    ]);
    const inbox = await service.conversations('viewer');
    expect(inbox.map(({ id, hasUnread }) => [id, hasUnread])).toEqual([['reopened', false], ['new-incoming', true]]);
    expect(inbox[0].members[0]).not.toHaveProperty('historyClearedAt');
  });

  it('clears only the requester’s membership and related notifications, and notifies only their devices', async () => {
    const cutoff = new Date('2026-12-07T12:00:00Z');
    transaction.$queryRaw.mockResolvedValueOnce([{ historyClearedAt: cutoff }]);
    await expect(service.clearConversation('viewer', 'thread')).resolves.toEqual({ ok: true, clearedAt: cutoff.toISOString() });
    expect(transaction.$queryRaw).toHaveBeenCalledWith(expect.any(Array), 'viewer', 'thread');
    expect(transaction.notification.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'viewer', type: 'MESSAGE', entityId: 'thread', createdAt: { lte: cutoff } },
    });
    expect(gateway.emitHistoryCleared).toHaveBeenCalledTimes(1);
    expect(gateway.emitHistoryCleared).toHaveBeenCalledWith('viewer', 'thread', cutoff.toISOString());
  });

  it('rejects a nonmember’s clear request and leaves all notifications intact', async () => {
    transaction.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.clearConversation('outsider', 'thread')).rejects.toBeInstanceOf(NotFoundException);
    expect(transaction.notification.deleteMany).not.toHaveBeenCalled();
    expect(gateway.emitHistoryCleared).not.toHaveBeenCalled();
  });

  it('limits chat history, photo access, and read receipts to messages newer than the requester’s cutoff', async () => {
    const cutoff = new Date('2026-12-07T12:00:00Z');
    prisma.conversationMember.findUnique.mockResolvedValue({ historyClearedAt: cutoff });
    prisma.message.findMany.mockResolvedValueOnce([]);
    prisma.messagePhoto.findFirst.mockResolvedValueOnce(null);
    prisma.message.findFirst.mockResolvedValueOnce(null);
    await expect(service.messages('viewer', 'thread')).resolves.toEqual([]);
    await expect(service.photo('viewer', 'thread', 'old')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.markRead('viewer', 'thread', 'old')).rejects.toBeInstanceOf(NotFoundException);
    const scope = { conversationId: 'thread', createdAt: { gt: cutoff } };
    expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: scope }));
    expect(prisma.messagePhoto.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ message: expect.objectContaining(scope) }),
    }));
    expect(prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining(scope) }));
    expect(prisma.conversationMember.updateMany).not.toHaveBeenCalled();
  });

  it('detects an unread chat even if the most recent message was sent by the viewer', async () => {
    const old = new Date('2026-12-05T10:00:00Z');
    const incoming = new Date('2026-12-05T10:01:00Z');
    const latest = new Date('2026-12-05T10:02:00Z');
    prisma.conversation.findMany.mockResolvedValueOnce([
      { id: 'unread', members: [{ userId: 'viewer', lastReadAt: old }], messages: [{ senderId: 'viewer', createdAt: latest }] },
      { id: 'read', members: [{ userId: 'viewer', lastReadAt: incoming }], messages: [] },
      { id: 'empty', members: [{ userId: 'viewer', lastReadAt: null }], messages: [] },
    ]);
    prisma.message.groupBy.mockResolvedValueOnce([
      { conversationId: 'unread', _max: { createdAt: incoming } },
      { conversationId: 'read', _max: { createdAt: incoming } },
    ]);
    const result = await service.conversations('viewer');
    expect(result.map(({ hasUnread }) => hasUnread)).toEqual([true, false, false]);
    expect(prisma.message.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: { conversationId: { in: ['unread', 'read', 'empty'] }, senderId: { not: 'viewer' } },
    }));
  });

  it('advances only the reader’s cursor, through the specified message, without moving it backward', async () => {
    const createdAt = new Date('2026-12-05T10:01:00Z');
    prisma.message.findFirst.mockResolvedValue({ createdAt, conversation: { members: [{ userId: 'peer' }] } });
    prisma.conversationMember.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.markRead('viewer', 'thread', 'seen')).resolves.toEqual({ ok: true });
    await service.markRead('viewer', 'thread', 'seen');
    expect(prisma.message.findFirst).toHaveBeenCalledWith({
      where: { id: 'seen', conversationId: 'thread', senderId: { not: 'viewer' }, conversation: { members: { some: { userId: 'viewer' } } } },
      select: {
        createdAt: true,
        conversation: { select: { members: { where: { userId: { not: 'viewer' } }, select: { userId: true }, take: 2 } } },
      },
    });
    expect(prisma.conversationMember.updateMany).toHaveBeenCalledWith({
      where: {
        conversationId: 'thread', userId: 'viewer',
        AND: [
          { OR: [{ lastReadAt: null }, { lastReadAt: { lt: createdAt } }] },
          { OR: [{ historyClearedAt: null }, { historyClearedAt: { lt: createdAt } }] },
        ],
      },
      data: { lastReadAt: createdAt },
    });
    expect(gateway.emitRead).toHaveBeenCalledTimes(1);
    expect(gateway.emitRead).toHaveBeenCalledWith(['viewer', 'peer'], 'thread');
  });

  it('exposes only the other participant’s cursor in a private thread', async () => {
    const peerCursor = new Date('2026-12-07T12:00:00Z');
    const viewer = { userId: 'viewer', user: { id: 'viewer' }, lastReadAt: null };
    const peer = { userId: 'peer', user: { id: 'peer' }, lastReadAt: peerCursor };
    prisma.conversation.findFirst.mockResolvedValueOnce({ id: 'thread', members: [viewer, peer] });
    const result = await service.conversation('viewer', 'thread');
    expect(result.peerLastReadAt).toBe(peerCursor);
    expect(result.members).toEqual([{ userId: viewer.userId, user: viewer.user }, { userId: peer.userId, user: peer.user }]);
    expect(prisma.conversation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'thread', members: { some: { userId: 'viewer' } } },
    }));
    prisma.conversation.findFirst.mockResolvedValueOnce(null);
    await expect(service.conversation('nonmember', 'thread')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not broadcast a peer receipt in a conversation with more than two participants', async () => {
    const createdAt = new Date('2026-12-07T12:00:00Z');
    prisma.message.findFirst.mockResolvedValueOnce({ createdAt, conversation: { members: [{ userId: 'peer1' }, { userId: 'peer2' }] } });
    prisma.conversationMember.updateMany.mockResolvedValueOnce({ count: 1 });
    await service.markRead('viewer', 'thread', 'seen');
    expect(gateway.emitRead).toHaveBeenCalledWith(['viewer'], 'thread');
  });

  it('does not update the cursor when the requested message is outside the reader’s thread', async () => {
    prisma.message.findFirst.mockResolvedValueOnce(null);
    await expect(service.markRead('viewer', 'thread', 'unavailable')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.conversationMember.updateMany).not.toHaveBeenCalled();
    expect(gateway.emitRead).not.toHaveBeenCalled();
  });

  it('rejects conversations with users who are not accepted connections', async () => {
    prisma.connection.findUnique.mockResolvedValue(null);
    prisma.block.findFirst.mockResolvedValue(null);

    await expect(service.createConversation('user-a', 'user-b')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });

  it('sends photos with optional captions and never broadcasts the image bytes', async () => {
    prisma.conversation.findUnique.mockResolvedValue({ members: [{ userId: 'user-a' }, { userId: 'user-b' }] });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValue(null);
    prisma.message.create.mockResolvedValue({ id: 'message-1', type: 'PHOTO', content: '' });
    notifications.createMany.mockResolvedValue(undefined);

    await expect(service.sendPhoto('user-a', 'conversation-1', { imageBase64: PNG })).resolves.toEqual({
      id: 'message-1', type: 'PHOTO', content: '',
    });
    await service.sendPhoto('user-a', 'conversation-1', { imageBase64: PNG, content: ' Caption ' });
    expect(prisma.message.create).toHaveBeenLastCalledWith(expect.objectContaining({
      data: {
        conversationId: 'conversation-1', senderId: 'user-a', type: 'PHOTO', content: 'Caption',
        photo: { create: { mimeType: 'image/png', width: 1, height: 1, data: Buffer.from(PNG, 'base64') } },
      },
    }));
    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1', messageId: 'message-1', type: 'PHOTO',
      senderName: 'A connection', senderAvatarUrl: undefined,
    });
    expect(notifications.createMany).toHaveBeenCalledWith([expect.objectContaining({ body: 'A connection sent you a photo.' })]);
  });

  it('rejects photo sends from outsiders or blocked connections and rejects unsupported files', async () => {
    prisma.conversation.findUnique.mockResolvedValue({ members: [{ userId: 'user-a' }, { userId: 'user-b' }] });
    const dto = { imageBase64: PNG };
    await expect(service.sendPhoto('outsider', 'conversation-1', dto)).rejects.toBeInstanceOf(NotFoundException);
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValueOnce({ id: 'block-1' }).mockResolvedValue(null);
    await expect(service.sendPhoto('user-a', 'conversation-1', dto)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.sendPhoto('user-a', 'conversation-1', { imageBase64: 'bm90IGFuIGltYWdl' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('only fetches photo data for the given message, conversation and member', async () => {
    prisma.messagePhoto.findFirst
      .mockResolvedValueOnce({ mimeType: 'image/png', width: 1, height: 1, data: Buffer.from(PNG, 'base64') })
      .mockResolvedValueOnce(null);
    await expect(service.photo('user-a', 'conversation-1', 'message-1')).resolves.toEqual({
      mimeType: 'image/png', width: 1, height: 1, base64: PNG,
    });
    await expect(service.photo('outsider', 'conversation-1', 'message-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.messagePhoto.findFirst).toHaveBeenLastCalledWith({
      where: { messageId: 'message-1', message: { conversationId: 'conversation-1', conversation: { members: { some: { userId: 'outsider' } } } } },
      select: { mimeType: true, width: true, height: true, data: true },
    });
  });

  it('creates a post-share message for an accepted connection', async () => {
    prisma.conversation.findUnique.mockResolvedValue({
      id: 'conversation-1',
      members: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValue(null);
    prisma.post.findUnique.mockResolvedValue({ id: 'post-1' });
    prisma.message.create.mockResolvedValue({
      id: 'message-1',
      conversationId: 'conversation-1',
      senderId: 'user-a',
      type: 'POST_SHARE',
      content: 'Shared a post',
      sharedPostId: 'post-1',
      sharedPost: { id: 'post-1' },
    });
    notifications.createMany.mockResolvedValue(undefined);

    const result = await service.sendMessage('user-a', 'conversation-1', {
      sharedPostId: 'post-1',
    });

    expect(prisma.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'POST_SHARE',
          sharedPostId: 'post-1',
        }),
      }),
    );
    expect(notifications.createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: 'user-b',
        actorId: 'user-a',
        body: 'A connection shared a post with you.',
      }),
    ]);
    expect(result.sharedPostId).toBe('post-1');
    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1',
      messageId: 'message-1',
      type: 'POST_SHARE',
      senderName: 'A connection',
      senderAvatarUrl: undefined,
    });
  });

  it('only broadcasts notice fields to the message recipients', async () => {
    prisma.conversation.findUnique.mockResolvedValue({
      id: 'conversation-1',
      members: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValue(null);
    prisma.message.create.mockResolvedValue({
      id: 'message-2',
      type: 'TEXT',
      content: 'Private message',
      sender: { username: 'member', profile: { firstName: 'Test', lastName: 'Member' } },
    });
    await service.sendMessage('user-a', 'conversation-1', { content: 'Private message' });

    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1',
      messageId: 'message-2',
      type: 'TEXT',
      senderName: 'Test Member',
      senderAvatarUrl: undefined,
    });
  });

  it('rejects a share when either user has blocked the other', async () => {
    prisma.conversation.findUnique.mockResolvedValue({
      id: 'conversation-1',
      members: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValue({ id: 'block-1' });

    await expect(
      service.sendMessage('user-a', 'conversation-1', { sharedPostId: 'post-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(gateway.emitMessage).not.toHaveBeenCalled();
  });
});
