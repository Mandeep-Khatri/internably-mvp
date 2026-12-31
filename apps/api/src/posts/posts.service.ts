import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, type Post, type Prisma, type ReactionKind } from '@prisma/client';
import { reactionSelect, summarizePostReactions, summarizeReactions } from '../common/reactions';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateCommentDto, CreatePostDto, MentionStudentsQuery, UpdatePostDto } from './dto/posts.dto';
import { matchMentionTokens, mentionUsernames, mentionUserSelect, readMentionTokens, unblockedUser } from '../common/mentions';
import { mentionableStudents, postMentionsFor } from './post-mentions';

const postAuthorSelect = {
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
} satisfies Prisma.UserSelect;

function visiblePost(userId: string): Prisma.PostWhereInput {
  return {
    author: unblockedUser(userId),
    OR: [{ groupId: null }, { group: { members: { some: { userId } } } }],
  };
}

const REACTORS_PER_PAGE = 50;
const OWN_POSTS_PER_PAGE = 20;
const mentionActivity = {
  type: NotificationType.POST_MENTION,
  title: 'New mention',
  body: 'Someone mentioned you in a post.',
} as const;

function postSummaryInclude(userId: string) {
  return {
    author: { select: postAuthorSelect },
    group: true,
    _count: { select: { likes: true, comments: true } },
    likes: reactionSelect,
    mentions: postMentionsFor(userId),
  } satisfies Prisma.PostInclude;
}

function olderPosts(after: string): Prisma.PostWhereInput {
  const [timestamp, id, extra] = after.split('|');
  const createdAt = new Date(timestamp);
  if (!id || extra !== undefined || !Number.isFinite(createdAt.getTime()) || createdAt.toISOString() !== timestamp) {
    throw new BadRequestException('Invalid post cursor');
  }
  return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] };
}

function reactorSelection(viewerId: string, after?: string) {
  return {
    where: { user: unblockedUser(viewerId), ...(after && { userId: { gt: after } }) },
    select: { kind: true, user: { select: postAuthorSelect } },
    orderBy: { userId: 'asc' },
    take: REACTORS_PER_PAGE + 1,
  } as const satisfies Prisma.Post$likesArgs & Prisma.Comment$reactionsArgs;
}

