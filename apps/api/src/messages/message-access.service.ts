import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { directConversationKey, messagingBlocks, messagingPair } from '../common/messaging-pair';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class MessageAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async messagingPeers(userId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: true },
    });
    if (!conversation || !conversation.members.some((member) => member.userId === userId)) {
      throw new NotFoundException('Conversation not found');
    }
    const peers = conversation.members.map(({ userId: id }) => id).filter((id) => id !== userId);
    if (!peers.length) throw new BadRequestException('Conversation has no recipient');
    if (conversation.allowsNonPeerMessages || conversation.groupKey) {
      const blocked = await this.prisma.block.findFirst({ where: messagingBlocks(userId, peers), select: { id: true } });
      if (blocked) throw new ForbiddenException('Messaging is unavailable');
    } else {
      await Promise.all(peers.map((id) => this.assertCanMessage(userId, id)));
    }
    return peers;
  }

  async assertCanMessage(userId: string, peerId: string) {
    if (userId === peerId) throw new BadRequestException('Cannot message yourself');

    const pair = messagingPair(userId, peerId);
    const [connection, blocked] = await Promise.all([
      this.prisma.connection.findUnique({
        where: { userAId_userBId: pair },
        select: { id: true },
      }),
      this.prisma.block.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedId: peerId },
            { blockerId: peerId, blockedId: userId },
          ],
        },
        select: { id: true },
      }),
    ]);
    if (blocked || !connection) throw new ForbiddenException('Messaging is unavailable');
  }

  async findDirect(tx: Prisma.TransactionClient, userId: string, peerId: string) {
    const directKey = directConversationKey(userId, peerId);
    const keyed = await tx.conversation.findUnique({ where: { directKey } });
    if (keyed) return keyed;
    // A previous server version can create an unkeyed thread during a rolling deployment.
    const legacy = await tx.conversation.findFirst({
      where: {
        directKey: null,
        groupKey: null,
        AND: [{ members: { some: { userId } } }, { members: { some: { userId: peerId } } }],
        members: { every: { userId: { in: [userId, peerId] } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return legacy ? tx.conversation.update({ where: { id: legacy.id }, data: { directKey } }) : null;
  }

  createDirect(tx: Prisma.TransactionClient, userId: string, peerId: string, allowsNonPeerMessages = false) {
    return tx.conversation.create({
      data: {
        directKey: directConversationKey(userId, peerId),
        allowsNonPeerMessages,
        members: { create: [{ userId }, { userId: peerId }] },
      },
    });
  }
}
