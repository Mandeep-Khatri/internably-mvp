import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { directConversationKey, lockMessagingUsers, messagingBlocks, messagingPair } from '../common/messaging-pair';
import { ConnectionsService } from '../connections/connections.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ComposeDirectDto, CreateChatGroupDto } from './dto/messaging.dto';
import { MessageAccessService } from './message-access.service';
import { MessagesGateway } from './messages.gateway';

const recipientSelect = {
  id: true,
  username: true,
  profile: { select: { firstName: true, lastName: true, avatarUrl: true, school: { select: { name: true } } } },
} as const;

function visibleStudent(viewerId: string): Prisma.UserWhereInput {
  return {
    isVerified: true,
    isApproved: true,
    blocksInitiated: { none: { blockedId: viewerId } },
    blocksReceived: { none: { blockerId: viewerId } },
  };
}

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: MessageAccessService,
    private readonly connections: ConnectionsService,
    private readonly gateway: MessagesGateway,
  ) {}

  async recipients(userId: string, q = '') {
    const terms = q.trim().split(/\s+/).map((term) => term.replace(/^@/, '')).filter(Boolean).slice(0, 5);
    if (!terms.length) return [];
    const viewer = await this.prisma.user.findFirst({
      where: { id: userId, isVerified: true, isApproved: true }, select: { id: true },
    });
    if (!viewer) throw new ForbiddenException('Messaging is available to verified students');
    const results = await this.prisma.user.findMany({
      where: {
        ...visibleStudent(userId), id: { not: userId },
        AND: [
          { OR: [
            { profile: { is: null } },
            { profile: { is: { openToNetwork: true } } },
            { connectionsA: { some: { userBId: userId } } },
            { connectionsB: { some: { userAId: userId } } },
            { conversations: { some: { conversation: {
              allowsNonPeerMessages: true, groupKey: null, members: { some: { userId } },
            } } } },
          ] },
          ...terms.map((term): Prisma.UserWhereInput => ({ OR: [
            { username: { contains: term, mode: 'insensitive' } },
            { profile: { is: { firstName: { contains: term, mode: 'insensitive' } } } },
            { profile: { is: { lastName: { contains: term, mode: 'insensitive' } } } },
          ] })),
        ],
      },
      select: {
        ...recipientSelect,
        connectionsA: { where: { userBId: userId }, select: { id: true } },
        connectionsB: { where: { userAId: userId }, select: { id: true } },
      },
      orderBy: { username: 'asc' },
      take: 50,
    });
    return results.map(({ connectionsA, connectionsB, ...student }) => ({
      ...student, isPeer: connectionsA.length > 0 || connectionsB.length > 0,
    }));
  }

  async requests(userId: string) {
    const where = { recipientId: userId, status: 'PENDING' as const, sender: visibleStudent(userId) };
    const [messages, groups] = await Promise.all([
      this.prisma.directMessageRequest.findMany({
        where,
        select: { id: true, content: true, createdAt: true, sender: { select: recipientSelect } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.chatGroupInvitation.findMany({
        where,
        select: {
          id: true, createdAt: true, sender: { select: recipientSelect },
          conversation: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return [
      ...messages.map((message) => ({ ...message, kind: 'DIRECT' as const })),
      ...groups.map(({ conversation, ...invite }) => ({ ...invite, kind: 'GROUP' as const, title: conversation.title })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async direct(userId: string, { peerId, content }: ComposeDirectDto) {
    if (userId === peerId) throw new BadRequestException('Cannot message yourself');
    const intro = content?.trim();
    if (content !== undefined && !intro) throw new BadRequestException('Write a message first');
    const pairKey = directConversationKey(userId, peerId);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.requireVerifiedUsers(tx, [userId, peerId]);
      await this.requireNoBlock(tx, userId, [peerId]);
      const [existing, connection, request] = await Promise.all([
        this.access.findDirect(tx, userId, peerId),
        tx.connection.findUnique({ where: { userAId_userBId: messagingPair(userId, peerId) }, select: { id: true } }),
        tx.directMessageRequest.findUnique({ where: { pairKey } }),
      ]);

      if (existing?.allowsNonPeerMessages || connection) {
        const conversation = existing ?? await this.access.createDirect(tx, userId, peerId);
        if (request?.status === 'PENDING') {
          await this.deliverIntro(tx, conversation.id, request);
          return { status: 'CHAT' as const, conversationId: conversation.id, changed: true };
        }
        return { status: 'CHAT' as const, conversationId: conversation.id };
      }
      if (request?.status === 'PENDING') {
        return { status: request.senderId === userId ? 'REQUEST_SENT' as const : 'REQUEST_RECEIVED' as const };
      }
      if (request) return { status: 'UNAVAILABLE' as const };
      await this.requireOpenToNetworking(tx, [peerId]);
      if (!intro) return { status: 'REQUEST_REQUIRED' as const };
      await tx.directMessageRequest.create({ data: { pairKey, senderId: userId, recipientId: peerId, content: intro } });
      return { status: 'REQUEST_SENT' as const, changed: true };
    });

    const { changed, ...response } = result;
    if (changed) this.gateway.emitMessagingRequests([userId, peerId]);
    if (changed && response.status === 'CHAT') this.gateway.emitMessageChanged([userId, peerId], response.conversationId);
    return response;
  }

  async respondToMessage(userId: string, requestId: string, action: 'accept' | 'decline' | 'block') {
    const result = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.directMessageRequest.findFirst({ where: { id: requestId, recipientId: userId } });
      if (!initial) throw new NotFoundException('Message request not found');
      const { senderId } = initial;
      if (action === 'accept') await this.requireVerifiedUsers(tx, [userId, senderId]);
      else await lockMessagingUsers(tx, [userId, senderId]);
      const request = await tx.directMessageRequest.findUniqueOrThrow({ where: { id: requestId } });

      if (action === 'block') {
        await this.connections.blockInTransaction(tx, userId, senderId, 'Blocked from message requests');
        return { senderId };
      }
      if (action === 'decline') {
        if (request.status === 'ACCEPTED') throw new ConflictException('This request was already accepted');
        await tx.directMessageRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { senderId };
      }
      await this.requireNoBlock(tx, userId, [senderId]);
      if (request.status === 'DECLINED') throw new ConflictException('This request is closed');
      const existing = await this.access.findDirect(tx, userId, senderId);
      if (request.status === 'ACCEPTED' && existing) return { senderId, conversationId: existing.id };
      const conversation = existing
        ? await tx.conversation.update({ where: { id: existing.id }, data: { allowsNonPeerMessages: true } })
        : await this.access.createDirect(tx, userId, senderId, true);
      await this.deliverIntro(tx, conversation.id, request);
      return { senderId, conversationId: conversation.id };
    });
    const users = [userId, result.senderId];
    this.gateway.emitMessagingRequests(users);
    if (result.conversationId) this.gateway.emitMessageChanged(users, result.conversationId);
    return { conversationId: result.conversationId };
  }

  async createGroup(userId: string, { recipientIds, title }: CreateChatGroupDto) {
    const selected = [...new Set(recipientIds)].sort();
    if (selected.length < 2 || selected.length > 12 || selected.includes(userId)) {
      throw new BadRequestException('Select 2 to 12 other students');
    }
    const groupKey = JSON.stringify([userId, ...selected]);
    const allIds = [userId, ...selected];
    const result = await this.prisma.$transaction(async (tx) => {
      await this.requireVerifiedUsers(tx, allIds);
      const existing = await tx.conversation.findUnique({ where: { groupKey }, select: { id: true } });
      if (existing) return { id: existing.id, members: [], invitees: [] };
      await this.requireGroupCompatibility(tx, allIds);
      const connections = await tx.connection.findMany({ where: { OR: [
        { userAId: userId, userBId: { in: selected } },
        { userBId: userId, userAId: { in: selected } },
      ] }, select: { userAId: true, userBId: true } });
      const peers = new Set(connections.map((edge) => edge.userAId === userId ? edge.userBId : edge.userAId));
      const members = [userId, ...selected.filter((id) => peers.has(id))];
      const invitees = selected.filter((id) => !peers.has(id));
      await this.requireOpenToNetworking(tx, invitees);
      const group = await tx.conversation.create({
        data: {
          groupKey, title: title?.trim() || null,
          members: { create: members.map((id) => ({ userId: id })) },
          invites: { create: invitees.map((id) => ({ senderId: userId, recipientId: id })) },
        },
        select: { id: true },
      });
      return { id: group.id, members, invitees };
    });
    this.gateway.emitMessageChanged(result.members, result.id);
    this.gateway.emitMessagingRequests(result.invitees);
    return { conversationId: result.id };
  }

  async respondToGroup(userId: string, id: string, action: 'accept' | 'decline') {
    const result = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.chatGroupInvitation.findFirst({ where: { id, recipientId: userId } });
      if (!initial) throw new NotFoundException('Group invitation not found');
      await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${initial.conversationId} FOR NO KEY UPDATE`;
      const members = await tx.conversationMember.findMany({ where: { conversationId: initial.conversationId }, select: { userId: true } });
      const memberIds = members.map((member) => member.userId);
      await lockMessagingUsers(tx, [...new Set([userId, initial.senderId, ...memberIds])]);
      const invite = await tx.chatGroupInvitation.findUniqueOrThrow({ where: { id } });
      if (action === 'decline') {
        if (invite.status === 'ACCEPTED') throw new ConflictException('You already joined this group');
        await tx.chatGroupInvitation.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { members: [userId] };
      }
      if (invite.status === 'DECLINED') throw new ConflictException('This invitation is closed');
      const viewer = await tx.user.findFirst({ where: { id: userId, isVerified: true, isApproved: true }, select: { id: true } });
      if (!viewer) throw new ForbiddenException('Messaging is unavailable');
      await this.requireNoBlock(tx, userId, [...new Set([invite.senderId, ...memberIds])].filter((peerId) => peerId !== userId));
      if (invite.status === 'PENDING') {
        await tx.conversationMember.upsert({
          where: { conversationId_userId: { conversationId: invite.conversationId, userId } },
          create: { conversationId: invite.conversationId, userId, lastReadAt: new Date() },
          update: {},
        });
        await tx.chatGroupInvitation.update({ where: { id }, data: { status: 'ACCEPTED' } });
      }
      return { conversationId: invite.conversationId, members: [...new Set([userId, ...memberIds])] };
    });
    this.gateway.emitMessagingRequests(result.members);
    if (result.conversationId) this.gateway.emitMessageChanged(result.members, result.conversationId);
    return { conversationId: result.conversationId };
  }

  private async requireVerifiedUsers(tx: Prisma.TransactionClient, ids: string[]) {
    const users = await lockMessagingUsers(tx, ids);
    if (users.length !== ids.length || users.some(({ isVerified, isApproved }) => !isVerified || !isApproved)) {
      throw new ForbiddenException('Messaging is available to verified students');
    }
  }

  private async requireNoBlock(tx: Prisma.TransactionClient, userId: string, peerIds: string[]) {
    const blocked = await tx.block.findFirst({ where: messagingBlocks(userId, peerIds), select: { id: true } });
    if (blocked) throw new ForbiddenException('Messaging is unavailable');
  }

  private async requireOpenToNetworking(tx: Prisma.TransactionClient, ids: string[]) {
    if (!ids.length) return;
    const hiddenProfile = await tx.profile.findFirst({
      where: { userId: { in: ids }, openToNetwork: false }, select: { id: true },
    });
    if (hiddenProfile) throw new ForbiddenException('Messaging is unavailable for the selected students');
  }

  private async requireGroupCompatibility(tx: Prisma.TransactionClient, ids: string[]) {
    const blocked = await tx.block.findFirst({
      where: { blockerId: { in: ids }, blockedId: { in: ids } }, select: { id: true },
    });
    if (blocked) throw new ForbiddenException('This group cannot be created with the selected students');
  }

  private async deliverIntro(tx: Prisma.TransactionClient, conversationId: string, request: {
    id: string; senderId: string; content: string;
  }) {
    await tx.message.create({ data: { conversationId, senderId: request.senderId, content: request.content } });
    await tx.directMessageRequest.update({ where: { id: request.id }, data: { status: 'ACCEPTED' } });
  }
}
