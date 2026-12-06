import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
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
    await Promise.all(peers.map((id) => this.assertCanMessage(userId, id)));
    return peers;
  }

  async assertCanMessage(userId: string, peerId: string) {
    if (userId === peerId) throw new BadRequestException('Cannot message yourself');

    const [userAId, userBId] = userId < peerId ? [userId, peerId] : [peerId, userId];
    const [connection, blocked] = await Promise.all([
      this.prisma.connection.findUnique({
        where: { userAId_userBId: { userAId, userBId } },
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
    if (!connection || blocked) {
      throw new ForbiddenException('You can only message accepted connections');
    }
  }
}
