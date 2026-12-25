import { ReactionKind } from '@prisma/client';
import { IsEnum, ValidateIf } from 'class-validator';

export class SetReactionDto {
  @ValidateIf((_object, value) => value !== null)
  @IsEnum(ReactionKind)
  kind!: ReactionKind | null;
}

export const reactionSelect = { select: { userId: true, kind: true } } as const;

export function summarizeReactions(reactions: { userId: string; kind: ReactionKind }[], viewerId: string) {
  const reactionCounts: Partial<Record<ReactionKind, number>> = {};
  let myReaction: ReactionKind | null = null;
  for (const { userId, kind } of reactions) {
    reactionCounts[kind] = (reactionCounts[kind] ?? 0) + 1;
    if (userId === viewerId) myReaction = kind;
  }
  return { reactionCounts, myReaction };
}

export function summarizePostReactions<T extends { likes: Parameters<typeof summarizeReactions>[0] }>(
  { likes, ...post }: T,
  viewerId: string,
) {
  const summary = summarizeReactions(likes, viewerId);
  return { ...post, ...summary, likedByMe: summary.myReaction !== null };
}
