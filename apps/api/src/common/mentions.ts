import type { Prisma } from '@prisma/client';

export const mentionUserSelect = {
  id: true,
  username: true,
  profile: { select: { firstName: true, lastName: true } },
} satisfies Prisma.UserSelect;

export function unblockedUser(userId: string): Prisma.UserWhereInput {
  return {
    blocksInitiated: { none: { blockedId: userId } },
    blocksReceived: { none: { blockerId: userId } },
  };
}

export function readMentionTokens(content: string) {
  return Array.from(content.matchAll(/(^|[\s([{“‘"'])@([a-z0-9_.]+)(?![.\p{L}\p{N}_@])/giu), (match) => {
    const username = match[2].toLowerCase();
    return { username, withoutTrailingPeriods: username.replace(/\.+$/, ''), offset: match.index + match[1].length };
  });
}

export function mentionUsernames(tokens: ReturnType<typeof readMentionTokens>) {
  return [...new Set(tokens.flatMap(({ username, withoutTrailingPeriods }) => [username, withoutTrailingPeriods]))];
}

export function matchMentionTokens<T extends { id: string; username: string }>(
  tokens: ReturnType<typeof readMentionTokens>,
  users: T[],
) {
  const byUsername = new Map(users.map((user) => [user.username, user]));
  const matches = new Map<string, { offsets: number[]; user: T }>();
  for (const { username, withoutTrailingPeriods, offset } of tokens) {
    const user = byUsername.get(username) ?? byUsername.get(withoutTrailingPeriods);
    if (!user) continue;
    const mention = matches.get(user.id) ?? { user, offsets: [] };
    mention.offsets.push(offset);
    matches.set(user.id, mention);
  }
  return [...matches.values()];
}
