import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MessageType, NotificationType, Prisma, type Message, type ReactionKind } from '@prisma/client';
import { matchMentionTokens, mentionUsernames, mentionUserSelect, readMentionTokens, unblockedUser } from '../common/mentions';
import { reactionSelect, summarizeReactions } from '../common/reactions';
import { lockMessagingUsers, messagingBlocks } from '../common/messaging-pair';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService, notificationActorName } from '../notifications/notifications.service';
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

function messageMentionsFor(viewerId: string) {
  return {
    where: { user: unblockedUser(viewerId) },
    select: { offsets: true, user: { select: mentionUserSelect } },
  } satisfies Prisma.Message$mentionsArgs;
}

async function groupMentions(tx: Prisma.TransactionClient, content: string, peerIds: string[]) {
  if (!peerIds.length) return [];
  const tokens = readMentionTokens(content);
  if (!tokens.length) return [];
  const members = await tx.user.findMany({
    where: { id: { in: peerIds }, username: { in: mentionUsernames(tokens) } },
    select: mentionUserSelect,
  });
  return matchMentionTokens(tokens, members);
}

function mentionRows(mentions: Awaited<ReturnType<typeof groupMentions>>) {
  return mentions.map(({ user, offsets }) => ({ userId: user.id, offsets }));
}

