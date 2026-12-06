import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MessageType, NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SendMessageDto } from './dto/messages.dto';
import { MessagesGateway } from './messages.gateway';
import { MessageAccessService } from './message-access.service';

@Injectable()
export class MessagesService {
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
        members: { include: { user: { include: { profile: true } } } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sharedPost: { select: { id: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!conversations.length) return [];

    // Use the latest incoming message, not the most recent preview (which may be our own).
    const incoming = await this.prisma.message.groupBy({
      by: ['conversationId'],
      where: {
        conversationId: { in: conversations.map(({ id }) => id) },
        senderId: { not: userId },
      },
      _max: { createdAt: true },
    });
    const latestIncoming = new Map(incoming.map((row) => [row.conversationId, row._max.createdAt]));
    return conversations.map((conversation) => {
      const latest = latestIncoming.get(conversation.id);
      const lastReadAt = conversation.members.find((member) => member.userId === userId)?.lastReadAt;
      return { ...conversation, hasUnread: !!latest && (!lastReadAt || latest > lastReadAt) };
    });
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
      include: { members: true },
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
      include: { members: true },
    });
  }

  async messages(userId: string, conversationId: string) {
    const membership = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
    });
    if (!membership) throw new NotFoundException('Conversation not found');

    return this.prisma.message.findMany({
      where: { conversationId },
      include: {
        sender: { include: { profile: true } },
        sharedPost: {
          include: {
            author: { include: { profile: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async markRead(userId: string, conversationId: string, messageId: string) {
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, conversation: { members: { some: { userId } } } },
      select: { createdAt: true },
    });
    if (!message) throw new NotFoundException('Message not found');

    // Never clear a newer message that arrived while the read request was in flight.
    const { count } = await this.prisma.conversationMember.updateMany({
      where: {
        conversationId, userId,
        OR: [{ lastReadAt: null }, { lastReadAt: { lt: message.createdAt } }],
      },
      data: { lastReadAt: message.createdAt },
    });
    if (count) this.messagesGateway.emitRead(userId, conversationId);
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
    const message = await this.prisma.message.create({
      data: {
        conversationId,
        senderId: userId,
        type: isPostShare ? MessageType.POST_SHARE : MessageType.TEXT,
        content: content || 'Shared a post',
        sharedPostId: sharedPostId ?? null,
      },
      include: {
        sender: { include: { profile: true } },
        sharedPost: {
          include: {
            author: { include: { profile: true } },
          },
        },
      },
    });

    await this.notificationsService.createMany(
      peerIds.map((peerId) => ({
        userId: peerId,
        actorId: userId,
        type: NotificationType.MESSAGE,
        title: isPostShare ? 'New shared post' : 'New message',
        body: isPostShare
          ? 'A connection shared a post with you.'
          : message.content.length > 80
            ? message.content.slice(0, 80) + '...'
            : message.content,
        entityId: conversationId,
        pushData: { kind: 'message', conversationId },
      })),
    );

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

    return message;
  }
}
