import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { MessagesGateway } from './messages.gateway';
import { MessagesService } from './messages.service';
import { MessageAccessService } from './message-access.service';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkxoAAAAASUVORK5CYII=';

describe('MessagesService', () => {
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
    conversationMember: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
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
    messageMention: { createMany: jest.fn(), deleteMany: jest.fn() },
    post: { findUnique: jest.fn() },
    user: { findMany: jest.fn() },
  };
  const transaction = {
    ...prisma,
    $queryRaw: jest.fn(),
    notification: { deleteMany: jest.fn(), updateMany: jest.fn() },
  };
  const notifications = { recordMessage: jest.fn(), sendMessagePush: jest.fn() };
  const findReplyTarget = jest.fn();
  const gateway = {
    emitMessage: jest.fn(), emitGroupMessage: jest.fn(), emitRead: jest.fn(),
    emitHistoryCleared: jest.fn(), emitMessageChanged: jest.fn(),
  };

  let service: MessagesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((run) => run(transaction));
    transaction.$queryRaw.mockImplementation((sql: TemplateStringsArray, _threadId: string, members: Prisma.Sql, cutoff?: Prisma.Sql) => {
      if (sql[0].includes('clock_timestamp')) return [{ now: new Date('2026-12-26T18:00:00Z') }];
      if (sql[1]?.includes('"groupKey" IS NOT NULL OR')) return [];
      if (sql[0].includes('FROM "Conversation"')) return [{ id: _threadId }];
      if (sql[0].includes('FROM "Message"')) return findReplyTarget(_threadId, members, cutoff);
      return members.values.map((userId) => ({ userId, lastReadAt: null, historyClearedAt: null }));
    });
    findReplyTarget.mockResolvedValue([]);
    transaction.notification.updateMany.mockResolvedValue({ count: 0 });
    notifications.sendMessagePush.mockResolvedValue(undefined);
    prisma.message.findFirst.mockResolvedValue(null);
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
    expect(notifications.recordMessage).not.toHaveBeenCalled();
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

  it('returns each reaction and profile for a member’s own visible group message', async () => {
    const historyClearedAt = new Date('2026-12-07T12:00:00Z');
    const reactions = [
      { kind: 'LOVE', user: { id: 'peer-a', profile: { firstName: 'Casey' } } },
      { kind: 'FIRE', user: { id: 'peer-b', profile: { firstName: 'Avery' } } },
    ];
    prisma.conversationMember.findUnique.mockResolvedValueOnce({ historyClearedAt });
    prisma.message.findFirst.mockResolvedValueOnce({ conversation: { groupKey: 'group' }, reactions });

    await expect(service.groupMessageReactions('viewer', 'thread', 'message')).resolves.toEqual(reactions);
    expect(prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: 'message', conversationId: 'thread', senderId: 'viewer', createdAt: { gt: historyClearedAt },
        conversation: { members: { some: { userId: 'viewer', historyClearedAt } } },
      },
    }));
  });

  it('withholds reaction details for messages outside the author’s group history', async () => {
    prisma.message.findFirst.mockResolvedValueOnce(null);
    await expect(service.groupMessageReactions('viewer', 'thread', 'unavailable')).rejects.toBeInstanceOf(NotFoundException);

    prisma.message.findFirst.mockResolvedValueOnce({ conversation: { groupKey: null, _count: { members: 2 } }, reactions: [] });
    await expect(service.groupMessageReactions('viewer', 'private-thread', 'message')).rejects.toBeInstanceOf(NotFoundException);

    prisma.conversationMember.findUnique.mockResolvedValueOnce(null);
    prisma.message.findFirst.mockClear();
    await expect(service.groupMessageReactions('former-member', 'thread', 'message')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.message.findFirst).not.toHaveBeenCalled();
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
    const message = {
      id: 'message', type: 'GIF', content: 'Sent a GIF', gifId: 'gif123', senderId: 'viewer',
      sender: { username: 'bryson', profile: { firstName: 'Bryson', lastName: 'Hannah' } },
    };
    prisma.message.create.mockResolvedValueOnce(message);

    await expect(service.sendGif('viewer', 'thread', 'gif123')).resolves.toEqual(message);
    expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { conversationId: 'thread', senderId: 'viewer', type: 'GIF', content: 'Sent a GIF', gifId: 'gif123', createdAt: expect.any(Date) },
    }));
    expect(gateway.emitMessage).toHaveBeenCalledWith(['peer'], expect.objectContaining({
      conversationId: 'thread', messageId: 'message', type: 'GIF', senderId: 'viewer',
    }));
    expect(notifications.recordMessage).toHaveBeenCalledWith(transaction, ['peer'], message);
    expect(notifications.sendMessagePush).toHaveBeenCalledWith(
      ['peer'], { conversationId: 'thread', type: 'GIF', senderName: 'Bryson Hannah' }, false,
    );
  });

  it('rejects a GIF send when the sender is outside the conversation', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });

    await expect(service.sendGif('outsider', 'thread', 'gif123')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('stores a private reply referencing an original in the same conversation', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    findReplyTarget.mockResolvedValueOnce([{ id: 'original' }]);
    const message = { id: 'reply', replyToId: 'original', senderId: 'viewer', type: 'TEXT', content: 'I agree' };
    prisma.message.create.mockResolvedValueOnce(message);

    await expect(service.sendMessage('viewer', 'thread', { content: 'I agree', replyToId: 'original' })).resolves.toEqual(message);
    expect(findReplyTarget).toHaveBeenCalledWith('original', 'thread', Prisma.empty);
    expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ conversationId: 'thread', replyToId: 'original' }),
    }));
  });

  it('rejects reply targets absent from the sender’s visible history', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ members: [{ userId: 'viewer' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValueOnce({ id: 'connection' });
    const clearedAt = new Date('2026-12-26T10:00:00Z');
    transaction.$queryRaw.mockResolvedValueOnce([
      { userId: 'peer', lastReadAt: null, historyClearedAt: null },
      { userId: 'viewer', lastReadAt: null, historyClearedAt: clearedAt },
    ]);

    await expect(service.sendMessage('viewer', 'thread', { content: 'Reply', replyToId: 'unavailable' }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(findReplyTarget).toHaveBeenCalledWith('unavailable', 'thread', Prisma.sql`AND "createdAt" > ${clearedAt}`);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it.each(['PHOTO', 'GIF'] as const)('delivers a group %s reply without requiring peer connections', async (type) => {
    const members = ['sender', 'first', 'second'].map((userId) => ({ userId }));
    prisma.conversation.findUnique.mockResolvedValue({ groupKey: 'group', members });
    prisma.conversationMember.findMany.mockResolvedValue(members);
    prisma.block.findFirst.mockResolvedValue(null);
    findReplyTarget.mockResolvedValueOnce([{ id: 'original' }]);
    const message = { id: 'message', replyToId: 'original', type, senderId: 'sender', content: type === 'PHOTO' ? 'Group photo' : 'Sent a GIF' };
    prisma.message.create.mockResolvedValueOnce(message);

    const sent = type === 'PHOTO'
      ? await service.sendPhoto('sender', 'thread', { imageBase64: PNG, content: 'Group photo', replyToId: 'original' })
      : await service.sendGif('sender', 'thread', 'gif123', 'original');

    expect(sent).toEqual(message);
    expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ conversationId: 'thread', replyToId: 'original' }),
    }));
    expect(prisma.connection.findUnique).not.toHaveBeenCalled();
    expect(gateway.emitGroupMessage).toHaveBeenCalledWith(['first', 'second'], {
      conversationId: 'thread', messageId: 'message', type, senderId: 'sender', senderName: 'A connection', senderAvatarUrl: undefined,
    });
    expect(notifications.sendMessagePush).toHaveBeenCalledWith(
      ['first', 'second'], { conversationId: 'thread', type, senderName: undefined }, true,
    );
  });

  it('does not save a group attachment if the last recipient leaves before the send gets the group lock', async () => {
    const sender = { userId: 'sender' };
    prisma.conversation.findUnique.mockResolvedValue({ groupKey: 'group', members: [sender, { userId: 'leaving' }] });
    prisma.conversationMember.findMany.mockResolvedValue([sender]);
    prisma.block.findFirst.mockResolvedValue(null);

    await expect(service.sendPhoto('sender', 'thread', { imageBase64: PNG })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('stores tags for the current group roster and reuses the usual group notification', async () => {
    const content = 'Hi @bryson. @departed @bryson!';
    const member = { id: 'peer', username: 'bryson', profile: { firstName: 'Bryson', lastName: 'Hannah' } };
    const recipients = ['sender', 'peer'].map((userId) => ({ userId }));
    const offsets = [content.indexOf('@bryson'), content.lastIndexOf('@bryson')];
    const mentions = [{ user: member, offsets }];
    const message = { id: 'message', content, mentions, type: 'TEXT', senderId: 'sender' };
    prisma.conversation.findUnique.mockResolvedValue({
      groupKey: 'group', members: [...recipients, { userId: 'departed' }],
    });
    prisma.conversationMember.findMany.mockResolvedValue(recipients);
    prisma.user.findMany.mockResolvedValue([member]);
    prisma.message.create.mockResolvedValue(message);
    prisma.message.findMany.mockResolvedValue([{ ...message, reactions: [] }]);

    await expect(service.sendMessage('sender', 'thread', { content })).resolves.toEqual(message);
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['peer'] }, username: { in: ['bryson.', 'bryson', 'departed'] } },
    }));
    expect(prisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ mentions: { createMany: { data: [{ userId: 'peer', offsets }] } } }),
    }));
    expect(notifications.recordMessage).toHaveBeenCalledTimes(1);
    expect(notifications.recordMessage).toHaveBeenCalledWith(transaction, ['peer'], message);
    await expect(service.messages('peer', 'thread')).resolves.toMatchObject([{ id: 'message', mentions }]);
    expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({
      include: expect.objectContaining({ mentions: expect.objectContaining({
        where: { user: {
          blocksInitiated: { none: { blockedId: 'peer' } },
          blocksReceived: { none: { blockerId: 'peer' } },
        } },
      }) }),
    }));
  });

  it('leaves a private message with @ text untagged', async () => {
    prisma.conversation.findUnique.mockResolvedValue({ groupKey: null, members: [{ userId: 'sender' }, { userId: 'peer' }] });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection' });
    prisma.message.create.mockResolvedValue({ id: 'message', type: 'TEXT', senderId: 'sender', mentions: [] });

    await expect(service.sendMessage('sender', 'thread', { content: 'Hi @bryson' })).resolves.toMatchObject({ mentions: [] });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.message.create.mock.calls[0][0].data).not.toHaveProperty('mentions');
  });

  it('replaces stored group tags on edit and clears them when the tags are removed', async () => {
    const editedAt = new Date('2026-12-30T18:00:00Z');
    const members = [{ userId: 'viewer' }, { userId: 'peer' }];
    const member = { id: 'peer', username: 'bryson' };
    prisma.conversation.findUnique.mockResolvedValue({ groupKey: 'group', members });
    prisma.conversationMember.findMany.mockResolvedValue(members);
    prisma.user.findMany.mockResolvedValue([member]);
    prisma.message.update
      .mockResolvedValueOnce({ id: 'message', content: 'Hi @bryson!', editedAt })
      .mockResolvedValueOnce({ id: 'message', content: 'Hi everyone!', editedAt });
    transaction.$queryRaw.mockResolvedValueOnce([{ id: 'thread' }]).mockResolvedValueOnce([{ id: 'thread' }]);

    await expect(service.editMessage('viewer', 'thread', 'message', { content: 'Hi @bryson!' }))
      .resolves.toMatchObject({ mentions: [{ user: member, offsets: [3] }] });
    await expect(service.editMessage('viewer', 'thread', 'message', { content: 'Hi everyone!' }))
      .resolves.toMatchObject({ mentions: [] });
    expect(prisma.messageMention.deleteMany).toHaveBeenCalledTimes(2);
    expect(prisma.messageMention.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.messageMention.createMany).toHaveBeenCalledWith({ data: [{ messageId: 'message', userId: 'peer', offsets: [3] }] });
    expect(notifications.recordMessage).not.toHaveBeenCalled();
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
    transaction.$queryRaw.mockResolvedValueOnce([{ userId: 'viewer', lastReadAt: null, historyClearedAt: cutoff }]);
    await expect(service.messages('viewer', 'thread')).resolves.toEqual([]);
    await expect(service.photo('viewer', 'thread', 'old')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.markRead('viewer', 'thread', 'old')).rejects.toBeInstanceOf(NotFoundException);
    const scope = { conversationId: 'thread', createdAt: { gt: cutoff } };
    expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: scope }));
    expect(prisma.messagePhoto.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ message: expect.objectContaining(scope) }),
    }));
    expect(prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining(scope) }));
    expect(prisma.conversationMember.update).not.toHaveBeenCalled();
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

  it('keeps the conversation alert unread until the reader catches up', async () => {
    const createdAt = new Date('2026-12-05T10:01:00Z');
    prisma.message.findFirst
      .mockResolvedValueOnce({ createdAt, conversation: { members: [{ userId: 'peer' }] } })
      .mockResolvedValueOnce({ id: 'newer' });
    await expect(service.markRead('viewer', 'thread', 'seen')).resolves.toEqual({ ok: true });
    expect(prisma.message.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: 'seen', conversationId: 'thread', senderId: { not: 'viewer' } },
      select: {
        createdAt: true,
        conversation: { select: { members: { where: { userId: { not: 'viewer' } }, select: { userId: true } } } },
      },
    });
    expect(prisma.conversationMember.update).toHaveBeenCalledWith({
      where: { conversationId_userId: { conversationId: 'thread', userId: 'viewer' } },
      data: { lastReadAt: createdAt },
    });
    expect(transaction.notification.updateMany).not.toHaveBeenCalled();
    expect(gateway.emitRead).toHaveBeenCalledWith(['viewer', 'peer'], 'thread');
  });

  it('clears legacy alerts for a fully read chat without moving the cursor backward', async () => {
    const lastReadAt = new Date('2026-12-05T10:02:00Z');
    transaction.$queryRaw.mockResolvedValueOnce([{ userId: 'viewer', lastReadAt, historyClearedAt: null }]);
    prisma.message.findFirst.mockResolvedValueOnce({
      createdAt: new Date('2026-12-05T10:01:00Z'), conversation: { members: [{ userId: 'peer' }] },
    });
    transaction.notification.updateMany.mockResolvedValueOnce({ count: 1 });
    await service.markRead('viewer', 'thread', 'older');
    expect(prisma.conversationMember.update).not.toHaveBeenCalled();
    expect(transaction.notification.updateMany).toHaveBeenCalledWith({
      where: { userId: 'viewer', type: 'MESSAGE', entityId: 'thread', isRead: false },
      data: { isRead: true },
    });
    expect(gateway.emitRead).toHaveBeenCalledWith(['viewer'], 'thread');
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

  it('returns group member cursors and join times to participants', async () => {
    const joinedAt = new Date('2026-12-07T11:00:00Z');
    const lastReadAt = new Date('2026-12-07T12:00:00Z');
    const viewer = { userId: 'viewer', user: { id: 'viewer' }, joinedAt, lastReadAt: null };
    const peer = { userId: 'peer', user: { id: 'peer' }, joinedAt, lastReadAt };
    prisma.conversation.findFirst.mockResolvedValueOnce({ id: 'group', groupKey: 'group-key', members: [viewer, peer] });
    await expect(service.conversation('viewer', 'group')).resolves.toMatchObject({ kind: 'GROUP', members: [viewer, peer] });
  });

  it('notifies the active group roster when a member advances their read cursor', async () => {
    const createdAt = new Date('2026-12-07T12:00:00Z');
    prisma.message.findFirst.mockResolvedValueOnce({
      createdAt,
      conversation: { members: [{ userId: 'peer1' }, { userId: 'peer2' }, { userId: 'peer3' }] },
    });
    await service.markRead('viewer', 'thread', 'seen');
    expect(gateway.emitRead).toHaveBeenCalledWith(['viewer', 'peer1', 'peer2', 'peer3'], 'thread');
  });

  it('does not update the cursor when the requested message is outside the reader’s thread', async () => {
    prisma.message.findFirst.mockResolvedValueOnce(null);
    await expect(service.markRead('viewer', 'thread', 'unavailable')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.conversationMember.update).not.toHaveBeenCalled();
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

  it('allows messages after a non-peer request is accepted, while still enforcing blocks', async () => {
    prisma.conversation.findUnique.mockResolvedValue({
      allowsNonPeerMessages: true,
      members: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });
    prisma.message.create.mockResolvedValue({ id: 'accepted-message', content: 'Hello', type: 'TEXT' });

    await expect(service.sendMessage('user-a', 'thread', { content: 'Hello' })).resolves.toMatchObject({ id: 'accepted-message' });
    expect(prisma.connection.findUnique).not.toHaveBeenCalled();

    prisma.block.findFirst.mockResolvedValueOnce({ id: 'blocked' });
    await expect(service.sendMessage('user-a', 'thread', { content: 'Hello' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.message.create).toHaveBeenCalledTimes(1);
  });

  it('sends photos with optional captions and never broadcasts the image bytes', async () => {
    prisma.conversation.findUnique.mockResolvedValue({ members: [{ userId: 'user-a' }, { userId: 'user-b' }] });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection-1' });
    prisma.block.findFirst.mockResolvedValue(null);
    prisma.message.create.mockResolvedValue({ id: 'message-1', type: 'PHOTO', content: '', senderId: 'user-a' });

    await expect(service.sendPhoto('user-a', 'conversation-1', { imageBase64: PNG })).resolves.toEqual({
      id: 'message-1', type: 'PHOTO', content: '', senderId: 'user-a',
    });
    await service.sendPhoto('user-a', 'conversation-1', { imageBase64: PNG, content: ' Caption ' });
    expect(prisma.message.create).toHaveBeenLastCalledWith(expect.objectContaining({
      data: {
        conversationId: 'conversation-1', senderId: 'user-a', type: 'PHOTO', content: 'Caption', createdAt: expect.any(Date),
        photo: { create: { mimeType: 'image/png', width: 1, height: 1, data: Buffer.from(PNG, 'base64') } },
      },
    }));
    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1', messageId: 'message-1', type: 'PHOTO', senderId: 'user-a',
      senderName: 'A connection', senderAvatarUrl: undefined,
    });
    expect(notifications.recordMessage).toHaveBeenCalledWith(transaction, ['user-b'], expect.objectContaining({ type: 'PHOTO' }));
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
    expect(notifications.recordMessage).toHaveBeenCalledWith(transaction, ['user-b'], expect.objectContaining({
      senderId: 'user-a', type: 'POST_SHARE',
    }));
    expect(result.sharedPostId).toBe('post-1');
    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1',
      messageId: 'message-1',
      type: 'POST_SHARE',
      senderId: 'user-a',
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
      senderId: 'user-a',
      content: 'Private message',
      sender: { username: 'member', profile: { firstName: 'Test', lastName: 'Member' } },
    });
    await service.sendMessage('user-a', 'conversation-1', { content: 'Private message' });

    expect(gateway.emitMessage).toHaveBeenCalledWith(['user-b'], {
      conversationId: 'conversation-1',
      messageId: 'message-2',
      type: 'TEXT',
      senderId: 'user-a',
      senderName: 'Test Member',
      senderAvatarUrl: undefined,
    });
  });

  it('alerts once for a burst of messages and alerts again after the recipient reads the chat', async () => {
    const firstAt = new Date('2026-12-26T18:00:00Z');
    const secondAt = new Date('2026-12-26T18:00:00.001Z');
    const sender = { userId: 'user-a', lastReadAt: null, historyClearedAt: null };
    const receiver = { userId: 'user-b', lastReadAt: null, historyClearedAt: null };
    prisma.conversation.findUnique.mockResolvedValue({ members: [sender, receiver] });
    prisma.connection.findUnique.mockResolvedValue({ id: 'connection' });
    prisma.block.findFirst.mockResolvedValue(null);
    prisma.message.create.mockImplementation(async ({ data }) => ({
      ...data, id: 'message-' + data.createdAt.getTime(),
    }));

    await service.sendMessage(sender.userId, 'thread', { content: 'First' });
    prisma.message.findFirst.mockResolvedValueOnce({ createdAt: firstAt }).mockResolvedValueOnce({ id: 'unread' });
    await service.sendGif(sender.userId, 'thread', 'gif123');
    expect(notifications.sendMessagePush).toHaveBeenCalledTimes(1);
    expect(gateway.emitMessage).toHaveBeenCalledTimes(1);
    expect(gateway.emitMessageChanged).toHaveBeenCalledWith([receiver.userId], 'thread');
    expect(notifications.recordMessage).toHaveBeenCalledTimes(1);
    expect(notifications.recordMessage).toHaveBeenCalledWith(transaction, [receiver.userId], expect.objectContaining({
      content: 'First', createdAt: firstAt,
    }));

    prisma.message.findFirst.mockResolvedValueOnce({
      createdAt: secondAt, conversation: { members: [sender] },
    });
    await service.markRead(receiver.userId, 'thread', 'seen');
    transaction.$queryRaw.mockResolvedValueOnce([sender, { ...receiver, lastReadAt: secondAt }]);
    prisma.message.findFirst.mockResolvedValueOnce({ createdAt: secondAt });
    await service.sendMessage(sender.userId, 'thread', { content: 'After you read' });
    expect(notifications.sendMessagePush.mock.calls).toEqual([
      [[receiver.userId], { conversationId: 'thread', type: 'TEXT', senderName: undefined }, false],
      [[receiver.userId], { conversationId: 'thread', type: 'TEXT', senderName: undefined }, false],
    ]);
    expect(notifications.recordMessage).toHaveBeenCalledTimes(2);
    expect(notifications.recordMessage).toHaveBeenNthCalledWith(2, transaction, [receiver.userId], expect.objectContaining({
      content: 'After you read',
    }));
    expect(gateway.emitMessage).toHaveBeenCalledTimes(2);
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