type MessageRecipient = {
  userId: string;
  lastReadAt: Date | null;
  historyClearedAt: Date | null;
  groupMuted: boolean;
  groupNotificationsResumedAt: Date | null;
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

  async conversations(userId: string, includeGroups = true) {
    const conversations = await this.prisma.conversation.findMany({
      where: { members: { some: { userId } }, ...(!includeGroups && { groupKey: null }) },
      include: {
        members: { select: { ...membershipSummary, user: chatUser, historyClearedAt: true, groupMuted: true } },
        groupPhoto: { select: { id: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sender: chatUser, sharedPost: { select: { id: true } } },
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
      const isGroup = Boolean(conversation.groupKey) || conversation.members.length > 2;
      return {
        id: conversation.id,
        createdAt: conversation.createdAt,
        kind: isGroup ? 'GROUP' : 'DIRECT',
        title: conversation.title,
        ...(conversation.groupKey && { photoId: conversation.groupPhoto?.id ?? null, muted: ownMembership?.groupMuted ?? false }),
        messages: conversation.messages,
        members: conversation.members.map(({ conversationId, userId, joinedAt, lastReadAt, user }) =>
          ({ conversationId, userId, joinedAt, lastReadAt, user })),
        photoMessagesEnabled: true,
        gifMessagesEnabled: true,
        replyMessagesEnabled: true,
        chatActionsEnabled: true,
        messageActionsEnabled: true,
        reactionDetailsEnabled: isGroup,
        hasUnread: !!latest
          && (!ownMembership?.historyClearedAt || latest > ownMembership.historyClearedAt)
          && (!ownMembership?.lastReadAt || latest > ownMembership.lastReadAt),
      };
    });
  }

  async conversation(userId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, members: { some: { userId } } },
      select: {
        id: true, groupKey: true, title: true, groupPhoto: { select: { id: true } },
        members: { select: { ...participant, joinedAt: true, lastReadAt: true } },
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const isGroup = Boolean(conversation.groupKey) || conversation.members.length > 2;
    const peer = !isGroup && conversation.members.length === 2
      ? conversation.members.find((member) => member.userId !== userId) : undefined;
    return {
      id: conversation.id,
      kind: isGroup ? 'GROUP' : 'DIRECT',
      title: conversation.title,
      ...(conversation.groupKey && { photoId: conversation.groupPhoto?.id ?? null }),
      members: conversation.members.map(({ userId, user, joinedAt, lastReadAt }) => ({
        userId, user, ...(isGroup && { joinedAt, lastReadAt }),
      })),
      photoMessagesEnabled: true,
      gifMessagesEnabled: true,
      replyMessagesEnabled: true,
      chatActionsEnabled: true,
      messageActionsEnabled: true,
      reactionDetailsEnabled: isGroup,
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
    return this.prisma.$transaction(async (tx) => {
      await lockMessagingUsers(tx, [userId, peerId]);
      const blocked = await tx.block.findFirst({ where: messagingBlocks(userId, [peerId]), select: { id: true } });
      if (blocked) throw new ForbiddenException('Messaging is unavailable');
      const conversation = await this.messageAccess.findDirect(tx, userId, peerId)
        ?? await this.messageAccess.createDirect(tx, userId, peerId);
      return tx.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
        select: { id: true, createdAt: true, members: { select: membershipSummary } },
      });
    });
  }

  async messages(userId: string, conversationId: string) {
    const membership = await this.requireMembership(userId, conversationId);

    const messages = await this.prisma.message.findMany({
      where: { conversationId, ...(membership.historyClearedAt && { createdAt: { gt: membership.historyClearedAt } }) },
      include: {
        reactions: reactionSelect,
        sender: chatUser,
        mentions: messageMentionsFor(userId),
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

  async groupMessageReactions(userId: string, conversationId: string, messageId: string) {
    const { historyClearedAt } = await this.requireMembership(userId, conversationId);
    const message = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        conversationId,
        senderId: userId,
        ...(historyClearedAt && { createdAt: { gt: historyClearedAt } }),
        conversation: { members: { some: { userId, historyClearedAt } } },
      },
      select: {
        conversation: { select: { groupKey: true, _count: { select: { members: true } } } },
        reactions: { select: { kind: true, user: chatUser } },
      },
    });
    if (!message || (!message.conversation.groupKey && message.conversation._count.members <= 2)) {
      throw new NotFoundException('Group message not found');
    }
    return message.reactions;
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
          conversation: { select: { members: { where: { userId: { not: userId } }, select: { userId: true } } } },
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
      if (advanced) return [userId, ...message.conversation.members.map((member) => member.userId)];
      return count ? [userId] : [];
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
    const { message, recipients } = await this.prisma.$transaction(async (tx) => {
      const [group] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Conversation"
        WHERE "id" = ${conversationId} AND ("groupKey" IS NOT NULL OR ${peers.length > 1})
        FOR NO KEY UPDATE
      `;
      let recipients = peers;
      if (group) {
        const members = await tx.conversationMember.findMany({ where: { conversationId }, select: { userId: true } });
        if (!members.some((member) => member.userId === userId)) throw new NotFoundException('Conversation not found');
        recipients = members.map((member) => member.userId).filter((id) => id !== userId);
        if (recipients.length && await tx.block.findFirst({ where: messagingBlocks(userId, recipients), select: { id: true } })) {
          throw new ForbiddenException('Messaging is unavailable');
        }
      }
      const edited = await tx.message.update({
        where: { ...where, type: MessageType.TEXT },
        data: { content, editedAt: new Date() },
        select: { id: true, content: true, editedAt: true },
      }).catch(handleMissingMessage);
      if (!group) return { message: edited, recipients };
      const mentions = await groupMentions(tx, content, recipients);
      await tx.messageMention.deleteMany({ where: { messageId } });
      if (mentions.length) {
        await tx.messageMention.createMany({
          data: mentionRows(mentions).map((row) => ({ ...row, messageId })),
        });
      }
      return { message: { ...edited, mentions }, recipients };
    });
    this.messagesGateway.emitMessageChanged([userId, ...recipients], conversationId);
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
    return this.sendAndNotify(conversationId, userId, peerIds, dto.replyToId, async (tx, createdAt, groupPeerIds) => {
      const mentions = isPostShare ? [] : await groupMentions(tx, content, groupPeerIds);
      return tx.message.create({
        data: {
          conversationId,
          senderId: userId,
          createdAt,
          type: isPostShare ? MessageType.POST_SHARE : MessageType.TEXT,
          content: content || 'Shared a post',
          sharedPostId: sharedPostId ?? null,
          ...(dto.replyToId && { replyToId: dto.replyToId }),
          ...(mentions.length && { mentions: { createMany: { data: mentionRows(mentions) } } }),
        },
        include: {
          sender: chatUser,
          mentions: messageMentionsFor(userId),
          sharedPost: {
            include: { author: chatUser },
          },
        },
      });
    });
  }

  async sendPhoto(userId: string, conversationId: string, dto: SendPhotoMessageDto) {
    const peerIds = await this.messageAccess.messagingPeers(userId, conversationId);
    const photo = decodeChatPhoto(dto.imageBase64);
    const content = dto.content?.trim() ?? '';
    return this.sendAndNotify(conversationId, userId, peerIds, dto.replyToId, async (tx, createdAt, groupPeerIds) => {
      const mentions = await groupMentions(tx, content, groupPeerIds);
      return tx.message.create({
        data: {
          conversationId,
          senderId: userId,
          createdAt,
          type: MessageType.PHOTO,
          content,
          ...(dto.replyToId && { replyToId: dto.replyToId }),
          photo: { create: photo },
          ...(mentions.length && { mentions: { createMany: { data: mentionRows(mentions) } } }),
        },
        include: { sender: chatUser, mentions: messageMentionsFor(userId) },
      });
    });
  }

  async sendGif(userId: string, conversationId: string, gifId: string, replyToId?: string) {
    const peerIds = await this.messageAccess.messagingPeers(userId, conversationId);
    return this.sendAndNotify(conversationId, userId, peerIds, replyToId, (tx, createdAt) => tx.message.create({
      data: {
        conversationId,
        senderId: userId,
        createdAt,
        type: MessageType.GIF,
        content: 'Sent a GIF',
        gifId,
        ...(replyToId && { replyToId }),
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
      SELECT "userId", "lastReadAt", "historyClearedAt", "groupMuted", "groupNotificationsResumedAt"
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
    replyToId: string | undefined,
    save: (tx: Prisma.TransactionClient, createdAt: Date, groupPeerIds: string[]) => Promise<T>,
  ): Promise<T> {
    const { message, alertRecipients, recipients, isGroup } = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.findUnique({ where: { id: conversationId }, select: { groupKey: true } });
      const isGroup = Boolean(conversation?.groupKey);
      let recipients = peerIds;
      const usesGroupRoster = isGroup || peerIds.length > 1;
      if (usesGroupRoster) {
        // Use the same lock as invitation acceptance before taking the member snapshot.
        await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${conversationId} FOR NO KEY UPDATE`;
        const members = await tx.conversationMember.findMany({ where: { conversationId }, select: { userId: true } });
        recipients = members.map((member) => member.userId).filter((id) => id !== userId);
      }
      const members = await this.lockMembers(tx, conversationId, [userId, ...recipients]);
      if (members.length !== recipients.length + 1) throw new NotFoundException('Conversation not found');
      if (!recipients.length) throw new BadRequestException('Conversation has no recipient');
      const blocked = await tx.block.findFirst({ where: messagingBlocks(userId, recipients), select: { id: true } });
      if (blocked) throw new ForbiddenException('Messaging is unavailable');

      if (replyToId) {
        const clearedAt = members.find((member) => member.userId === userId)?.historyClearedAt;
        // Keep the original from being deleted between validating the reply and saving it.
        const [original] = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Message"
          WHERE "id" = ${replyToId} AND "conversationId" = ${conversationId}
          ${clearedAt ? Prisma.sql`AND "createdAt" > ${clearedAt}` : Prisma.empty}
          FOR KEY SHARE
        `;
        if (!original) throw new NotFoundException('Original message is unavailable');
      }

      const latestMessage = await tx.message.findFirst({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });

      const alertRecipients: string[] = [];
      for (const member of members) {
        if (member.userId === userId || (isGroup && member.groupMuted)) continue;
        const unreadAfter = Math.max(
          member.lastReadAt?.getTime() ?? 0,
          member.historyClearedAt?.getTime() ?? 0,
          isGroup ? member.groupNotificationsResumedAt?.getTime() ?? 0 : 0,
        );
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
      const message = await save(tx, new Date(Math.max(now.getTime(), latest + 1)), usesGroupRoster ? recipients : []);
      if (alertRecipients.length) {
        await this.notificationsService.recordMessage(tx, alertRecipients, message);
      }
      return { message, alertRecipients, recipients, isGroup };
    });

    const quietRecipients = recipients.filter((id) => !alertRecipients.includes(id));
    if (quietRecipients.length) this.messagesGateway.emitMessageChanged(quietRecipients, conversationId);
    if (alertRecipients.length) this.notifyMessageRecipients(alertRecipients, conversationId, message, isGroup);
    return message;
  }

  private notifyMessageRecipients(peerIds: string[], conversationId: string, message: {
    id: string;
    senderId: string;
    type: MessageType;
    sender?: {
      username: string | null;
      profile?: { firstName?: string | null; lastName?: string | null; avatarUrl?: string | null } | null;
    } | null;
  }, isGroup: boolean) {
    const sender = message.sender;
    const senderName = notificationActorName(sender);
    const notice = {
      conversationId,
      messageId: message.id,
      senderId: message.senderId,
      type: message.type,
      senderName: senderName || 'A connection',
      senderAvatarUrl: sender?.profile?.avatarUrl,
    };
    if (isGroup) this.messagesGateway.emitGroupMessage(peerIds, notice);
    else this.messagesGateway.emitMessage(peerIds, notice);
    // Build lock-screen copy from the activity type without passing message text or captions.
    void this.notificationsService.sendMessagePush(peerIds, { conversationId, type: message.type, senderName }, isGroup)
      .catch(() => this.logger.warn('Could not send message push notification'));
  }
}
