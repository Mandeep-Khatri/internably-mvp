import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, type Prisma, type ReactionKind } from '@prisma/client';
import { reactionSelect, summarizePostReactions, summarizeReactions } from '../common/reactions';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateCommentDto, CreatePostDto, UpdatePostDto } from './dto/posts.dto';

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

function unblockedAuthor(userId: string): Prisma.UserWhereInput {
  return {
    blocksInitiated: { none: { blockedId: userId } },
    blocksReceived: { none: { blockerId: userId } },
  };
}

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async feed(userId: string) {
    const posts = await this.prisma.post.findMany({
      where: {
        author: unblockedAuthor(userId),
        OR: [
          { groupId: null },
          { group: { members: { some: { userId } } } },
        ],
      },
      include: {
        author: { select: postAuthorSelect },
        group: true,
        _count: { select: { likes: true, comments: true } },
        likes: reactionSelect,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return posts.map((post) => summarizePostReactions(post, userId));
  }

  create(userId: string, dto: CreatePostDto) {
    return this.prisma.post.create({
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
  }

  async getById(id: string, userId: string) {
    const post = await this.prisma.post.findUnique({
      where: { id },
      include: {
        author: { select: postAuthorSelect },
        _count: { select: { likes: true, comments: true } },
        likes: reactionSelect,
      },
    });
    return post && summarizePostReactions(post, userId);
  }

  async update(postId: string, userId: string, dto: UpdatePostDto) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundException('Post not found');
    if (post.authorId !== userId) throw new ForbiddenException('Not your post');
    return this.prisma.post.update({ where: { id: postId }, data: dto });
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
      where: { id: postId, author: unblockedAuthor(userId) },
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
        post: { author: unblockedAuthor(userId) },
        author: unblockedAuthor(userId),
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
