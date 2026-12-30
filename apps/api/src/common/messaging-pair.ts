import { Prisma } from '@prisma/client';

export function messagingPair(firstId: string, secondId: string) {
  const [userAId, userBId] = [firstId, secondId].sort();
  return { userAId, userBId };
}

export function directConversationKey(firstId: string, secondId: string) {
  const { userAId, userBId } = messagingPair(firstId, secondId);
  return `${userAId}:${userBId}`;
}

export function lockMessagingUsers(tx: Prisma.TransactionClient, userIds: string[]) {
  return tx.$queryRaw<{ id: string; isVerified: boolean; isApproved: boolean }[]>`
    SELECT "id", "isVerified", "isApproved" FROM "User"
    WHERE "id" IN (${Prisma.join(userIds)})
    ORDER BY "id" FOR NO KEY UPDATE
  `;
}

export function messagingBlocks(userId: string, peerIds: string[]): Prisma.BlockWhereInput {
  return {
    OR: [
      { blockerId: userId, blockedId: { in: peerIds } },
      { blockedId: userId, blockerId: { in: peerIds } },
    ],
  };
}
