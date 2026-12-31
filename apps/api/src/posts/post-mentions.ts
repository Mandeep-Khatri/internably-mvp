import { Role, type Prisma } from '@prisma/client';
import { mentionUserSelect, unblockedUser } from '../common/mentions';

export function mentionableStudents(authorId: string, groupId?: string | null): Prisma.UserWhereInput {
  return {
    ...unblockedUser(authorId),
    id: { not: authorId },
    role: Role.USER,
    isVerified: true,
    isApproved: true,
    OR: [
      { profile: { is: { openToNetwork: true } } },
      { connectionsA: { some: { userBId: authorId } } },
      { connectionsB: { some: { userAId: authorId } } },
    ],
    ...(groupId && { groupMemberships: { some: { groupId } } }),
  };
}

export function postMentionsFor(viewerId: string) {
  return {
    where: { user: unblockedUser(viewerId) },
    select: { offsets: true, user: { select: mentionUserSelect } },
  } satisfies Prisma.Post$mentionsArgs;
}