function reactionPage<T extends { user: { id: string } }>(rows: T[]) {
  const items = rows.slice(0, REACTORS_PER_PAGE);
  const nextCursor = rows.length > REACTORS_PER_PAGE ? items[REACTORS_PER_PAGE - 1].user.id : null;
  return { items, nextCursor };
}

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async feed(userId: string) {
    const posts = await this.prisma.post.findMany({
      where: visiblePost(userId),
      include: postSummaryInclude(userId),
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return posts.map((post) => summarizePostReactions(post, userId));
  }

  async mine(userId: string, after?: string) {
    const posts = await this.prisma.post.findMany({
      where: { authorId: userId, ...(after && olderPosts(after)) },
      include: postSummaryInclude(userId),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: OWN_POSTS_PER_PAGE + 1,
    });
    const items = posts.slice(0, OWN_POSTS_PER_PAGE).map((post) => summarizePostReactions(post, userId));
    const last = items[items.length - 1];
    return { items, nextCursor: posts.length > OWN_POSTS_PER_PAGE ? `${last.createdAt.toISOString()}|${last.id}` : null };
  }

  async mentionStudents(userId: string, { q, groupId }: MentionStudentsQuery) {
    if (groupId && !(await this.prisma.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } }))) {
      return [];
    }
    const term = q?.trim();
    return this.prisma.user.findMany({
      where: {
        ...mentionableStudents(userId, groupId),
        ...(term && {
          AND: [{
            OR: [
              { username: { contains: term, mode: 'insensitive' } },
              { profile: { is: { firstName: { contains: term, mode: 'insensitive' } } } },
              { profile: { is: { lastName: { contains: term, mode: 'insensitive' } } } },
            ],
          }],
        }),
      },
      select: {
        id: true,
        username: true,
        profile: { select: { firstName: true, lastName: true, avatarUrl: true } },
      },
      orderBy: { username: 'asc' },
      take: 6,
    });
  }

  async create(userId: string, dto: CreatePostDto) {
    const createPost = (db: Pick<Prisma.TransactionClient, 'post'>) => db.post.create({
      data: {
        authorId: userId,
        content: dto.content,
        imageUrl: dto.imageUrl,
        groupId: dto.groupId,
      },
      include: {
        author: { select: postAuthorSelect },
        group: true,
      },
    });
    if (!dto.content.includes('@')) return createPost(this.prisma);
    const { post, notifications } = await this.prisma.$transaction(async (tx) => {
      const post = await createPost(tx);
      const mentions = await this.resolveMentions(tx, post);
      const notifications = await this.saveMentions(tx, post.id, userId, mentions);
      return { post: { ...post, mentions }, notifications };
    });
    this.sendMentionPushes(post.id, notifications);
    return post;
  }

  async getById(id: string, userId: string) {
    const post = await this.prisma.post.findFirst({
      where: { id, author: unblockedUser(userId) },
      include: postSummaryInclude(userId),
    });
    return post && summarizePostReactions(post, userId);
  }

  async update(postId: string, userId: string, dto: UpdatePostDto) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.authorId !== userId) throw new ForbiddenException('Not your post');
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.post.update({
        where: { id: postId },
        data: dto,
        include: { mentions: postMentionsFor(userId) },
      });
      // Preserve existing mentions when only the photo changes.
      if (dto.content === undefined) {
        return { post: updated, notifications: [] };
      }
      const mentions = await this.resolveMentions(tx, updated);
      await tx.postMention.deleteMany({ where: { postId } });
      const notifications = await this.saveMentions(tx, postId, userId, mentions);
      return { post: { ...updated, mentions }, notifications };
    });
    this.sendMentionPushes(postId, result.notifications);
    return result.post;
  }

  private async resolveMentions(tx: Prisma.TransactionClient, post: Pick<Post, 'content' | 'authorId' | 'groupId'>) {
    const tokens = readMentionTokens(post.content);
    if (!tokens.length) return [];
    if (post.groupId && !(await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId: post.groupId, userId: post.authorId } },
    }))) return [];

    const users = await tx.user.findMany({
      where: { ...mentionableStudents(post.authorId, post.groupId), username: { in: mentionUsernames(tokens) } },
      select: mentionUserSelect,
    });
    return matchMentionTokens(tokens, users);
  }

  private async saveMentions(
    tx: Prisma.TransactionClient,
    postId: string,
    authorId: string,
    mentions: Awaited<ReturnType<PostsService['resolveMentions']>>,
  ) {
    if (!mentions.length) return [];
    const userIds = mentions.map(({ user }) => user.id);
    await tx.postMention.createMany({
      data: mentions.map(({ user, offsets }) => ({ postId, userId: user.id, offsets })),
    });
    const prior = await tx.notification.findMany({
      where: { userId: { in: userIds }, type: mentionActivity.type, entityId: postId },
      select: { userId: true },
    });
    const notified = new Set(prior.map(({ userId }) => userId));
    return Promise.all(userIds.filter((userId) => !notified.has(userId)).map((userId) =>
      this.notificationsService.recordActivity(tx, { ...mentionActivity, userId, actorId: authorId, entityId: postId }),
    ));
  }

  private sendMentionPushes(postId: string, notifications: Awaited<ReturnType<PostsService['saveMentions']>>) {
    void Promise.allSettled(notifications.map((notification) => this.notificationsService.sendActivityPush(notification, {
      pushAction: 'Mentioned you in a post.',
      pushData: { kind: 'post_mention', postId },
    })));
  }

  async delete(postId: string, userId: string) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.authorId !== userId) throw new ForbiddenException('Not your post');
    await this.prisma.post.delete({ where: { id: postId } });
    return { success: true };
  }

  async like(postId: string, userId: string) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { authorId: true },
    });
    if (!post) throw new NotFoundException('Post not found');

    const existing = await this.prisma.like.findUnique({
      where: { postId_userId: { postId, userId } },
    });
    if (existing) return existing;

    const like = await this.prisma.like.create({
      data: { postId, userId },
    });
    if (post.authorId !== userId) {
      await this.notificationsService.create(
        post.authorId,
        NotificationType.POST_LIKE,
        'New like',
        'Someone liked your post.',
        postId,
        { actorId: userId, pushAction: 'Liked your post.', pushData: { kind: 'post_like', postId } },
      );
    }
    return like;
  }

  unlike(postId: string, userId: string) {
    return this.prisma.like.deleteMany({ where: { postId, userId } });
  }

  async react(postId: string, userId: string, kind: ReactionKind | null) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, author: unblockedUser(userId) },
      select: { authorId: true },
    });
    if (!post) throw new NotFoundException('Post not found');

    const added = await this.prisma.$transaction(async (tx) => {
      if (!kind) {
        await tx.like.deleteMany({ where: { postId, userId } });
        return false;
      }
      const result = await tx.like.createMany({ data: { postId, userId, kind }, skipDuplicates: true });
      if (result.count === 0) {
        await tx.like.upsert({
          where: { postId_userId: { postId, userId } },
          create: { postId, userId, kind },
          update: { kind },
        });
      }
      return result.count > 0;
    });
    if (added && post.authorId !== userId) {
      await this.notificationsService.create(
        post.authorId,
        NotificationType.POST_LIKE,
        'New reaction',
        'Someone reacted to your post.',
        postId,
        { actorId: userId, pushAction: 'Reacted to your post.', pushData: { kind: 'post_like', postId } },
      );
    }
    const reactions = await this.prisma.like.findMany({ where: { postId }, ...reactionSelect });
    return summarizeReactions(reactions, userId);
  }

  async reactToComment(postId: string, commentId: string, userId: string, kind: ReactionKind | null) {
    const comment = await this.prisma.comment.findFirst({
      where: {
        id: commentId,
        postId,
        post: { author: unblockedUser(userId) },
        author: unblockedUser(userId),
      },
      select: { id: true },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    if (kind) {
      await this.prisma.commentReaction.upsert({
        where: { commentId_userId: { commentId, userId } },
        create: { commentId, userId, kind },
        update: { kind },
      });
    } else {
      await this.prisma.commentReaction.deleteMany({ where: { commentId, userId } });
    }
    const reactions = await this.prisma.commentReaction.findMany({ where: { commentId }, ...reactionSelect });
    return summarizeReactions(reactions, userId);
  }

  async reactions(postId: string, userId: string, after?: string) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, ...visiblePost(userId) },
      select: { likes: reactorSelection(userId, after) },
    });
    if (!post) throw new NotFoundException('Post not found');
    return reactionPage(post.likes);
  }

  async commentReactions(postId: string, commentId: string, userId: string, after?: string) {
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, postId, post: visiblePost(userId), author: unblockedUser(userId) },
      select: { reactions: reactorSelection(userId, after) },
    });
    if (!comment) throw new NotFoundException('Comment not found');
    return reactionPage(comment.reactions);
  }

  async comment(postId: string, userId: string, dto: CreateCommentDto) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { authorId: true },
    });
    if (!post) throw new NotFoundException('Post not found');

    const comment = await this.prisma.comment.create({
      data: {
        postId,
        authorId: userId,
        content: dto.content,
      },
      include: { author: { select: postAuthorSelect } },
    });
    if (post.authorId !== userId) {
      await this.notificationsService.create(
        post.authorId,
        NotificationType.POST_COMMENT,
        'New comment',
        'Someone commented on your post.',
        postId,
        { actorId: userId, pushAction: 'Commented on your post.', pushData: { kind: 'post_comment', postId } },
      );
    }
    return comment;
  }

  async comments(postId: string, userId: string) {
    const comments = await this.prisma.comment.findMany({
      where: { postId },
      include: { author: { select: postAuthorSelect }, reactions: reactionSelect },
      orderBy: { createdAt: 'asc' },
    });
    return comments.map(({ reactions, ...comment }) => ({ ...comment, ...summarizeReactions(reactions, userId) }));
  }
}
