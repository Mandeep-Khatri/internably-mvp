import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PostsService } from './posts.service';

describe('PostsService feed', () => {
  it('includes regular posts without a connection, plus posts from joined groups, while respecting blocks', async () => {
    const userId = 'viewer';
    const db = {
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'regular-post', authorId: 'another-member', groupId: null, likes: [] },
          { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likes: [{ userId, kind: 'LIKE' }, { userId: 'another-member', kind: 'FIRE' }] },
        ]),
      },
    };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.feed(userId)).resolves.toEqual([
      { id: 'regular-post', authorId: 'another-member', groupId: null, likedByMe: false, myReaction: null, reactionCounts: {} },
      { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likedByMe: true, myReaction: 'LIKE', reactionCounts: { LIKE: 1, FIRE: 1 } },
    ]);
    expect(db.post.findMany).toHaveBeenCalledWith({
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
        author: {
          select: {
            id: true,
            username: true,
            profile: { select: { firstName: true, lastName: true, headline: true, avatarUrl: true } },
          },
        },
        group: true,
        _count: { select: { likes: true, comments: true } },
        likes: { select: { userId: true, kind: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });
});

describe('Content reactions', () => {
  it('replaces a legacy like on the same post without sending another notification', async () => {
    const like = {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      upsert: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ userId: 'viewer', kind: 'LOVE' }]),
    };
    const create = jest.fn();
    const db = {
      post: { findFirst: jest.fn().mockResolvedValue({ authorId: 'author' }) },
      $transaction: jest.fn((run) => run({ like })),
      like,
    };
    const service = new PostsService(db as unknown as PrismaService, { create } as unknown as NotificationsService);

    await expect(service.react('post', 'viewer', 'LOVE')).resolves.toEqual({
      myReaction: 'LOVE',
      reactionCounts: { LOVE: 1 },
    });
    expect(like.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { postId_userId: { postId: 'post', userId: 'viewer' } },
      update: { kind: 'LOVE' },
    }));
    expect(create).not.toHaveBeenCalled();
  });

  it('only removes the caller’s reaction from a comment on the requested post', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'comment' });
    const deleteMany = jest.fn();
    const db = {
      comment: { findFirst },
      commentReaction: { deleteMany, findMany: jest.fn().mockResolvedValue([{ userId: 'peer', kind: 'FIRE' }]) },
    };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.reactToComment('post', 'comment', 'viewer', null)).resolves.toEqual({
      myReaction: null,
      reactionCounts: { FIRE: 1 },
    });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'comment', postId: 'post' }),
    }));
    expect(deleteMany).toHaveBeenCalledWith({ where: { commentId: 'comment', userId: 'viewer' } });
  });
});
