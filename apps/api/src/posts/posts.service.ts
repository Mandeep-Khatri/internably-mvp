import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, type Prisma } from '@prisma/client';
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

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async feed(userId: string) {
    const posts = await this.prisma.post.findMany({
      where: {
        author: {
          blocksInitiated: { none: { blockedId: userId } },
          blocksReceived: { none: { blockerId: userId } },
        },
        OR: [
          { groupId: null },
          { group: { members: { some: { userId } } } },
        ],
      },
      include: {
        author: { select: postAuthorSelect },
        group: true,
        _count: { select: { likes: true, comments: true } },
        likes: { where: { userId }, select: { userId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return posts.map(({ likes, ...post }) => ({ ...post, likedByMe: likes.length > 0 }));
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
        likes: { where: { userId }, select: { userId: true } },
      },
    });
    if (!post) return null;
    const { likes, ...result } = post;
    return { ...result, likedByMe: likes.length > 0 };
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
        { actorId: userId, pushData: { kind: 'post_like', postId } },
      );
    }
    return like;
  }

  unlike(postId: string, userId: string) {
    return this.prisma.like.deleteMany({ where: { postId, userId } });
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
        { actorId: userId, pushData: { kind: 'post_comment', postId } },
      );
    }
    return comment;
  }

  comments(postId: string) {
    return this.prisma.comment.findMany({
      where: { postId },
      include: { author: { select: postAuthorSelect } },
      orderBy: { createdAt: 'asc' },
    });
  }
}
