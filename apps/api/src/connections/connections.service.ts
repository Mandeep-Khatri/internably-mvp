import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, type Prisma } from '@prisma/client';
import { lockMessagingUsers, messagingPair } from '../common/messaging-pair';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async request(userId: string, targetUserId: string) {
    if (userId === targetUserId) throw new BadRequestException('Cannot connect to yourself');
    const blocked = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: userId, blockedId: targetUserId },
          { blockerId: targetUserId, blockedId: userId },
        ],
      },
    });
    if (blocked) throw new ForbiddenException('Unable to connect with this user');
    const { request, notification } = await this.prisma.$transaction(async (tx) => {
      const request = await tx.connectionRequest.upsert({
        where: { fromUserId_toUserId: { fromUserId: userId, toUserId: targetUserId } },
        update: { status: 'PENDING' },
        create: { fromUserId: userId, toUserId: targetUserId },
      });
      const notification = await this.notificationsService.recordActivity(tx, {
        userId: targetUserId,
        type: NotificationType.CONNECTION_REQUEST,
        title: 'New connection request',
        body: 'Someone wants to connect with you on Internably.',
        entityId: request.id,
        actorId: userId,
      });
      return { request, notification };
    });
    await this.notificationsService.sendActivityPush(notification, {
      pushAction: 'Sent you a connection request.', pushData: { kind: 'connection_request', requestId: request.id },
    });
    return request;
  }

  async accept(userId: string, requestId: string) {
    const senderId = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.connectionRequest.updateMany({
        where: { id: requestId, toUserId: userId, status: 'PENDING' },
        data: { status: 'ACCEPTED' },
      });
      if (!count) throw new NotFoundException('Pending request not found');
      const request = await tx.connectionRequest.findUniqueOrThrow({
        where: { id: requestId }, select: { fromUserId: true },
      });
      const pair = messagingPair(request.fromUserId, userId);
      await tx.connection.upsert({
        where: { userAId_userBId: pair },
        update: {},
        create: pair,
      });
      return request.fromUserId;
    });
    await this.notificationsService.create(
      senderId,
      NotificationType.CONNECTION_ACCEPTED,
      'Connection request accepted',
      'Your connection request was accepted.',
      requestId,
      { actorId: userId, pushAction: 'Accepted your connection request.', pushData: { kind: 'connection_accepted', requestId } },
    );

    return { success: true };
  }

  async decline(userId: string, requestId: string) {
    const { count } = await this.prisma.connectionRequest.updateMany({
      where: { id: requestId, toUserId: userId, status: 'PENDING' },
      data: { status: 'DECLINED' },
    });
    if (!count) throw new NotFoundException('Pending request not found');
    return { success: true };
  }

  async withdraw(userId: string, requestId: string) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.connectionRequest.deleteMany({
        where: { id: requestId, fromUserId: userId, status: 'PENDING' },
      });
      if (!count) throw new NotFoundException('Pending request not found');
      await tx.notification.deleteMany({
        where: { entityId: requestId, actorId: userId, type: NotificationType.CONNECTION_REQUEST },
      });
    });
    return { success: true };
  }

  async remove(userId: string, otherUserId: string) {
    const userAId = userId < otherUserId ? userId : otherUserId;
    const userBId = userId < otherUserId ? otherUserId : userId;
    await this.prisma.connection.deleteMany({ where: { userAId, userBId } });
    return { success: true };
  }

  async block(userId: string, targetUserId: string, reason: string) {
    if (userId === targetUserId) throw new BadRequestException('Cannot block yourself');
    return this.prisma.$transaction(async (tx) => {
      const users = await lockMessagingUsers(tx, [userId, targetUserId]);
      if (users.length !== 2) throw new NotFoundException('User not found');
      return this.blockInTransaction(tx, userId, targetUserId, reason);
    });
  }

  async blockInTransaction(tx: Prisma.TransactionClient, userId: string, targetUserId: string, reason: string) {
    await tx.block.upsert({
      where: { blockerId_blockedId: { blockerId: userId, blockedId: targetUserId } },
      update: { reason },
      create: { blockerId: userId, blockedId: targetUserId, reason },
    });

    await tx.connection.deleteMany({ where: messagingPair(userId, targetUserId) });
    await tx.connectionRequest.deleteMany({
      where: {
        OR: [
          { fromUserId: userId, toUserId: targetUserId },
          { fromUserId: targetUserId, toUserId: userId },
        ],
      },
    });
    const pending = {
      status: 'PENDING' as const,
      OR: [
        { senderId: userId, recipientId: targetUserId },
        { senderId: targetUserId, recipientId: userId },
      ],
    };
    await tx.directMessageRequest.updateMany({ where: pending, data: { status: 'DECLINED' } });
    await tx.chatGroupInvitation.updateMany({ where: pending, data: { status: 'DECLINED' } });

    return { success: true };
  }

  blocked(userId: string) {
    return this.prisma.block.findMany({
      where: { blockerId: userId },
      include: {
        blocked: {
          select: {
            id: true,
            username: true,
            profile: {
              select: {
                firstName: true,
                lastName: true,
                headline: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async unblock(userId: string, targetUserId: string) {
    await this.prisma.block.deleteMany({
      where: { blockerId: userId, blockedId: targetUserId },
    });
    return { success: true };
  }

  list(userId: string) {
    return this.prisma.connection.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      include: {
        userA: { include: { profile: true } },
        userB: { include: { profile: true } },
      },
    });
  }

  incoming(userId: string) {
    return this.prisma.connectionRequest.findMany({
      where: { toUserId: userId, status: 'PENDING' },
      include: { fromUser: { include: { profile: true } } },
    });
  }

  outgoing(userId: string) {
    return this.prisma.connectionRequest.findMany({
      where: { fromUserId: userId, status: 'PENDING' },
      include: { toUser: { include: { profile: true } } },
    });
  }
}
