import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MessageType, NotificationType, Prisma, type Message, type ReactionKind } from '@prisma/client';
import { reactionSelect, summarizeReactions } from '../common/reactions';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EditMessageDto, SendMessageDto, SendPhotoMessageDto } from './dto/messages.dto';
import { decodeChatPhoto } from './chat-photo';
import { MessagesGateway } from './messages.gateway';
import { MessageAccessService } from './message-access.service';

const chatUser = {
  select: {
    id: true,
    username: true,
    profile: { select: { firstName: true, lastName: true, avatarUrl: true } },
  },
} as const;
const participant = { userId: true, user: chatUser } as const;
const membershipSummary = { conversationId: true, userId: true, joinedAt: true, lastReadAt: true } as const;

type MessageRecipient = {
  userId: string;
  lastReadAt: Date | null;
  historyClearedAt: Date | null;
};

function handleMissingMessage(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
    throw new NotFoundException('Message not found');
  }
  throw error;
}

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly messagesGateway: MessagesGateway,
    private readonly messageAccess: MessageAccessService,
  ) {}

  async conversations(userId: string) {
    const conversations = await this.prisma.conversation.findMany({
      where: { members: { some: { userId } } },
      include: {
        members: { select: { ...membershipSummary, user: chatUser, historyClearedAt: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sharedPost: { select: { id: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const visible = conversations.filter((conversation) => {
      const clearedAt = conversation.members.find((member) => member.userId === userId)?.historyClearedAt;
      const latest = conversation.messages[0]?.createdAt;
      return !clearedAt || (latest && latest > clearedAt);
    });
    if (!visible.length) return [];

    // Use the latest incoming message, not the most recent preview (which may be our own).
    const incoming = await this.prisma.message.groupBy({
      by: ['conversationId'],
      where: {
        conversationId: { in: visible.map(({ id }) => id) },
        senderId: { not: userId },
      },
      _max: { createdAt: true },
    });
    const latestIncoming = new Map(incoming.map((row) => [row.conversationId, row._max.createdAt]));
    return visible.map((conversation) => {
      const latest = latestIncoming.get(conversation.id);
      const ownMembership = conversation.members.find((member) => member.userId === userId);
      return {
        ...conversation,
        members: conversation.members.map(({ conversationId, userId, joinedAt, lastReadAt, user }) =>
          ({ conversationId, userId, joinedAt, lastReadAt, user })),
        photoMessagesEnabled: true,
        gifMessagesEnabled: true,
        chatActionsEnabled: true,
        messageActionsEnabled: true,
        hasUnread: !!latest
          && (!ownMembership?.historyClearedAt || latest > ownMembership.historyClearedAt)
          && (!ownMembership?.lastReadAt || latest > ownMembership.lastReadAt),
      };
    });
  }

  async conversation(userId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, members: { some: { userId } } },
      select: { id: true, members: { select: { ...participant, lastReadAt: true } } },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const peer = conversation.members.length === 2 ? conversation.members.find((member) => member.userId !== userId) : undefined;
    return {
      id: conversation.id,
      members: conversation.members.map(({ userId, user }) => ({ userId, user })),
      photoMessagesEnabled: true,
      gifMessagesEnabled: true,
      chatActionsEnabled: true,
      messageActionsEnabled: true,
      ...(peer && { peerLastReadAt: peer.lastReadAt }),
    };
  }

  async clearConversation(userId: string, conversationId: string) {
    const clearedAt = await this.prisma.$transaction(async (tx) => {
      // Use the database's clock, the same one that timestamps new messages.
      // GREATEST keeps concurrent delete requests from moving the cutoff backwards.
      const [membership] = await tx.$queryRaw<{ historyClearedAt: Date }[]>`
        UPDATE "ConversationMember"
        SET "historyClearedAt" = GREATEST(
          "historyClearedAt", (statement_timestamp() AT TIME ZONE 'UTC')::timestamp(3)
        )
        WHERE "userId" = ${userId} AND "conversationId" = ${conversationId}
        RETURNING "historyClearedAt"
      `;
      if (!membership) throw new NotFoundException('Conversation not found');
      await tx.notification.deleteMany({
        where: { userId, type: NotificationType.MESSAGE, entityId: conversationId, createdAt: { lte: membership.historyClearedAt } },
      });
      return membership.historyClearedAt.toISOString();
    });

    this.messagesGateway.emitHistoryCleared(userId, conversationId, clearedAt);
    return { ok: true, clearedAt };
  }

  async createConversation(userId: string, peerId: string) {
    await this.messageAccess.assertCanMessage(userId, peerId);

    const candidates = await this.prisma.conversation.findMany({
      where: {
        AND: [
          { members: { some: { userId } } },
          { members: { some: { userId: peerId } } },
        ],
      },
      include: { members: { select: membershipSummary } },
    });
    const existing = candidates.find(
      (conversation) =>
        conversation.members.length === 2 &&
        conversation.members.some((member) => member.userId === userId) &&
        conversation.members.some((member) => member.userId === peerId),
    );
    if (existing) return existing;

    return this.prisma.conversation.create({
      data: {
        members: {
          create: [{ userId }, { userId: peerId }],
        },
      },
      include: { members: { select: membershipSummary } },
    });
  }

  async messages(userId: string, conversationId: string) {
    const membership = await this.requireMembership(userId, conversationId);

    const messages = await this.prisma.message.findMany({
      where: { conversationId, ...(membership.historyClearedAt && { createdAt: { gt: membership.historyClearedAt } }) },
      include: {
        reactions: reactionSelect,
        sender: chatUser,
        sharedPost: {
          include: {
            author: chatUser,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return messages.map(({ reactions, ...message }) => ({ ...message, ...summarizeReactions(reactions, userId) }));
  }

  async react(userId: string, conversationId: string, messageId: string, kind: ReactionKind | null) {
    const { historyClearedAt } = await this.requireMembership(userId, conversationId);
    const peers = await this.messageAccess.messagingPeers(userId, conversationId);
    const message = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        conversationId,
        ...(historyClearedAt && { createdAt: { gt: historyClearedAt } }),
      },
      select: { id: true },
    });
    if (!message) throw new NotFoundException('Message not found');

    if (kind) {
      await this.prisma.messageReaction.upsert({
        where: { messageId_userId: { messageId, userId } },
        create: { messageId, userId, kind },
        update: { kind },
      });
    } else {
      await this.prisma.messageReaction.deleteMany({ where: { messageId, userId } });
    }
    const reactions = await this.prisma.messageReaction.findMany({ where: { messageId }, ...reactionSelect });
    this.messagesGateway.emitMessageChanged([userId, ...peers], conversationId);
    return summarizeReactions(reactions, userId);
  }

  async markRead(userId: string, conversationId: string, messageId: string) {
    const recipients = await this.prisma.$transaction(async (tx) => {
      const [membership] = await this.lockMembers(tx, conversationId, [userId]);
      if (!membership) throw new NotFoundException('Conversation not found');
      const incoming = { conversationId, senderId: { not: userId } };
      const message = await tx.message.findFirst({
        where: {
          ...incoming,
          id: messageId,
          ...(membership.historyClearedAt && { createdAt: { gt: membership.historyClearedAt } }),
        },
        select: {
          createdAt: true,
          conversation: { select: { members: { where: { userId: { not: userId } }, select: { userId: true }, take: 2 } } },
        },
      });
      if (!message) throw new NotFoundException('Message not found');

      const previousReadAt = membership.lastReadAt ?? message.createdAt;
      const advanced = !membership.lastReadAt || message.createdAt > previousReadAt;
      const readThrough = advanced ? message.createdAt : previousReadAt;
      if (advanced) {
        await tx.conversationMember.update({
          where: { conversationId_userId: { conversationId, userId } },
          data: { lastReadAt: readThrough },
        });
      }

      const newer = await tx.message.findFirst({
        where: { ...incoming, createdAt: { gt: readThrough } },
        select: { id: true },
      });
      // The alert represents the entire unread conversation, even if its first message was read.
      const { count } = newer ? { count: 0 } : await tx.notification.updateMany({
        where: { userId, type: NotificationType.MESSAGE, entityId: conversationId, isRead: false },
        data: { isRead: true },
      });
      const peers = message.conversation.members;
      if (advanced && peers.length === 1) return [userId, peers[0].userId];
      return advanced || count ? [userId] : [];
    });
    if (recipients.length) this.messagesGateway.emitRead(recipients, conversationId);
    return { ok: true };
  }

  async editMessage(userId: string, conversationId: string, messageId: string, dto: EditMessageDto) {
    const content = dto.content.trim();
    if (!content) throw new BadRequestException('Message content is required');
    if (content.length > 4000) throw new BadRequestException('Message content is too long');
    const where = await this.ownedMessage(userId, conversationId, messageId);
    const peers = await this.messageAccess.messagingPeers(userId, conversationId);
    const message = await this.prisma.message.update({
      where: { ...where, type: MessageType.TEXT },
      data: { content, editedAt: new Date() },
      select: { id: true, content: true, editedAt: true },
    }).catch(handleMissingMessage);
    this.messagesGateway.emitMessageChanged([userId, ...peers], conversationId);
    return message;
  }

  async deleteMessage(userId: string, conversationId: string, messageId: string) {
    const where = await this.ownedMessage(userId, conversationId, messageId);
    const { conversation } = await this.prisma.message.delete({
      where,
      select: { conversation: { select: { members: { select: { userId: true } } } } },
    }).catch(handleMissingMessage);
    this.messagesGateway.emitMessageChanged(conversation.members.map((member) => member.userId), conversationId);
    return { ok: true };
  }

  async sendMessage(
    userId: string,
    conversationId: string,
    dto: SendMessageDto,
  ) {
    const peerIds = await this.messageAccess.messagingPeers(userId, conversationId);

    const content = dto.content?.trim() ?? '';
    const sharedPostId = dto.sharedPostId?.trim() || undefined;
    if (!content && !sharedPostId) {
      throw new BadRequestException('Message content or a shared post is required');
    }
    if (content.length > 4000) {
      throw new BadRequestException('Message content is too long');
    }

    if (sharedPostId) {
      const post = await this.prisma.post.findUnique({
        where: { id: sharedPostId },
        select: { id: true },
      });
      if (!post) throw new NotFoundException('Post not found');
    }

    const isPostShare = Boolean(sharedPostId);
    return this.sendAndNotify(conversationId, userId, peerIds, (tx, createdAt) => tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        createdAt,
        type: isPostShare ? MessageType.POST_SHARE : MessageType.TEXT,
        content: content || 'Shared a post',
        sharedPostId: sharedPostId ?? null,
      },
      include: {
        sender: chatUser,
        sharedPost: {
          include: {
            author: chatUser,
          },
        },
      },
    }));
  }

  async sendPhoto(userId: string, conversationId: string, dto: SendPhotoMessageDto) {
    const peerIds = await this.messageAccess.messagingPeers(userId, conversationId);
    const photo = decodeChatPhoto(dto.imageBase64);
    return this.sendAndNotify(conversationId, userId, peerIds, (tx, createdAt) => tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        createdAt,
        type: MessageType.PHOTO,
        content: dto.content?.trim() ?? '',
        photo: { create: photo },
      },
      include: { sender: chatUser },
    }));
  }

  async sendGif(userId: string, conversationId: string, gifId: string) {
    const peerIds = await this.messageAccess.messagingPeers(userId, conversationId);
    return this.sendAndNotify(conversationId, userId, peerIds, (tx, createdAt) => tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        createdAt,
        type: MessageType.GIF,
        content: 'Sent a GIF',
        gifId,
      },
      include: { sender: chatUser },
    }));
  }

  async photo(userId: string, conversationId: string, messageId: string) {
    const membership = await this.requireMembership(userId, conversationId);
    const photo = await this.prisma.messagePhoto.findFirst({
      where: {
        messageId,
        message: {
          conversationId,
          ...(membership.historyClearedAt && { createdAt: { gt: membership.historyClearedAt } }),
          conversation: { members: { some: { userId } } },
        },
      },
      select: { mimeType: true, width: true, height: true, data: true },
    });
    if (!photo) throw new NotFoundException('Photo not found');
    return { mimeType: photo.mimeType, width: photo.width, height: photo.height, base64: Buffer.from(photo.data).toString('base64') };
  }

  private async requireMembership(userId: string, conversationId: string) {
    const membership = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { historyClearedAt: true },
    });
    if (!membership) throw new NotFoundException('Conversation not found');
    return membership;
  }

  private async ownedMessage(userId: string, conversationId: string, id: string): Promise<Prisma.MessageWhereUniqueInput> {
    const { historyClearedAt } = await this.requireMembership(userId, conversationId);
    return {
      id,
      conversationId,
      senderId: userId,
      ...(historyClearedAt && { createdAt: { gt: historyClearedAt } }),
    };
  }

  private lockMembers(tx: Prisma.TransactionClient, conversationId: string, userIds: string[]) {
    // Send, read, and clear serialize on the same rows. A stable lock order allows messages in both directions.
    return tx.$queryRaw<MessageRecipient[]>`
      SELECT "userId", "lastReadAt", "historyClearedAt"
      FROM "ConversationMember"
      WHERE "conversationId" = ${conversationId} AND "userId" IN (${Prisma.join(userIds)})
      ORDER BY "userId"
      FOR NO KEY UPDATE
    `;
  }

  private async sendAndNotify<T extends Message & { sender: Prisma.UserGetPayload<typeof chatUser> }>(
    conversationId: string,
    userId: string,
    peerIds: string[],
    save: (tx: Prisma.TransactionClient, createdAt: Date) => Promise<T>,
  ): Promise<T> {
    const { message, alertRecipients } = await this.prisma.$transaction(async (tx) => {
      const members = await this.lockMembers(tx, conversationId, [userId, ...peerIds]);
      if (members.length !== peerIds.length + 1) throw new NotFoundException('Conversation not found');

      const latestMessage = await tx.message.findFirst({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });

      const alertRecipients: string[] = [];
      for (const member of members) {
        if (member.userId === userId) continue;
        const unreadAfter = Math.max(member.lastReadAt?.getTime() ?? 0, member.historyClearedAt?.getTime() ?? 0);
        const alreadyUnread = latestMessage && latestMessage.createdAt.getTime() > unreadAfter
          && await tx.message.findFirst({
            where: {
              conversationId, senderId: { not: member.userId },
              createdAt: { gt: new Date(unreadAfter) },
            },
            select: { id: true },
          });
        if (!alreadyUnread) alertRecipients.push(member.userId);
      }

      // Timestamp after the locks, and advance even if two writes land in the same millisecond.
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS "now"`;
      const latest = Math.max(
        latestMessage?.createdAt.getTime() ?? 0,
        ...members.map(({ historyClearedAt, lastReadAt }) =>
          Math.max(historyClearedAt?.getTime() ?? 0, lastReadAt?.getTime() ?? 0)),
      );
      const message = await save(tx, new Date(Math.max(now.getTime(), latest + 1)));
      if (alertRecipients.length) {
        await this.notificationsService.recordMessage(tx, alertRecipients, message);
      }
      return { message, alertRecipients };
    });

    const quietRecipients = peerIds.filter((id) => !alertRecipients.includes(id));
    if (quietRecipients.length) this.messagesGateway.emitMessageChanged(quietRecipients, conversationId);
    if (alertRecipients.length) {
      this.emitNotice(alertRecipients, conversationId, message);
      void this.notificationsService.sendMessagePush(alertRecipients, conversationId)
        .catch(() => this.logger.warn('Could not send message push notification'));
    }
    return message;
  }

  private emitNotice(peerIds: string[], conversationId: string, message: {
    id: string;
    type: MessageType;
    sender?: {
      username: string | null;
      profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null;
    } | null;
  }) {
    const sender = message.sender;
    const senderName = [sender?.profile?.firstName, sender?.profile?.lastName]
      .map((part) => part?.trim()).filter(Boolean).join(' ') || sender?.username || 'A connection';
    this.messagesGateway.emitMessage(peerIds, {
      conversationId,
      messageId: message.id,
      type: message.type,
      senderName,
      senderAvatarUrl: sender?.profile?.avatarUrl,
    });
  }
}
